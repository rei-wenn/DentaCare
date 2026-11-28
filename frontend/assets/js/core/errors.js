// Every user-facing error message in one place.
// friendlyError(error) turns a Supabase Auth error, a database function
// error (e.g. "DENTIST_UNAVAILABLE") or a network failure into a short,
// plain sentence. Edit the wording here and it changes everywhere.

// ---------- PART 1: Messages ----------
export const MSG = {
  // connection
  NETWORK: 'We can’t reach the clinic’s server. Check your internet connection and try again.',
  SETUP: 'This feature isn’t ready yet. Please try again later or contact the clinic.',
  GENERIC: 'Something went wrong. Please try again.',
  RATE_LIMIT: 'Too many attempts. Please wait a minute, then try again.',

  // accounts
  NO_ACCOUNT: 'No account uses this email.',
  WRONG_PASSWORD: 'Incorrect password. Please try again.',
  GOOGLE_ONLY: 'This email is linked to a Google account. Use “Continue with Google” to log in.',
  EMAIL_TAKEN: 'This email already has an account.',
  EMAIL_TAKEN_GOOGLE: 'This email is already linked to a Google account. Use “Continue with Google”.',
  EMAIL_NOT_CONFIRMED: 'Please confirm your email first. Open the link we sent to your inbox.',
  EMAIL_INVALID: 'Enter a valid email address, like name@example.com.',
  EMAIL_NO_MAILBOX: 'This email address doesn’t seem to exist. Check the spelling after the “@”.',
  EMAIL_REQUIRED: 'Enter your email address.',
  PASSWORD_REQUIRED: 'Enter your password.',
  PASSWORD_WEAK: 'Use at least 8 characters with at least one letter and one number.',
  USERNAME_REQUIRED: 'Choose a username.',
  USERNAME_INVALID: 'Use 3–20 letters, numbers or underscores (no spaces).',
  USERNAME_TAKEN: 'That username is taken. Try another one.',
  SIGNUP_DISABLED: 'New sign-ups are paused right now. Please contact the clinic.',
  EMAIL_SEND_LIMIT: 'We just sent you an email. Please wait a minute before asking for another.',
  LINK_EXPIRED: 'This link has expired or was already used. Log in to get a new one.',
  GOOGLE_FAILED: 'Google sign-in didn’t finish. Please try again.',
  GOOGLE_DISABLED: 'Google sign-in isn’t available right now. Please use your email and password instead.',
  GOOGLE_CANCELLED: 'Google sign-in was cancelled. You can try again anytime.',
  PROFILE_NOT_FOUND: 'We could not load your profile record. Please refresh and try again.',
  NOT_AUTHENTICATED: 'Your session has ended. Please log in again.',
  PROFILE_INCOMPLETE: 'Please choose a username to finish setting up your account.',

  // booking
  DENTIST_UNAVAILABLE: 'That dentist is no longer free at this time.',
  DATE_IN_PAST: 'That time has already passed. Please choose a later time.',
  SERVICE_NOT_FOUND: 'That service is no longer offered. Please choose another one.',
  APPOINTMENT_NOT_FOUND_OR_NOT_CANCELLABLE: 'This appointment can no longer be cancelled.',
  APPOINTMENT_NOT_FOUND_OR_NOT_PENDING: 'This appointment is no longer pending.',
  SCHEDULE_LOAD: 'The clinic schedule could not be loaded. Please refresh the page.',
  SLOTS_LOAD: 'Open times could not be loaded. Please try again.',
  APPTS_LOAD: 'Your appointments could not be loaded. Please refresh the page.',
};

// ---------- PART 2: Supabase Auth error codes -> messages ----------
const AUTH_CODES = {
  invalid_credentials: MSG.WRONG_PASSWORD,
  email_not_confirmed: MSG.EMAIL_NOT_CONFIRMED,
  user_already_exists: MSG.EMAIL_TAKEN,
  email_exists: MSG.EMAIL_TAKEN,
  weak_password: MSG.PASSWORD_WEAK,
  email_address_invalid: MSG.EMAIL_INVALID,
  signup_disabled: MSG.SIGNUP_DISABLED,
  email_provider_disabled: MSG.SIGNUP_DISABLED,
  over_email_send_rate_limit: MSG.EMAIL_SEND_LIMIT,
  over_request_rate_limit: MSG.RATE_LIMIT,
  otp_expired: MSG.LINK_EXPIRED,
  flow_state_expired: MSG.GOOGLE_FAILED,
  flow_state_not_found: MSG.GOOGLE_FAILED,
  session_not_found: MSG.NOT_AUTHENTICATED,
  // Google OAuth
  access_denied: MSG.GOOGLE_CANCELLED,
  provider_disabled: MSG.GOOGLE_DISABLED,
  oauth_provider_not_supported: MSG.GOOGLE_DISABLED,
  bad_oauth_state: MSG.GOOGLE_FAILED,
  bad_oauth_callback: MSG.GOOGLE_FAILED,
  invalid_grant: MSG.GOOGLE_FAILED,
  validation_failed: MSG.GOOGLE_FAILED,
};

// Older Supabase versions send no code, only text.
const AUTH_TEXT = [
  [/invalid login credentials/i, MSG.WRONG_PASSWORD],
  [/email not confirmed/i, MSG.EMAIL_NOT_CONFIRMED],
  [/already registered|already exists/i, MSG.EMAIL_TAKEN],
  [/password should|password is too weak/i, MSG.PASSWORD_WEAK],
  [/rate limit|too many requests/i, MSG.RATE_LIMIT],
  [/signups not allowed/i, MSG.SIGNUP_DISABLED],
  [/email.*invalid|invalid.*email/i, MSG.EMAIL_INVALID],
  // Google OAuth, before the generic /expired/ so "flow state expired" reads as a Google failure.
  [/provider is not enabled|unsupported provider/i, MSG.GOOGLE_DISABLED],
  [/pkce|code verifier|flow state|bad_oauth/i, MSG.GOOGLE_FAILED],
  [/access_denied|cancelled|canceled/i, MSG.GOOGLE_CANCELLED],
  [/expired/i, MSG.LINK_EXPIRED],
];

// ---------- PART 3: Translate any error ----------
export function isNetworkError(error) {
  const text = `${error?.name ?? ''} ${error?.message ?? ''}`;
  return error?.status === 0 || /AuthRetryableFetchError|failed to fetch|networkerror|load failed|network request failed/i.test(text);
}

// A database function or column the site needs is missing
// (run `npm run db:push`).
export function isSetupError(error) {
  return error?.code === 'PGRST202' || error?.code === '42883' || /could not find the function/i.test(error?.message ?? '');
}

export function friendlyError(error, fallback = MSG.GENERIC) {
  if (!error) return '';
  if (isNetworkError(error)) return MSG.NETWORK;
  if (isSetupError(error)) {
    console.warn('[DentaCare] Database is missing a function. Apply the latest migration.', error);
    return MSG.SETUP;
  }
  if (error.code && AUTH_CODES[error.code]) return AUTH_CODES[error.code];
  // Express API errors carry their own code (e.g. NOT_AUTHENTICATED).
  if (error.code && MSG[error.code]) return MSG[error.code];
  if (error.status === 429) return MSG.RATE_LIMIT;

  const text = error.message ?? '';
  // Database functions raise codes like DENTIST_UNAVAILABLE.
  const dbCode = text.match(/\b[A-Z][A-Z_]{4,}\b/)?.[0];
  if (dbCode && MSG[dbCode]) return MSG[dbCode];

  for (const [pattern, message] of AUTH_TEXT) if (pattern.test(text)) return message;

  console.warn('[DentaCare] Unmapped error:', error);
  return fallback;
}

// The raw code ("USERNAME_TAKEN", "invalid_credentials", ...) for branching.
export function errorCode(error) {
  if (!error) return null;
  if (error.code && AUTH_CODES[error.code]) return error.code;
  return (error.message ?? '').match(/\b[A-Z][A-Z_]{4,}\b/)?.[0] ?? error.code ?? null;
}
