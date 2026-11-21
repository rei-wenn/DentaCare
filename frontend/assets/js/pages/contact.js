// Contact page (pages/contact.html):
// - Hydrates clinic address, phone, email, and hours from clinic-data.js
// - Computes live Open / Closed status in Asia/Manila from clinic_info.clinic_hours
// - Saves inquiries to public.inquiries and displays a "Message received" receipt card
import { supabase } from '../core/supabase.js';
import { getProfile } from '../core/auth.js';
import { getClinicInfo } from '../core/clinic-data.js';
import { todayInManila } from '../core/format.js';

const DAY_INDEX = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

function parseTimeToMinutes(label) {
  const m = String(label || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (!m) return null;
  let hour = Number(m[1]) % 12;
  const mins = Number(m[2] || 0);
  if (m[3].toUpperCase() === 'PM') hour += 12;
  return hour * 60 + mins;
}

function daysFromRange(expr) {
  const clean = String(expr || '').toLowerCase().trim();
  const range = clean.match(/(sun|mon|tue|wed|thu|fri|sat)\s*[-–to]+\s*(sun|mon|tue|wed|thu|fri|sat)/);
  if (range) {
    const start = DAY_INDEX[range[1]];
    const end = DAY_INDEX[range[2]];
    const out = [];
    let cur = start;
    for (let i = 0; i < 7; i++) {
      out.push(cur);
      if (cur === end) break;
      cur = (cur + 1) % 7;
    }
    return out;
  }
  const hits = clean.match(/sun|mon|tue|wed|thu|fri|sat/g) || [];
  return hits.map((d) => DAY_INDEX[d]);
}

function computeManilaOpenState(clinicHours = []) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const weekday = (parts.find((p) => p.type === 'weekday')?.value || 'Mon').slice(0, 3).toLowerCase();
  const dow = DAY_INDEX[weekday] ?? 1;
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  const nowMins = hour * 60 + minute;

  for (const row of clinicHours) {
    const days = daysFromRange(row.days);
    if (!days.includes(dow)) continue;
    if (/closed/i.test(String(row.hours || ''))) {
      return { open: false, detail: 'Closed today (Asia/Manila)' };
    }
    const span = String(row.hours || '').split(/[-–]/);
    if (span.length >= 2) {
      const start = parseTimeToMinutes(span[0]);
      const end = parseTimeToMinutes(span[1]);
      if (start != null && end != null) {
        if (nowMins >= start && nowMins < end) {
          return { open: true, detail: `Open now · Closes ${span[1].trim()} (Manila)` };
        }
        if (nowMins < start) {
          return { open: false, detail: `Closed · Opens today at ${span[0].trim()} (Manila)` };
        }
        return { open: false, detail: `Closed for the day · Reopens next clinic day` };
      }
    }
  }
  return { open: false, detail: 'Check sample clinic hours below' };
}

async function hydrateContactInfo() {
  const info = await getClinicInfo();
  const addressEl = document.getElementById('clinicAddress');
  const phoneEl = document.getElementById('clinicPhone');
  const emailEl = document.getElementById('clinicEmail');
  const hoursEl = document.getElementById('clinicHoursList');
  const statusEl = document.getElementById('clinicOpenStatus');

  if (addressEl && info.address) addressEl.textContent = info.address;
  if (phoneEl && info.phone) phoneEl.textContent = info.phone;
  if (emailEl && info.email) emailEl.textContent = info.email;

  const hours = Array.isArray(info.clinic_hours) ? info.clinic_hours : [];
  if (hoursEl && hours.length) {
    hoursEl.textContent = '';
    hours.forEach((h) => {
      const line = document.createElement('div');
      line.textContent = `${h.days}: ${h.hours}`;
      hoursEl.append(line);
    });
  }

  if (statusEl) {
    const state = computeManilaOpenState(hours);
    statusEl.className = `status-pill ${state.open ? 'status-pill--completed' : 'status-pill--no_show'}`;
    statusEl.textContent = state.detail;
  }
}

hydrateContactInfo();

// ---------- Inquiry form + confirmation receipt ----------
const form = document.getElementById('inquiryForm');
const receipt = document.getElementById('inquiryReceipt');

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

  try {
    const profile = await getProfile();
    if (profile) {
      if (!name.value) name.value = profile.full_name || profile.username || '';
      if (!email.value) email.value = profile.email || '';
    }
  } catch {
    // Not signed in or offline: keep inputs empty.
  }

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

    const { data: inserted, error } = await supabase
      .from('inquiries')
      .insert({ name: from, email: address, message: text })
      .select('id, created_at')
      .maybeSingle();

    submit.disabled = false;
    if (error) {
      say('We could not send your message just now. Please try again, or call the clinic.');
      return;
    }

    const shortRef = inserted?.id
      ? `INQ-${String(inserted.id).slice(0, 8).toUpperCase()}`
      : `INQ-${todayInManila().replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

    form.reset();
    say('');

    if (receipt) {
      document.getElementById('receiptRef').textContent = shortRef;
      document.getElementById('receiptFrom').textContent = `${from} (${address})`;
      document.getElementById('receiptCopy').textContent = text;
      form.hidden = true;
      receipt.hidden = false;
      receipt.querySelector('h3')?.focus?.();
    } else {
      say(`Thank you. Reference ${shortRef} received — we will get back to you soon.`, true);
    }
  });

  document.getElementById('sendAnotherBtn')?.addEventListener('click', () => {
    if (receipt) receipt.hidden = true;
    form.hidden = false;
    name.focus();
  });
}
