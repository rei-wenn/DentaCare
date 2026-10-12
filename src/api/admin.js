import { supabase } from './supabaseClient';
// Everything here is enforced by RLS / is_admin() on the database.
// A non-admin calling these will get an error or empty result.

export async function getDashboardStats() {
  const { data, error } = await supabase.rpc('admin_dashboard_stats');
  if (error) throw error;
  return data;
}

export async function listAllAppointments({ status } = {}) {
  let q = supabase
    .from('appointments')
    .select('*, patient:profiles(full_name, email, phone), dentist:dentists(full_name), service:services(name)')
    .order('starts_at', { ascending: true });
  if (status) q = q.eq('status', status);
  const { data, error } = await q;
  if (error) throw error;
  return data;
}

export async function setAppointmentStatus(id, status) {
  const { data, error } = await supabase
    .from('appointments').update({ status }).eq('id', id).select().single();
  if (error) throw error;
  return data;
}

export async function listPatients() {
  const { data, error } = await supabase
    .from('profiles').select('*').eq('role', 'patient').order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

// Dentists
export const createDentist = async (d) => {
  const { data, error } = await supabase.from('dentists').insert(d).select().single();
  if (error) throw error; return data;
};
export const updateDentist = async (id, d) => {
  const { data, error } = await supabase.from('dentists').update(d).eq('id', id).select().single();
  if (error) throw error; return data;
};

// Schedules & time off
export const setSchedule = async ({ dentistId, dayOfWeek, startTime, endTime }) => {
  const { error } = await supabase.from('dentist_schedules')
    .insert({ dentist_id: dentistId, day_of_week: dayOfWeek, start_time: startTime, end_time: endTime });
  if (error) throw error;
};
export const addTimeOff = async ({ dentistId, startsAt, endsAt, reason }) => {
  const { error } = await supabase.from('dentist_time_off')
    .insert({ dentist_id: dentistId, starts_at: startsAt, ends_at: endsAt, reason });
  if (error) throw error;
};

// Services
export const createService = async (s) => {
  const { data, error } = await supabase.from('services').insert(s).select().single();
  if (error) throw error; return data;
};
export const updateService = async (id, s) => {
  const { data, error } = await supabase.from('services').update(s).eq('id', id).select().single();
  if (error) throw error; return data;
};

// Clinic info (Home / About / Contact content)
export const updateClinicInfo = async (info) => {
  const { data, error } = await supabase.from('clinic_info').update(info).eq('id', 1).select().single();
  if (error) throw error; return data;
};
