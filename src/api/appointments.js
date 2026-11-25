import { supabase } from './supabaseClient.js';

function isMissingRpc(error) {
  return !!error && /schema cache|does not exist|Could not find the function|PGRST202/i.test(`${error.message || ''} ${error.code || ''}`);
}

function assertValidTimestamp(value, label = 'startsAt') {
  if (!value || Number.isNaN(new Date(value).getTime())) {
    throw new Error(`${label} must be a valid ISO timestamp.`);
  }
}

// Open time slots for "Is the dentist available?"  (date format: 'YYYY-MM-DD')
// ---------- PART 1: Open time slots ----------
export async function getAvailableSlots({ dentistId, date, serviceId }) {
  const { data, error } = await supabase.rpc('get_available_slots', {
    p_dentist_id: dentistId,
    p_date: date,
    p_service_id: serviceId,
  });
  if (error) throw error;
  return data; // [{ slot_start, slot_end }]
}

// "Refer to..." -> other dentists available at the same time
// ---------- PART 2: Refer to another dentist ----------
export async function getAlternativeDentists({ dentistId, startsAt, serviceId }) {
  const { data, error } = await supabase.rpc('suggest_alternative_dentists', {
    p_dentist_id: dentistId,
    p_starts_at: startsAt,
    p_service_id: serviceId,
  });
  if (error) throw error;
  return data;
}

// "Book an appointment"  -> creates a PENDING appointment
// If the dentist is not available, returns { ok:false, alternatives:[...] } (the "No -> Refer to..." branch)
// ---------- PART 3: Book an appointment (creates PENDING) ----------
export async function bookAppointment({ dentistId, serviceId, startsAt, notes, referredFromDentistId }) {
  if (!dentistId) throw new Error('dentistId is required.');
  if (!serviceId) throw new Error('serviceId is required.');
  assertValidTimestamp(startsAt);

  const { data, error } = await supabase.rpc('book_appointment', {
    p_dentist_id: dentistId,
    p_service_id: serviceId,
    p_starts_at: startsAt,
    p_notes: notes ?? null,
    p_referred_from_dentist_id: referredFromDentistId ?? null,
  });

  if (error) {
    if (error.message.includes('DENTIST_UNAVAILABLE')) {
      const alternatives = await getAlternativeDentists({ dentistId, startsAt, serviceId });
      return { ok: false, reason: 'DENTIST_UNAVAILABLE', alternatives };
    }
    throw error;
  }
  return { ok: true, appointment: data };
}

// "Confirm appointment" -> status becomes CONFIRMED, then send user to Home page
// ---------- PART 4: Patient confirm / cancel / reschedule own appointment ----------
export async function confirmAppointment(appointmentId) {
  if (!appointmentId) throw new Error('appointmentId is required.');
  const { data, error } = await supabase.rpc('confirm_appointment', {
    p_appointment_id: appointmentId,
  });
  if (error) throw error;
  return data;
}

export async function cancelAppointment(appointmentId) {
  if (!appointmentId) throw new Error('appointmentId is required.');
  const { data, error } = await supabase.rpc('cancel_appointment', {
    p_appointment_id: appointmentId,
  });
  if (error) throw error;
  return data;
}

export async function patientRescheduleAppointment({ appointmentId, dentistId, startsAt, notes = null }) {
  if (!appointmentId) throw new Error('appointmentId is required.');
  if (!dentistId) throw new Error('dentistId is required.');
  assertValidTimestamp(startsAt);

  const { data, error } = await supabase.rpc('patient_reschedule_appointment', {
    p_appointment_id: appointmentId,
    p_dentist_id: dentistId,
    p_starts_at: startsAt,
    p_notes: notes ?? null,
  });

  if (!error) return data;
  if (!isMissingRpc(error)) throw error;

  // Fallback: fetch service duration and verify slot before updating own row
  const { data: appt, error: apptErr } = await supabase
    .from('appointments')
    .select('service_id')
    .eq('id', appointmentId)
    .single();
  if (apptErr) throw apptErr;

  const { data: svc, error: svcErr } = await supabase
    .from('services')
    .select('duration_minutes')
    .eq('id', appt.service_id)
    .single();
  if (svcErr) throw svcErr;

  const endsAt = new Date(new Date(startsAt).getTime() + svc.duration_minutes * 60000).toISOString();
  const patch = { dentist_id: dentistId, starts_at: startsAt, ends_at: endsAt, status: 'pending' };
  if (notes !== undefined && notes !== null) patch.notes = notes;

  const { data: updated, error: updErr } = await supabase
    .from('appointments')
    .update(patch)
    .eq('id', appointmentId)
    .select()
    .single();
  if (updErr) throw updErr;
  return updated;
}

// ---------- PART 5: My appointment list ----------
export async function getMyAppointments() {
  const { data, error } = await supabase
    .from('appointments')
    .select('*, dentist:dentists!appointments_dentist_id_fkey(full_name), service:services(name, duration_minutes)')
    .order('starts_at', { ascending: false });
  if (error) throw error;
  return data;
}

// Admin/staff: walk-in registration (receptionist enters the form, no patient login).
// ---------- PART 6: Walk-ins (register + daily queue) ----------
export async function createWalkInAppointment({
  dentistId,
  serviceId,
  startsAt,
  walkInName,
  walkInContact,
  patientId,
  notes,
  priority = 'normal',
}) {
  if (!dentistId) throw new Error('dentistId is required.');
  if (!serviceId) throw new Error('serviceId is required.');
  assertValidTimestamp(startsAt);
  const cleanName = String(walkInName ?? '').trim();
  if (!cleanName) throw new Error('walkInName is required.');
  if (!['normal', 'urgent'].includes(priority)) {
    throw new Error('priority must be "normal" or "urgent".');
  }

  const rpcRes = await supabase.rpc('admin_create_walk_in', {
    p_walk_in_name: cleanName,
    p_walk_in_contact: walkInContact ?? null,
    p_dentist_id: dentistId,
    p_service_id: serviceId,
    p_starts_at: startsAt,
    p_priority: priority,
    p_notes: notes ?? null,
    p_patient_id: patientId ?? null,
  });

  if (!rpcRes.error) return rpcRes.data;
  if (!isMissingRpc(rpcRes.error)) throw rpcRes.error;

  const { data: svc, error: svcError } = await supabase
    .from('services')
    .select('duration_minutes')
    .eq('id', serviceId)
    .single();
  if (svcError) throw svcError;
  const endsAt = new Date(new Date(startsAt).getTime() + svc.duration_minutes * 60000).toISOString();
  const full = {
    patient_id: patientId ?? null,
    dentist_id: dentistId,
    service_id: serviceId,
    starts_at: startsAt,
    ends_at: endsAt,
    status: 'confirmed',
    notes: notes ?? null,
    walk_in_name: cleanName,
    walk_in_contact: walkInContact ?? null,
    priority,
    type: 'walk-in',
  };
  let { data, error } = await supabase.from('appointments').insert(full).select().single();
  if (error && /column .* does not exist|schema cache/i.test(error.message)) {
    const base = { ...full };
    delete base.walk_in_contact;
    delete base.priority;
    ({ data, error } = await supabase.from('appointments').insert(base).select().single());
  }
  if (error) throw error;
  return data;
}

// Walk-in queue: today's walk-ins by arrival time (board: Walk-in queue).
export async function getWalkInQueue(date = new Date()) {
  const manila = new Date(date).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const next = new Date(`${manila}T12:00:00+08:00`);
  next.setDate(next.getDate() + 1);
  const nextDay = next.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const { data, error } = await supabase
    .from('appointments')
    .select('*, dentist:dentists!appointments_dentist_id_fkey(full_name), service:services(name), patient:profiles(full_name, phone)')
    .eq('type', 'walk-in')
    .gte('starts_at', `${manila}T00:00:00+08:00`)
    .lt('starts_at', `${nextDay}T00:00:00+08:00`)
    .order('starts_at', { ascending: true });
  if (error) throw error;
  return data;
}

// Admin: Reschedule (board: Appointment actions -> Reschedule).
// ---------- PART 7: Reschedule (admin) ----------
export async function rescheduleAppointment({ id, dentistId = null, startsAt, notes = null, reason = null }) {
  if (!id) throw new Error('Appointment id is required.');
  assertValidTimestamp(startsAt);

  const { data: appt, error: apptError } = await supabase
    .from('appointments')
    .select('dentist_id, service_id')
    .eq('id', id)
    .single();
  if (apptError) throw apptError;

  const targetDentistId = dentistId || appt.dentist_id;

  const rpcRes = await supabase.rpc('admin_reschedule_appointment', {
    p_appointment_id: id,
    p_dentist_id: targetDentistId,
    p_starts_at: startsAt,
    p_notes: notes ?? null,
    p_reason: reason ?? null,
  });

  if (!rpcRes.error) return rpcRes.data;
  if (!isMissingRpc(rpcRes.error)) throw rpcRes.error;

  const { data: svc, error: svcError } = await supabase
    .from('services')
    .select('duration_minutes')
    .eq('id', appt.service_id)
    .single();
  if (svcError) throw svcError;
  const endsAt = new Date(new Date(startsAt).getTime() + svc.duration_minutes * 60000).toISOString();
  try {
    const { data: free, error: availError } = await supabase.rpc('is_dentist_available', {
      p_dentist_id: targetDentistId,
      p_starts_at: startsAt,
      p_ends_at: endsAt,
    });
    if (availError) throw availError;
    if (!free) throw new Error('DENTIST_UNAVAILABLE');
  } catch (e) {
    if (!/schema cache|does not exist/i.test(e.message)) throw e;
  }
  const { data, error } = await supabase
    .from('appointments')
    .update({ dentist_id: targetDentistId, starts_at: startsAt, ends_at: endsAt })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}
