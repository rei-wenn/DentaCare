import { supabase } from './supabaseClient.js';
import { checkEmail, checkUsername } from '../../frontend/assets/js/core/validate.js';

function isMissingRpc(error) {
  return !!error && /schema cache|does not exist|Could not find the function|PGRST202/i.test(`${error.message || ''} ${error.code || ''}`);
}

/**
 * Complete or update a patient's profile atomically.
 * Uses `complete_patient_profile` RPC when available, falling back to `set_my_username` + profile update.
 */
export async function completePatientProfile({ username, fullName, phone = null, age = null } = {}) {
  const cleanUser = String(username ?? '').trim();
  const userErr = checkUsername(cleanUser);
  if (userErr) throw new Error(userErr);

  const cleanName = String(fullName ?? '').trim();
  if (!cleanName) throw new Error('Full name is required.');

  let parsedAge = null;
  if (age !== null && age !== undefined && String(age).trim() !== '') {
    const n = Number(age);
    if (!Number.isInteger(n) || n < 0 || n > 120) {
      throw new Error('Age must be a whole number between 0 and 120.');
    }
    parsedAge = n;
  }

  const cleanPhone = phone != null && String(phone).trim() ? String(phone).trim() : null;

  const { data, error } = await supabase.rpc('complete_patient_profile', {
    p_username: cleanUser,
    p_full_name: cleanName,
    p_phone: cleanPhone,
    p_age: parsedAge,
  });

  if (!error) return data;
  if (!isMissingRpc(error)) throw error;

  // Fallback for pre-Plan-04 databases
  const { error: uErr } = await supabase.rpc('set_my_username', { p_username: cleanUser });
  if (uErr) throw uErr;

  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;
  if (!userId) throw new Error('Not authenticated.');

  const { data: updated, error: pErr } = await supabase
    .from('profiles')
    .update({ full_name: cleanName, phone: cleanPhone, age: parsedAge })
    .eq('id', userId)
    .select()
    .single();
  if (pErr) throw pErr;
  return updated;
}

/** Update email and 24-hour reminder notification preferences for a profile. */
export async function updateNotificationPreferences({
  userId,
  emailNotifications,
  reminderNotifications,
} = {}) {
  let targetId = userId;
  if (!targetId) {
    const { data: sessionData } = await supabase.auth.getSession();
    targetId = sessionData?.session?.user?.id;
  }
  if (!targetId) throw new Error('userId or active session is required.');

  const patch = {};
  if (emailNotifications !== undefined) patch.email_notifications = Boolean(emailNotifications);
  if (reminderNotifications !== undefined) patch.reminder_notifications = Boolean(reminderNotifications);
  if (!Object.keys(patch).length) throw new Error('At least one notification preference must be provided.');

  const { data, error } = await supabase
    .from('profiles')
    .update(patch)
    .eq('id', targetId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Submit a public clinic inquiry from the Contact page. */
export async function submitInquiry({ name, email, message } = {}) {
  const cleanName = String(name ?? '').trim();
  if (!cleanName) throw new Error('Name is required.');

  const cleanEmail = String(email ?? '').trim().toLowerCase();
  const emailErr = checkEmail(cleanEmail);
  if (emailErr) throw new Error(emailErr);

  const cleanMessage = String(message ?? '').trim();
  if (cleanMessage.length < 10) {
    throw new Error('Inquiry message must be at least 10 characters.');
  }

  const { data, error } = await supabase
    .from('inquiries')
    .insert({
      name: cleanName,
      email: cleanEmail,
      message: cleanMessage,
      status: 'new',
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}
