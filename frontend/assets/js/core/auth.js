// Session + profile helpers, OAuth session settling, provider helpers, and
// "where does this user go next?" rules.
import { supabase } from './supabase.js';
import {
  waitForOAuthSession as waitOAuthCore,
  getAuthProviders,
  hasProvider,
  displayName,
  pageUrl,
  safeNext,
  nextParam,
  pathAfterLogin,
} from './auth-helpers.js';

export { getAuthProviders, hasProvider, displayName, pageUrl, safeNext, nextParam, pathAfterLogin };

export async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data.session ?? null;
}

export function waitForOAuthSession(opts = {}) {
  return waitOAuthCore({ client: supabase, ...opts });
}

export async function getProfile() {
  const session = await getSession();
  if (!session) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('id, username, full_name, email, phone, age, avatar_url, email_notifications, reminder_notifications, role')
    .eq('id', session.user.id)
    .maybeSingle();
  if (error) {
    if (error.code === '42703') {
      const retry = await supabase
        .from('profiles')
        .select('id, username, full_name, email, phone, age, role')
        .eq('id', session.user.id)
        .maybeSingle();
      if (retry.error) {
        const minimal = await supabase
          .from('profiles')
          .select('id, username, full_name, email, role')
          .eq('id', session.user.id)
          .maybeSingle();
        if (minimal.error) throw minimal.error;
        return (
          minimal.data ?? {
            id: session.user.id,
            username: null,
            full_name: '',
            email: session.user.email,
            role: 'patient',
          }
        );
      }
      return (
        retry.data ?? {
          id: session.user.id,
          username: null,
          full_name: '',
          email: session.user.email,
          role: 'patient',
        }
      );
    }
    throw error;
  }
  return (
    data ?? {
      id: session.user.id,
      username: null,
      full_name: '',
      email: session.user.email,
      phone: null,
      age: null,
      avatar_url: null,
      email_notifications: true,
      reminder_notifications: true,
      role: 'patient',
    }
  );
}

export async function signOut() {
  await supabase.auth.signOut();
}
