// Dedicated Patient Portal (account/portal.html):
// 4 tabs: My Appointments (with Supabase Realtime), Treatment History,
// Bills & Receipts, and Profile & Notification Preferences.
import { supabase } from '../core/supabase.js';
import { getSession, getProfile, displayName, getAuthProviders } from '../core/auth.js';
import { subscribePatientAppointments } from '../core/realtime.js';
import { fmtDate, fmtTime, peso, dentistName } from '../core/format.js';
import { friendlyError } from '../core/errors.js';
import { $, setStatus, setBusy } from '../core/form.js';
import { ROUTES, route } from '../core/routes.js';
import { showToast, createRetryBanner } from '../components/toast.js';
import { buildGoogleCalendarUrl, downloadIcsFile } from '../components/calendar-export.js';

const PREFS_STORAGE_KEY = 'dentacare:email-prefs:v1';

const STATUS_LABEL = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

function statusPill(status) {
  const key = String(status || '').toLowerCase().replace(/[\s-]/g, '_');
  const span = document.createElement('span');
  span.className = 'status-pill status-pill--' + key;
  span.textContent = STATUS_LABEL[key] || status || '—';
  return span;
}

function initialsFor(name) {
  const parts = String(name || 'DC').trim().split(/\s+/);
  return (parts[0][0] + (parts[1]?.[0] || parts[0][1] || '')).toUpperCase();
}

function buildTracker(appt) {
  const ul = document.createElement('ul');
  ul.className = 'visit-tracker';
  const status = String(appt.status || 'pending').toLowerCase();
  const isConfirmed = status === 'confirmed' || status === 'completed';
  const steps = [
    ['Requested', true],
    [isConfirmed ? 'Confirmed · Email sent' : 'Confirmed', isConfirmed],
    [appt.reminder_sent_at ? 'Reminder sent' : 'Reminder scheduled', Boolean(appt.reminder_sent_at) || status === 'completed'],
    ['Completed', status === 'completed'],
  ];
  steps.forEach(([label, done]) => {
    const li = document.createElement('li');
    if (done) li.className = 'is-done';
    li.textContent = label;
    ul.append(li);
  });
  return ul;
}

const session = await getSession();
let profile = null;
try {
  profile = await getProfile();
} catch {
  profile = null;
}

if ($('portalLoading')) $('portalLoading').hidden = true;
if (!session || !profile) {
  $('portalGate').hidden = false;
} else if (!profile.username) {
  location.replace(route(ROUTES.completeProfile, { next: ROUTES.portal }));
} else {
  $('portalApp').hidden = false;
  $('portalGreeting').textContent = `Welcome back, ${displayName(profile)} (${profile.email || ''})`;
  initTabs();
  initProfileTab(session, profile);
  await Promise.allSettled([loadAppointments(), loadRecords(), loadBills()]);

  // Subscribe to Realtime appointment updates for this patient
  subscribePatientAppointments(
    profile.id,
    () => {
      showToast({ message: 'Your appointment status was just updated.', tone: 'info' });
      loadAppointments();
    },
    (status) => {
      const badge = $('realtimeBadge');
      if (!badge) return;
      badge.textContent = status === 'SUBSCRIBED' ? 'Live updates active' : 'Sync ready';
    }
  );
}

// ---------- Tabs ----------
function resolveTabFromUrl() {
  const hashKey = location.hash.replace(/^#/, '').toLowerCase();
  if (hashKey === 'preferences' || hashKey === 'profile') return 'profile';
  if (['appointments', 'records', 'bills'].includes(hashKey)) return hashKey;
  const q = (new URLSearchParams(location.search).get('tab') || '').toLowerCase();
  if (q === 'preferences') return 'profile';
  return q || 'appointments';
}

function initTabs() {
  const tabs = [...document.querySelectorAll('.portal-tab')];
  const panels = [...document.querySelectorAll('.portal-panel')];

  function activate(tabKey) {
    const valid = tabs.some((t) => t.dataset.tab === tabKey) ? tabKey : 'appointments';
    tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === valid)));
    panels.forEach((p) => {
      p.hidden = p.id !== `panel-${valid}`;
    });
    const url = new URL(location.href);
    url.searchParams.set('tab', valid);
    history.replaceState(null, '', url);
  }

  tabs.forEach((t) => t.addEventListener('click', () => activate(t.dataset.tab)));
  window.addEventListener('hashchange', () => activate(resolveTabFromUrl()));
  activate(resolveTabFromUrl());
}

// ---------- Cancel Dialog ----------
const cancelDialog = $('portalCancelDialog');
let pendingCancelId = null;

$('portalCancelKeep')?.addEventListener('click', () => {
  pendingCancelId = null;
  cancelDialog?.close();
});

$('portalCancelConfirm')?.addEventListener('click', async () => {
  if (!pendingCancelId) return;
  const id = pendingCancelId;
  pendingCancelId = null;
  cancelDialog?.close();
  const { error } = await supabase.rpc('cancel_appointment', { p_appointment_id: id });
  if (error) {
    showToast({ message: friendlyError(error), tone: 'error' });
    return;
  }
  showToast({ message: 'Appointment cancelled.', tone: 'info' });
  await loadAppointments();
});

// ---------- Tab 1: My Appointments ----------
async function loadAppointments() {
  const upcomingBox = $('upcomingList');
  const pastBox = $('pastList');
  if (!upcomingBox || !pastBox) return;

  upcomingBox.textContent = '';
  const sk = document.createElement('div');
  sk.className = 'skeleton skeleton--card';
  upcomingBox.append(sk);

  let { data, error } = await supabase
    .from('appointments')
    .select(
      'id, starts_at, status, notes, reminder_sent_at, status_reason, dentist_id, service_id, dentist:dentists!appointments_dentist_id_fkey(full_name), service:services(name, duration_minutes)'
    )
    .eq('patient_id', profile.id)
    .order('starts_at', { ascending: false });

  if (error && (error.code === '42703' || /reminder_sent_at|status_reason/i.test(error.message || ''))) {
    ({ data, error } = await supabase
      .from('appointments')
      .select(
        'id, starts_at, status, notes, dentist_id, service_id, dentist:dentists!appointments_dentist_id_fkey(full_name), service:services(name, duration_minutes)'
      )
      .eq('patient_id', profile.id)
      .order('starts_at', { ascending: false }));
  }

  upcomingBox.textContent = '';
  pastBox.textContent = '';

  if (error) {
    upcomingBox.append(createRetryBanner({ message: friendlyError(error), onRetry: loadAppointments }));
    return;
  }

  const now = Date.now();
  const upcoming = (data ?? []).filter(
    (a) => (a.status === 'pending' || a.status === 'confirmed') && new Date(a.starts_at).getTime() >= now - 3600000
  );
  const past = (data ?? []).filter((a) => !upcoming.includes(a));

  if (!upcoming.length) {
    const empty = document.createElement('div');
    empty.className = 'portal-card';
    empty.textContent = 'No upcoming appointments scheduled.';
    upcomingBox.append(empty);
  } else {
    upcoming.reverse().forEach((a) => {
      const card = document.createElement('article');
      card.className = 'portal-card';

      const head = document.createElement('div');
      head.className = 'visit-card-head';

      const info = document.createElement('div');
      const title = document.createElement('h3');
      title.className = 'visit-card-title';
      title.textContent = a.service?.name ?? 'Dental Visit';
      const meta = document.createElement('p');
      meta.className = 'visit-card-meta';
      meta.textContent = `${fmtDate(a.starts_at)} · ${fmtTime(a.starts_at)} · ${dentistName(a.dentist?.full_name) || 'Dentist'}`;
      info.append(title, meta);

      head.append(info, statusPill(a.status));

      const actions = document.createElement('div');
      actions.className = 'visit-card-actions';

      const resched = document.createElement('a');
      resched.className = 'btn btn-ghost btn-sm';
      resched.href = route(ROUTES.book, { reschedule: a.id });
      resched.textContent = 'Reschedule';

      const calPayload = {
        title: `DentaCare: ${a.service?.name ?? 'Visit'}`,
        description: `With ${dentistName(a.dentist?.full_name) || 'Dentist'}`,
        startsAt: a.starts_at,
        durationMinutes: a.service?.duration_minutes ?? 30,
      };
      const gcal = document.createElement('a');
      gcal.className = 'btn btn-ghost btn-sm';
      gcal.href = buildGoogleCalendarUrl(calPayload);
      gcal.target = '_blank';
      gcal.rel = 'noopener';
      gcal.textContent = 'Google Calendar';

      const ics = document.createElement('button');
      ics.type = 'button';
      ics.className = 'btn btn-ghost btn-sm';
      ics.textContent = '.ics';
      ics.addEventListener('click', () => downloadIcsFile(calPayload));

      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn btn-ghost btn-sm';
      cancel.textContent = 'Cancel';
      cancel.addEventListener('click', () => {
        pendingCancelId = a.id;
        $('portalCancelDesc').textContent = `Cancel ${a.service?.name ?? 'this visit'} on ${fmtDate(a.starts_at, 'short')} at ${fmtTime(a.starts_at)}?`;
        cancelDialog?.showModal();
      });

      actions.append(resched, gcal, ics, cancel);
      card.append(head, buildTracker(a), actions);
      upcomingBox.append(card);
    });
  }

  if (!past.length) {
    const empty = document.createElement('div');
    empty.className = 'portal-card';
    empty.textContent = 'No past or cancelled visits yet.';
    pastBox.append(empty);
  } else {
    past.forEach((a) => {
      const card = document.createElement('article');
      card.className = 'portal-card';

      const head = document.createElement('div');
      head.className = 'visit-card-head';

      const info = document.createElement('div');
      const title = document.createElement('h3');
      title.className = 'visit-card-title';
      title.textContent = a.service?.name ?? 'Dental Visit';
      const meta = document.createElement('p');
      meta.className = 'visit-card-meta';
      meta.textContent = `${fmtDate(a.starts_at, 'short')} · ${fmtTime(a.starts_at)} · ${dentistName(a.dentist?.full_name) || 'Dentist'}`;
      info.append(title, meta);

      head.append(info, statusPill(a.status));

      const actions = document.createElement('div');
      actions.className = 'visit-card-actions';
      const again = document.createElement('a');
      again.className = 'btn btn-ghost btn-sm';
      again.href = route(ROUTES.book, { dentist: a.dentist_id, service: a.service_id });
      again.textContent = 'Book again';
      actions.append(again);

      card.append(head, actions);
      pastBox.append(card);
    });
  }
}

// ---------- Tab 2: Treatment History ----------
async function loadRecords() {
  const host = $('recordsList');
  if (!host) return;
  host.textContent = '';

  const { data, error } = await supabase
    .from('medical_records')
    .select('id, record_date, diagnosis, treatment, notes, document_url, dentist:dentists(full_name)')
    .eq('patient_id', profile.id)
    .order('record_date', { ascending: false });

  if (error) {
    host.append(createRetryBanner({ message: 'Could not load treatment history.', onRetry: loadRecords }));
    return;
  }

  if (!data?.length) {
    const card = document.createElement('div');
    card.className = 'portal-card';
    card.textContent = 'No treatment records yet. Notes added by your dentist after visits will appear here.';
    host.append(card);
    return;
  }

  data.forEach((r) => {
    const card = document.createElement('article');
    card.className = 'record-card';

    const date = document.createElement('p');
    date.className = 'record-date';
    date.textContent = `${fmtDate(r.record_date, 'short')}${r.dentist?.full_name ? ` · ${dentistName(r.dentist.full_name)}` : ''}`;

    const h3 = document.createElement('h3');
    h3.textContent = r.treatment || r.diagnosis || 'Clinical visit';

    card.append(date, h3);

    if (r.diagnosis) {
      const diag = document.createElement('p');
      diag.textContent = `Diagnosis: ${r.diagnosis}`;
      card.append(diag);
    }
    if (r.notes) {
      const notes = document.createElement('p');
      notes.textContent = `Clinical notes: ${r.notes}`;
      card.append(notes);
    }
    const docUrl = r.document_url || r.attachment_url;
    if (docUrl) {
      const link = document.createElement('a');
      link.className = 'btn btn-ghost btn-sm';
      link.style.marginTop = '0.65rem';
      link.href = docUrl;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'Download attachment';
      card.append(link);
    }

    host.append(card);
  });
}

// ---------- Tab 3: Bills & Receipts ----------
async function loadBills() {
  const summaryHost = $('billSummary');
  const tbody = $('portalBillsBody');
  if (!summaryHost || !tbody) return;
  summaryHost.textContent = '';
  tbody.textContent = '';

  const { data, error } = await supabase
    .from('billing')
    .select('id, created_at, description, total_amount, amount_paid, balance, status, payments(amount, payment_method, created_at)')
    .eq('patient_id', profile.id)
    .order('created_at', { ascending: false });

  if (error) {
    summaryHost.append(createRetryBanner({ message: 'Could not load bills and receipts.', onRetry: loadBills }));
    return;
  }

  const rows = data ?? [];
  const totalBilled = rows.reduce((s, b) => s + Number(b.total_amount ?? 0), 0);
  const totalPaid = rows.reduce((s, b) => s + Number(b.amount_paid ?? 0), 0);
  const totalBalance = rows.reduce((s, b) => s + Number(b.balance ?? 0), 0);

  [
    ['Total billed', peso(totalBilled)],
    ['Total paid', peso(totalPaid)],
    ['Remaining balance', peso(totalBalance)],
  ].forEach(([label, val]) => {
    const box = document.createElement('div');
    box.className = 'bill-kpi';
    const strong = document.createElement('strong');
    strong.textContent = val;
    const span = document.createElement('span');
    span.textContent = label;
    box.append(strong, span);
    summaryHost.append(box);
  });

  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.textContent = 'No bills or receipts on file yet.';
    tr.append(td);
    tbody.append(tr);
    return;
  }

  rows.forEach((b) => {
    const tr = document.createElement('tr');
    const tdDate = document.createElement('td');
    tdDate.textContent = fmtDate(b.created_at, 'short');
    const tdDesc = document.createElement('td');
    tdDesc.textContent = b.description || 'Dental treatment';
    const tdTotal = document.createElement('td');
    tdTotal.textContent = peso(b.total_amount);
    const tdPaid = document.createElement('td');
    tdPaid.textContent = peso(b.amount_paid);
    const tdBal = document.createElement('td');
    tdBal.textContent = peso(b.balance);
    const tdStatus = document.createElement('td');
    const statusMap = { paid: 'completed', partial: 'pending', unpaid: 'cancelled', cancelled: 'no_show' };
    const pill = document.createElement('span');
    pill.className = 'status-pill status-pill--' + (statusMap[String(b.status).toLowerCase()] || 'pending');
    pill.textContent = b.status ? b.status.charAt(0).toUpperCase() + b.status.slice(1) : '—';
    tdStatus.append(pill);

    tr.append(tdDate, tdDesc, tdTotal, tdPaid, tdBal, tdStatus);
    tbody.append(tr);
  });
}

// ---------- Tab 4: Profile & Notification Preferences ----------
function initProfileTab(activeSession, me) {
  const fullNameEl = $('profFullName');
  const phoneEl = $('profPhone');
  const ageEl = $('profAge');
  const avatarEl = $('profileAvatarPreview');
  const displayEl = $('profileDisplayName');
  const providersEl = $('providerBadges');
  const statusChk = $('prefStatusEmails');
  const reminderChk = $('prefReminderEmails');

  if (fullNameEl) fullNameEl.value = me.full_name || '';
  if (phoneEl) phoneEl.value = me.phone || '';
  if (ageEl && me.age != null) ageEl.value = String(me.age);

  const syncAvatar = () => {
    const name = fullNameEl?.value.trim() || displayName(me);
    if (avatarEl) {
      if (me.avatar_url) {
        avatarEl.textContent = '';
        const img = document.createElement('img');
        img.referrerPolicy = 'no-referrer';
        img.src = me.avatar_url;
        img.alt = name;
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'cover';
        img.style.borderRadius = 'inherit';
        avatarEl.append(img);
      } else {
        avatarEl.textContent = initialsFor(name);
      }
    }
    if (displayEl) displayEl.textContent = name;
  };
  syncAvatar();
  fullNameEl?.addEventListener('input', syncAvatar);

  if (providersEl) {
    providersEl.textContent = '';
    const providers = getAuthProviders(activeSession);
    (providers.length ? providers : ['email']).forEach((p) => {
      const b = document.createElement('span');
      b.className = 'badge';
      b.textContent = p === 'google' ? 'Google linked' : 'Email & password';
      providersEl.append(b);
    });
  }

  // Load notification preferences (DB profile columns take precedence over local fallback)
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) || '{}');
    if (statusChk) {
      statusChk.checked =
        typeof me.email_notifications === 'boolean'
          ? me.email_notifications
          : typeof saved.statusUpdates === 'boolean'
          ? saved.statusUpdates
          : true;
    }
    if (reminderChk) {
      reminderChk.checked =
        typeof me.reminder_notifications === 'boolean'
          ? me.reminder_notifications
          : typeof saved.reminders24h === 'boolean'
          ? saved.reminders24h
          : true;
    }
  } catch {
    // ignore
  }

  $('profilePrefsForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const btn = $('saveProfileBtn');
    const statusBox = $('profileStatus');
    setStatus(statusBox, '');
    setBusy(btn, true, 'Saving…');

    const fullName = fullNameEl.value.trim();
    const phone = phoneEl.value.trim() || null;
    const ageRaw = ageEl.value.trim();
    const ageVal = ageRaw === '' ? null : Number(ageRaw);
    if (ageVal != null && (!Number.isInteger(ageVal) || ageVal < 0 || ageVal > 120)) {
      setBusy(btn, false);
      setStatus(statusBox, 'Please enter a valid age between 0 and 120.');
      ageEl.focus();
      return;
    }

    const emailNotifications = Boolean(statusChk?.checked);
    const reminderNotifications = Boolean(reminderChk?.checked);

    try {
      localStorage.setItem(
        PREFS_STORAGE_KEY,
        JSON.stringify({
          statusUpdates: emailNotifications,
          reminders24h: reminderNotifications,
        })
      );
    } catch {
      // ignore
    }

    let { error } = await supabase
      .from('profiles')
      .update({
        full_name: fullName || me.username,
        phone,
        age: ageVal,
        email_notifications: emailNotifications,
        reminder_notifications: reminderNotifications,
      })
      .eq('id', me.id);

    if (error && (error.code === '42703' || /email_notifications|reminder_notifications|PGRST204/i.test(error.message || ''))) {
      ({ error } = await supabase
        .from('profiles')
        .update({ full_name: fullName || me.username, phone, age: ageVal })
        .eq('id', me.id));
    }

    setBusy(btn, false);
    if (error) {
      setStatus(statusBox, friendlyError(error));
      return;
    }
    setStatus(statusBox, 'Profile and email preferences saved.', 'success');
    showToast({ message: 'Profile updated.', tone: 'success' });
  });
}
