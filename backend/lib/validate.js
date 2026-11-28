// Input checks for the API. The same rules as the website's forms, so a
// request sent without the website (curl, Postman) is checked too.
import { badRequest } from './http-error.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const isUuid = (v) => typeof v === 'string' && UUID.test(v);

export function isDate(v) {
  if (typeof v !== 'string' || !DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export function requireUuid(value, field) {
  if (!isUuid(value)) throw badRequest(`${field} must be a valid id.`, { field });
  return value;
}

export function requireDate(value, field) {
  if (!isDate(value)) throw badRequest(`${field} must be a date like 2026-12-01.`, { field });
  return value;
}

export function requireIsoDateTime(value, field) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw badRequest(`${field} must be a date and time.`, { field });
  }
  return value;
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// Contact form ("Send us a message")
export function validateInquiry(body = {}) {
  const name = text(body.name);
  const email = text(body.email).toLowerCase();
  const phone = text(body.phone);
  const subject = text(body.subject);
  const message = text(body.message);

  if (!name) throw badRequest('Please enter your name.', { field: 'name' });
  if (name.length > 120) throw badRequest('Your name is too long.', { field: 'name' });
  if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 254) {
    throw badRequest('Please enter a valid email address.', { field: 'email' });
  }
  if (phone && !/^\+?[\d\s()-]{7,20}$/.test(phone)) {
    throw badRequest('Please enter a phone number using digits only.', { field: 'phone' });
  }
  if (subject.length > 120) throw badRequest('The subject is too long.', { field: 'subject' });
  if (message.length < 10) {
    throw badRequest('Please tell us a little more (at least 10 characters).', { field: 'message' });
  }
  if (message.length > 5000) throw badRequest('Your message is too long.', { field: 'message' });

  const row = { name, email, message };
  if (phone) row.phone = phone;
  if (subject) row.subject = subject;
  return row;
}

// New appointment
export function validateBooking(body = {}) {
  const notes = text(body.notes);
  if (notes.length > 1000) throw badRequest('Notes are too long.', { field: 'notes' });
  return {
    p_dentist_id: requireUuid(body.dentistId, 'dentistId'),
    p_service_id: requireUuid(body.serviceId, 'serviceId'),
    p_starts_at: requireIsoDateTime(body.startsAt, 'startsAt'),
    p_notes: notes || null,
  };
}
