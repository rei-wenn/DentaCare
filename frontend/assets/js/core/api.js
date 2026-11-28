// Client for the DentaCare Express API (backend/, served at /api).
//
// Each helper returns { data, error } like the Supabase client does, so the
// pages keep their existing error handling (core/errors.js).
//
// If the site is opened without the Express server (for example a plain
// static host), /api does not exist; the helpers then fall back to calling
// Supabase directly, so the website keeps working.
import { supabase } from './supabase.js';

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    if (details) this.details = details;
  }
}

// The API is not there at all (static hosting): use the direct fallback.
class ApiUnavailable extends Error {}

async function accessToken() {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token ?? null;
  } catch {
    return null;
  }
}

// Low-level request. Resolves with the JSON body, or throws ApiError
// (the API answered with an error) / ApiUnavailable (no API to answer).
export async function apiFetch(path, { method = 'GET', body, auth = false } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const token = await accessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiUnavailable('API unreachable');
  }

  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  if (!isJson) throw new ApiUnavailable(`API not found (${res.status})`);

  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const e = payload?.error ?? {};
    throw new ApiError(res.status, e.code ?? `HTTP_${res.status}`, e.message ?? 'Request failed.', e.details);
  }
  return payload;
}

// Run the API call; if there is no API, run the direct Supabase fallback.
async function withFallback(callApi, fallback) {
  try {
    return { data: await callApi(), error: null };
  } catch (err) {
    if (err instanceof ApiUnavailable) return fallback();
    return { data: null, error: err };
  }
}

// ---------- Public clinic data ----------
export function fetchClinic() {
  return apiFetch('/clinic');
}

export function getServicesList() {
  return withFallback(
    () => apiFetch('/services'),
    () => supabase.from('services').select('id, name, duration_minutes').eq('is_active', true).order('name')
  );
}

export function getDentistsList() {
  return withFallback(
    () => apiFetch('/dentists'),
    () => supabase.from('dentists').select('id, full_name, specialization').eq('is_active', true).order('full_name')
  );
}

// ---------- Booking ----------
export function getAvailableSlots({ dentistId, serviceId, date }) {
  const qs = new URLSearchParams({ dentistId, serviceId, date }).toString();
  return withFallback(
    () => apiFetch(`/slots?${qs}`),
    () => supabase.rpc('get_available_slots', { p_dentist_id: dentistId, p_date: date, p_service_id: serviceId })
  );
}

export function bookAppointment({ dentistId, serviceId, startsAt, notes }) {
  return withFallback(
    () => apiFetch('/appointments', { method: 'POST', auth: true, body: { dentistId, serviceId, startsAt, notes } }),
    () =>
      supabase.rpc('book_appointment', {
        p_dentist_id: dentistId,
        p_service_id: serviceId,
        p_starts_at: startsAt,
        p_notes: notes || null,
      })
  );
}

// ---------- Contact form ----------
// Resolves { data: { id, reference }, error }.
export function sendInquiry({ name, email, phone, subject, message }) {
  return withFallback(
    () => apiFetch('/inquiries', { method: 'POST', body: { name, email, phone, subject, message } }),
    async () => {
      const id = globalThis.crypto?.randomUUID?.() || null;
      const row = { name, email, message };
      if (id) row.id = id;
      if (phone) row.phone = phone;
      if (subject) row.subject = subject;
      let { error } = await supabase.from('inquiries').insert(row);
      // Database not migrated yet (no phone/subject columns): fold them into the message.
      if (error && (phone || subject) && /column|schema cache|PGRST204|42703/i.test(`${error.code} ${error.message}`)) {
        const header = [subject && `Subject: ${subject}`, phone && `Phone: ${phone}`].filter(Boolean).join('\n');
        const fallback = { name, email, message: `${header}\n\n${message}` };
        if (id) fallback.id = id;
        ({ error } = await supabase.from('inquiries').insert(fallback));
      }
      if (error) return { data: null, error };
      return { data: { id, reference: id ? `INQ-${id.slice(0, 8).toUpperCase()}` : null }, error: null };
    }
  );
}
