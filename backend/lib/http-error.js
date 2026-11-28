// One error type for the whole API. Routes throw it; middleware/errors.js
// turns it into a JSON response: { error: { code, message } }.
export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    if (details) this.details = details;
  }
}

export const badRequest = (message, details) => new HttpError(400, 'BAD_REQUEST', message, details);
export const unauthorized = (message = 'Please log in first.') =>
  new HttpError(401, 'NOT_AUTHENTICATED', message);

// Turn a Supabase/PostgREST error into an HttpError, keeping the database's own
// code and message (e.g. "DENTIST_UNAVAILABLE") so the website can show the
// right sentence from core/errors.js.
export function fromSupabase(error) {
  const code = error?.code || 'DATABASE_ERROR';
  const message = error?.message || 'The database could not complete the request.';
  let status = 400;
  if (/fetch failed|network|ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i.test(message)) status = 503;
  else if (code === 'PGRST301' || code === 'PGRST302' || /jwt/i.test(message)) status = 401;
  else if (code === '42501') status = 403;
  else if (code === 'PGRST202' || code === '42883') status = 501;
  else if (/^5\d\d$/.test(String(error?.status ?? ''))) status = 502;
  return new HttpError(status, code, message);
}
