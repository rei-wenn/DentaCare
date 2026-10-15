import { supabase } from './supabaseClient';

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
// ---------- PART 4: Patient confirm / cancel own appointment ----------
export async function confirmAppointment(appointmentId) {
  const { data, error } = await supabase.rpc('confirm_appointment', {
    p_appointment_id: appointmentId,
  });
  if (error) throw error;
  return data;
}

export async function cancelAppointment(appointmentId) {
  const { data, error } = await supabase.rpc('cancel_appointment', {
    p_appointment_id: appointmentId,
  });
  if (error) throw error;
  return data;
}

// ---------- PART 5: My appointment list ----------
export async function getMyAppointments() {
  const { data, error } = await supabase
    .from('appointments')
    .select('*, dentist:dentists(full_name), service:services(name, duration_minutes)')
    .order('starts_at', { ascending: false });
  if (error) throw error;
  return data;
}

// Admin/staff: walk-in registration (receptionist enters the form, no patient login).
// Form fields on the board: patient name, contact number, existing patient?
// Yes/No, reason for visit, requested service, arrival time, assigned
// dentist, priority/status. Reason -> notes, arrival -> starts_at.
// Requires admin (RLS: appointments admin-all policy).
// ---------- PART 6: Walk-ins (register + daily queue) ----------
export async function createWalkInAppointment({
  dentistId, serviceId, startsAt, walkInName, walkInContact,
  patientId, notes, priority = 'normal',
}) {
  const { data: svc, error: svcError } = await supabase
    .from('services').select('duration_minutes').eq('id', serviceId).single();
  if (svcError) throw svcError;
  const endsAt = new Date(new Date(startsAt).getTime() + svc.duration_minutes * 60000).toISOString();
  // walk_in_contact / priority come from the flow-alignment migration; if it
  // has not been applied yet, retry with just the base columns.
  const full = {
    patient_id: patientId ?? null,
    dentist_id: dentistId,
    service_id: serviceId,
    starts_at: startsAt,
    ends_at: endsAt,
    status: 'confirmed',
    notes: notes ?? null,
    walk_in_name: walkInName,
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
    .select('*, dentist:dentists(full_name), service:services(name), patient:profiles(full_name, phone)')
    .eq('type', 'walk-in')
    .gte('starts_at', `${manila}T00:00:00+08:00`)
    .lt('starts_at', `${nextDay}T00:00:00+08:00`)
    .order('starts_at', { ascending: true });
  if (error) throw error;
  return data;
}

// Admin: Reschedule (board: Appointment actions -> Reschedule).
// Re-checks availability for the new slot, then moves starts_at/ends_at.
// ---------- PART 7: Reschedule (admin) ----------
export async function rescheduleAppointment({ id, startsAt }) {
  const { data: appt, error: apptError } = await supabase
    .from('appointments').select('dentist_id, service_id').eq('id', id).single();
  if (apptError) throw apptError;
  const { data: svc, error: svcError } = await supabase
    .from('services').select('duration_minutes').eq('id', appt.service_id).single();
  if (svcError) throw svcError;
  const endsAt = new Date(new Date(startsAt).getTime() + svc.duration_minutes * 60000).toISOString();
  try {
    const { data: free, error: availError } = await supabase.rpc('is_dentist_available', {
      p_dentist_id: appt.dentist_id,
      p_starts_at: startsAt,
      p_ends_at: endsAt,
    });
    if (availError) throw availError;
    if (!free) throw new Error('DENTIST_UNAVAILABLE');
  } catch (e) {
    // is_dentist_available() comes from the flow-alignment migration; if it
    // is missing, fall through to the update and let the exclusion
    // constraint reject real overlaps.
    if (!/schema cache|does not exist/i.test(e.message)) throw e;
  }
  const { data, error } = await supabase
    .from('appointments').update({ starts_at: startsAt, ends_at: endsAt })
    .eq('id', id).select().single();
  if (error) throw error;
  return data;
}
