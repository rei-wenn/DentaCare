// Contact page (pages/contact.html):
// - Hydrates clinic address, tap-to-call phone, tap-to-email address and hours
//   from clinic-data.js
// - Mounts the interactive clinic map with "Locate me" (components/clinic-map.js)
// - Computes live Open / Closed status in Asia/Manila from clinic_info.clinic_hours
// - Saves inquiries (with optional phone and a subject) to public.inquiries
//   and displays a "Message received" receipt card
import { sendInquiry } from '../core/api.js';
import { MSG } from '../core/errors.js';
import { getProfile } from '../core/auth.js';
import { getClinicInfo, STATIC_FALLBACK } from '../core/clinic-data.js';
import { mountClinicMap } from '../components/clinic-map.js';
import { telHref, mailHref } from '../core/clinic-contact.js';
import { todayInManila } from '../core/format.js';

const DAY_INDEX = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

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

  // Opening span for a weekday, or null when the clinic is closed that day.
  const spanFor = (d) => {
    for (const row of clinicHours) {
      if (!daysFromRange(row.days).includes(d)) continue;
      const span = String(row.hours || '').split(/[-–]/).map((s) => s.trim());
      if (/closed/i.test(String(row.hours || '')) || span.length < 2) return null;
      const start = parseTimeToMinutes(span[0]);
      const end = parseTimeToMinutes(span[1]);
      return start != null && end != null ? { start, end, opens: span[0], closes: span[1] } : null;
    }
    return null;
  };
  // "Opens tomorrow at 9:00 AM" / "Opens Monday at 9:00 AM" for the next clinic day.
  const nextOpening = () => {
    for (let i = 1; i <= 7; i++) {
      const d = (dow + i) % 7;
      const span = spanFor(d);
      if (!span) continue;
      const day = i === 1 ? 'tomorrow' : DAY_NAMES[d];
      return `Opens ${day} at ${span.opens}`;
    }
    return 'See clinic hours below';
  };

  const today = spanFor(dow);
  if (today && nowMins >= today.start && nowMins < today.end) {
    return { open: true, detail: `Open now · Closes at ${today.closes}` };
  }
  if (today && nowMins < today.start) {
    return { open: false, detail: `Closed · Opens today at ${today.opens}` };
  }
  if (!clinicHours.length) return { open: false, detail: 'See clinic hours below' };
  return { open: false, detail: `Closed · ${nextOpening()}` };
}

const clinicInfoReady = getClinicInfo().catch(() => STATIC_FALLBACK.clinicInfo);

// The clinic's saved map coordinates (clinic_info.map_lat / map_lng), else the built-in pin.
function clinicPoint(info) {
  const lat = Number(info?.map_lat);
  const lng = Number(info?.map_lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng)) return { lat, lng };
  return { lat: STATIC_FALLBACK.clinicInfo.map_lat, lng: STATIC_FALLBACK.clinicInfo.map_lng };
}

// Interactive map with the "Locate me" button (components/clinic-map.js).
mountClinicMap({
  canvas: document.getElementById('clinicMap'),
  button: document.getElementById('locateBtn'),
  summary: document.getElementById('routeSummary'),
  alert: document.getElementById('mapAlert'),
  directions: document.getElementById('clinicDirections'),
  clinic: clinicInfoReady.then(clinicPoint),
});

async function hydrateContactInfo() {
  const info = await clinicInfoReady;
  const addressEl = document.getElementById('clinicAddress');
  const phoneEl = document.getElementById('clinicPhone');
  const emailEl = document.getElementById('clinicEmail');
  const hoursEl = document.getElementById('clinicHoursList');
  const statusEl = document.getElementById('clinicOpenStatus');

  if (addressEl && info.address) addressEl.textContent = info.address;
  if (info.phone) {
    if (phoneEl) {
      phoneEl.textContent = info.phone;
      phoneEl.href = telHref(info.phone);
    }
    const urgentPhone = document.getElementById('urgentPhone');
    if (urgentPhone) {
      urgentPhone.textContent = `Call ${info.phone}`;
      urgentPhone.href = telHref(info.phone);
    }
  }
  if (emailEl && info.email) {
    emailEl.textContent = info.email;
    emailEl.href = mailHref(info.email);
  }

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
  const phone = document.getElementById('inqPhone');
  const subject = document.getElementById('inqSubject');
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
      if (phone && !phone.value) phone.value = profile.phone || '';
    }
  } catch {
    // Not signed in or offline: keep inputs empty.
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const from = name.value.trim();
    const address = email.value.trim().toLowerCase();
    const tel = (phone?.value || '').trim();
    const topic = (subject?.value || '').trim();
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
    if (tel && !/^\+?[\d\s()-]{7,20}$/.test(tel)) {
      say('Please enter a phone number using digits only, such as 0917 123 4567, or leave it empty.');
      phone.focus();
      return;
    }
    if (subject && !topic) {
      say('Please choose a subject for your message.');
      subject.focus();
      return;
    }
    if (text.length < 10) {
      say('Please tell us a little more (at least 10 characters).');
      message.focus();
      return;
    }

    submit.disabled = true;
    say('Sending…');

    // POST /api/inquiries: the Express API checks the message and saves it.
    const { data: sent, error } = await sendInquiry({
      name: from,
      email: address,
      phone: tel || undefined,
      subject: topic || undefined,
      message: text,
    });

    submit.disabled = false;
    if (error) {
      say(error.status === 429 ? MSG.RATE_LIMIT : 'We could not send your message just now. Please try again, or call the clinic.');
      return;
    }

    const shortRef =
      sent?.reference || `INQ-${todayInManila().replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

    form.reset();
    say('');

    if (receipt) {
      document.getElementById('receiptRef').textContent = shortRef;
      document.getElementById('receiptFrom').textContent = `${from} (${address})`;
      const phoneRow = document.getElementById('receiptPhoneRow');
      if (phoneRow) {
        phoneRow.hidden = !tel;
        document.getElementById('receiptPhone').textContent = tel;
      }
      const subjectEl = document.getElementById('receiptSubject');
      if (subjectEl) subjectEl.textContent = topic || 'General question';
      document.getElementById('receiptCopy').textContent = text;
      form.hidden = true;
      receipt.hidden = false;
      receipt.querySelector('h3')?.focus?.();
    } else {
      say(`Thank you. Reference ${shortRef} received — we will get back to you soon.`, true);
    }
  });

  // "Send an urgent inquiry" (and any link with data-subject) preselects the topic.
  document.querySelectorAll('a[data-subject]').forEach((link) => {
    link.addEventListener('click', () => {
      if (subject) subject.value = link.dataset.subject;
      if (receipt && !receipt.hidden) {
        receipt.hidden = true;
        form.hidden = false;
      }
    });
  });

  document.getElementById('sendAnotherBtn')?.addEventListener('click', () => {
    if (receipt) receipt.hidden = true;
    form.hidden = false;
    name.focus();
  });
}
