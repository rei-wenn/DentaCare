import { supabase, friendlyAuthError } from './supabase.js';

// Auth forms (login.html, signup.html) backed by Supabase Auth.
// Replaces the old localStorage prototype (dc_users / dc_user).

const $ = (id) => document.getElementById(id);
const emailOk = (v) => /\S+@\S+\.\S+/.test(v);
const say = (t) => {
  const m = $('msg');
  if (m) m.textContent = t;
};

// ---------- PART 1: Continue with Google ----------
if ($('googleBtn')) {
  $('googleBtn').addEventListener('click', async () => {
    say('');
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${location.origin}/appointment.html` },
    });
    if (error) say(friendlyAuthError(error));
    // Success navigates away to Google; the return lands on appointment.html.
  });
}

// ---------- PART 2: Sign up with email ----------
if ($('signupForm')) {
  $('signupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('name').value.trim();
    const email = $('email').value.trim().toLowerCase();
    const pw = $('password').value;
    if (!name) return say('Please enter your name.');
    if (!emailOk(email)) return say('Please enter a valid email address.');
    if (pw.length < 8) return say('Password must be at least 8 characters.');
    say('');
    const { error } = await supabase.auth.signUp({
      email,
      password: pw,
      options: { data: { full_name: name } },
    });
    if (error) return say(friendlyAuthError(error));
    // Flowchart: account -> Book an appointment page.
    location.href = 'appointment.html';
  });
}

// ---------- PART 3: Log in with email ----------
if ($('loginForm')) {
  // Fixed: the previous version of this handler was garbled
  // (`("email").value` and `awaithash(...)`), so logging in always crashed.
  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('email').value.trim().toLowerCase();
    const pw = $('password').value;
    if (!emailOk(email)) return say('Please enter a valid email address.');
    if (!pw) return say('Please enter your password.');
    say('');
    const { error } = await supabase.auth.signInWithPassword({ email, password: pw });
    if (error) return say(friendlyAuthError(error, 'Email or password is incorrect.'));
    location.href = 'appointment.html';
  });
}
