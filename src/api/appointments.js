import { supabase } from './supabaseClient';

// Open time slots for "Is the dentist available?"  (date format: 'YYYY-MM-DD')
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

export async function getMyAppointments() {
  const { data, error } = await supabase
    .from('appointments')
    .select('*, dentist:dentists(full_name), service:services(name, duration_minutes)')
    .order('starts_at', { ascending: false });
  if (error) throw error;
  return data;
}
