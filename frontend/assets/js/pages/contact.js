// Contact page inquiry form (pages/contact.html).
// Saves the message to public.inquiries so staff can read and reply to it
// from the admin dashboard. Signed-in visitors get their name and email
// filled in automatically.
import { supabase } from '../core/supabase.js';
import { getProfile } from '../core/auth.js';

const form = document.getElementById('inquiryForm');

if (form) {
  const name = document.getElementById('inqName');
  const email = document.getElementById('inqEmail');
  const message = document.getElementById('inqText');
  const status = document.getElementById('inqMsg');
  const submit = form.querySelector('button[type="submit"]');

  const say = (text, ok = false) => {
    status.textContent = text;
    status.classList.toggle('ok', ok);
  };

  // ---------- PART 1: Prefill for signed-in visitors ----------
  try {
    const profile = await getProfile();
    if (profile) {
      if (!name.value) name.value = profile.full_name || profile.username || '';
      if (!email.value) email.value = profile.email || '';
    }
  } catch {
    // Not signed in (or the backend is unreachable): leave the fields empty.
  }

  // ---------- PART 2: Send the inquiry ----------
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const from = name.value.trim();
    const address = email.value.trim().toLowerCase();
    const text = message.value.trim();

    if (!from) {
      say('Please enter your name.');
      name.focus();
      return;
    }
    if (!/\S+@\S+\.\S+/.test(address)) {
      say('Please enter a valid email address.');
      email.focus();
      return;
    }
    if (text.length < 10) {
      say('Please tell us a little more (at least 10 characters).');
      message.focus();
      return;
    }

    submit.disabled = true;
    say('Sending…');

    const { error } = await supabase.from('inquiries').insert({
      name: from,
      email: address,
      message: text,
    });

    submit.disabled = false;
    if (error) {
      say('We could not send your message just now. Please try again, or call the clinic.');
      return;
    }

    form.reset();
    say('Thank you. We received your message and will get back to you soon.', true);
  });
}
