// Form rules shared by sign-up, login and the username step.
// The same username rule is enforced again in the database
// (public.is_valid_username), so the two always agree.
import { MSG } from './errors.js';

// ---------- PART 1: Field rules (return an error message or '') ----------
const RESERVED = ['admin', 'administrator', 'dentacare', 'support', 'staff', 'root'];

export function checkUsername(value) {
  if (!value) return MSG.USERNAME_REQUIRED;
  if (!/^[A-Za-z0-9_]{3,20}$/.test(value)) return MSG.USERNAME_INVALID;
  if (RESERVED.includes(value.toLowerCase())) return MSG.USERNAME_TAKEN;
  return '';
}

export function checkEmail(value) {
  if (!value) return MSG.EMAIL_REQUIRED;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return MSG.EMAIL_INVALID;
  return '';
}

export function checkNewPassword(value) {
  if (!value) return MSG.PASSWORD_REQUIRED;
  if (value.length < 8 || !/[A-Za-z]/.test(value) || !/\d/.test(value)) return MSG.PASSWORD_WEAK;
  return '';
}

// Turn "Maria Santos" / "maria.santos@gmail.com" into a username suggestion.
export function suggestUsername(text) {
  const base = (text ?? '').split('@')[0].replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return base.slice(0, 20).padEnd(3, '1');
}

// ---------- PART 2: Common email typos ----------
const DOMAIN_FIXES = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gamil.com': 'gmail.com',
  'gmail.con': 'gmail.com', 'gnail.com': 'gmail.com', 'yaho.com': 'yahoo.com', 'yahoo.co': 'yahoo.com',
  'hotmial.com': 'hotmail.com', 'hotmail.co': 'hotmail.com', 'outlok.com': 'outlook.com', 'iclod.com': 'icloud.com',
};

// "maria@gmial.com" -> "maria@gmail.com" (or null when nothing to fix)
export function suggestEmailFix(email) {
  const [user, domain] = email.toLowerCase().split('@');
  return DOMAIN_FIXES[domain] ? `${user}@${DOMAIN_FIXES[domain]}` : null;
}

// ---------- PART 3: Does the email's domain accept mail? ----------
// Looks up the domain's mail servers (MX records) through Cloudflare's
// public DNS. This proves the address is outside-the-system real at the
// domain level; the confirmation email then proves the inbox itself.
// Returns true / false, or null when the check could not run (offline,
// blocked) so the sign-up is never stopped by the check itself.
export async function emailDomainAcceptsMail(email) {
  const domain = email.split('@')[1];
  if (!domain) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`,
      { headers: { accept: 'application/dns-json' }, signal: controller.signal }
    );
    if (!res.ok) return null;
    const dns = await res.json();
    if (dns.Status === 3) return false; // domain does not exist
    if (dns.Status !== 0) return null;
    const mx = (dns.Answer ?? []).filter((a) => a.type === 15);
    // "0 ." is a "null MX": the domain says it never receives mail.
    return mx.length > 0 && !mx.every((a) => /^0\s+\.?$/.test(a.data.trim()));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
