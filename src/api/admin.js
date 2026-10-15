import { supabase } from './supabaseClient';
// Everything here is enforced by RLS / is_admin() on the database.
// A non-admin calling these will get an error or empty result.

// Thrown when the flow-alignment migration has not been applied yet in SQL Editor.
function missingFunction(error, fn) {
  if (error && /schema cache|does not exist|PGRST20/i.test(`${error.message} ${error.code}`)) {
    throw new Error(
      `${fn}() is missing in Supabase. Apply supabase/migrations/20261014000000_flow_alignment.sql in Dashboard > SQL Editor, then retry.`
    );
  }
  throw error;
}

// ---------- Main Overview (Admin Dashboard boxes) ----------
// ---------- PART 1: Main Overview (dashboard boxes) ----------
export async function getDashboardStats() {
  const { data, error } = await supabase.rpc('admin_dashboard_stats');
  if (error) throw error;
  return data;
}

// ---------- Report: Peak hours/Analytics ----------
// ---------- PART 2: Reports (Peak hours/Analytics) ----------
export async function getReports({ days = 30 } = {}) {
  const { data, error } = await supabase.rpc('admin_reports', { p_days: days });
  if (error) missingFunction(error, 'admin_reports');
  return data;
}

// ---------- Appointment notifications: today's schedule (Calendar view data) ----------
// ---------- PART 3: Today's schedule + patient details ----------
export async function getTodaySchedule() {
  const { data, error } = await supabase.rpc('admin_today_schedule');
  if (error) missingFunction(error, 'admin_today_schedule');
  return data;
}

// ---------- Patient Information: demographics + visit/medical/billing history ----------
export async function getPatientDetails(patientId) {
  const { data, error } = await supabase.rpc('get_patient_details', {
    p_patient_id: patientId,
  });
  if (error) missingFunction(error, 'get_patient_details');
  return data;
}

// ---------- Appointment actions: Confirm / Cancel / Complete / No-show ----------
// Works for walk-ins too. Falls back to a direct update when the migration
// has not been applied yet (admin RLS policy still authorizes it).
const APPOINTMENT_STATUSES = ['pending', 'confirmed', 'cancelled', 'completed', 'no_show'];

// ---------- PART 4: Appointment actions (Confirm / Cancel / Complete / No-show) ----------
export async function adminSetAppointmentStatus(id, status) {
  if (!APPOINTMENT_STATUSES.includes(status)) {
    throw new Error(`Invalid status "${status}". Use: ${APPOINTMENT_STATUSES.join(', ')}`);
  }
  const { data, error } = await supabase.rpc('admin_set_appointment_status', {
    p_appointment_id: id,
    p_status: status,
  });
  if (error) {
    if (/schema cache|does not exist/i.test(error.message)) {
      const patch = { status };
      if (status === 'confirmed') patch.confirmed_at = new Date().toISOString();
      const r = await supabase.from('appointments').update(patch).eq('id', id).select().single();
      if (r.error) throw r.error;
      return r.data;
    }
    throw error;
  }
  return data;
}

export const confirmAppointmentAdmin = (id) => adminSetAppointmentStatus(id, 'confirmed');
export const cancelAppointmentAdmin = (id) => adminSetAppointmentStatus(id, 'cancelled');
export const completeAppointment = (id) => adminSetAppointmentStatus(id, 'completed');
export const markNoShow = (id) => adminSetAppointmentStatus(id, 'no_show');

// ---------- PART 5: Appointment list (optional status/type/date filters) ----------
export async function listAllAppointments({ status, type, from, to } = {}) {
  let q = supabase
    .from('appointments')
    .select('*, patient:profiles(full_name, email, phone), dentist:dentists(full_name), service:services(name)')
    .order('starts_at', { ascending: true });
  if (status) q = q.eq('status', status);
  if (type) q = q.eq('type', type);
  if (from) q = q.gte('starts_at', from);
  if (to) q = q.lt('starts_at', to);
  const { data, error } = await q;
  if (error) throw error;
  return data;
}

// Kept for backwards compatibility; prefer adminSetAppointmentStatus().
export async function setAppointmentStatus(id, status) {
  return adminSetAppointmentStatus(id, status);
}

// ---------- PART 6: Patients + staff roles ----------
export async function listPatients() {
  const { data, error } = await supabase
    .from('profiles').select('*').eq('role', 'patient').order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

// Staff account management (role change is admin-only in RLS).
export async function setUserRole(userId, role) {
  if (!['patient', 'admin'].includes(role)) {
    throw new Error(`Invalid role "${role}". Use: patient, admin`);
  }
  const { data, error } = await supabase
    .from('profiles').update({ role }).eq('id', userId).select().single();
  if (error) throw error;
  return data;
}

// ---------- Dentists ----------
// ---------- PART 7: Dentists (list / add / edit / activate / delete) ----------
export async function listDentistsAdmin() {
  const { data, error } = await supabase
    .from('dentists').select('*, dentist_schedules(*)').order('full_name');
  if (error) throw error;
  return data;
}

export const createDentist = async (d) => {
  const { data, error } = await supabase.from('dentists').insert(d).select().single();
  if (error) throw error; return data;
};
export const updateDentist = async (id, d) => {
  const { data, error } = await supabase.from('dentists').update(d).eq('id', id).select().single();
  if (error) throw error; return data;
};
export const deactivateDentist = (id) => updateDentist(id, { is_active: false });
export const activateDentist = (id) => updateDentist(id, { is_active: true });
export const deleteDentist = async (id) => {
  const { error } = await supabase.from('dentists').delete().eq('id', id);
  if (error) throw error;
};

// Schedules & time off
// ---------- PART 8: Schedules + time off ----------
export const setSchedule = async ({ dentistId, dayOfWeek, startTime, endTime }) => {
  const { error } = await supabase.from('dentist_schedules')
    .insert({ dentist_id: dentistId, day_of_week: dayOfWeek, start_time: startTime, end_time: endTime });
  if (error) throw error;
};
export const deleteSchedule = async (id) => {
  const { error } = await supabase.from('dentist_schedules').delete().eq('id', id);
  if (error) throw error;
};
export const addTimeOff = async ({ dentistId, startsAt, endsAt, reason }) => {
  const { error } = await supabase.from('dentist_time_off')
    .insert({ dentist_id: dentistId, starts_at: startsAt, ends_at: endsAt, reason });
  if (error) throw error;
};

// ---------- Services ----------
// ---------- PART 9: Services (list / add / edit / activate / delete) ----------
export async function listServicesAdmin() {
  const { data, error } = await supabase
    .from('services').select('*').order('name');
  if (error) throw error;
  return data;
}

export const createService = async (s) => {
  const { data, error } = await supabase.from('services').insert(s).select().single();
  if (error) throw error; return data;
};
export const updateService = async (id, s) => {
  const { data, error } = await supabase.from('services').update(s).eq('id', id).select().single();
  if (error) throw error; return data;
};
export const deactivateService = (id) => updateService(id, { is_active: false });
export const activateService = (id) => updateService(id, { is_active: true });
export const deleteService = async (id) => {
  const { error } = await supabase.from('services').delete().eq('id', id);
  if (error) throw error;
};

// Clinic info (Home / About / Contact content)
// ---------- PART 10: Clinic info (Home / About / Contact content) ----------
export const updateClinicInfo = async (info) => {
  const { data, error } = await supabase.from('clinic_info').update(info).eq('id', 1).select().single();
  if (error) throw error; return data;
};
