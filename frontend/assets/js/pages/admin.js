import { supabase } from '../core/supabase.js';
import { getSession } from '../core/auth.js';
import { fmtDate as formatDate, fmtTime, peso } from '../core/format.js';
import { ROUTES, route } from '../core/routes.js';

// Admin dashboard (admin/index.html) and patient profile (admin/patient.html).
// booking, visitors to login. Every section degrades to a short note when
// its table/RPC is not available yet, so the page never renders broken.

// ---------- PART 1: Helpers ----------
const $ = (id) => document.getElementById(id);

const fmtDate = (yyyyMmDd) => formatDate(yyyyMmDd, 'short');

// Manila day window [start, end) for "today" queries.
function manilaDayRange(date = new Date()) {
  const day = date.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const next = new Date(`${day}T12:00:00+08:00`);
  next.setDate(next.getDate() + 1);
  const nextDay = next.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  return [`${day}T00:00:00+08:00`, `${nextDay}T00:00:00+08:00`];
}

function setNote(id, text) {
  const el = $(id);
  if (el) el.textContent = text;
}

// Status wording shared by the dashboard widgets. The database stores
// snake_case values; staff read the sentence-case labels.
const STATUS_LABEL = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

function statusPill(status) {
  const key = String(status || '').toLowerCase().replace(/[\s-]/g, '_');
  const pill = document.createElement('span');
  pill.className = 'status-pill status-pill--' + key;
  pill.textContent = STATUS_LABEL[key] || status || '—';
  return pill;
}

function announce(message) {
  const live = $('adminLive');
  if (live) live.textContent = message;
}

// The date pill matches the clinic's day, not the browser's local day.
const adminDate = $('adminDate');
if (adminDate) {
  adminDate.textContent = new Date().toLocaleDateString('en-PH', {
    timeZone: 'Asia/Manila',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

// ---------- PART 2: Staff-only gate ----------
// Exported so the extras below wait until the role check has passed.
// The same guard runs on admin/index.html and admin/patient.html, so both
// pages stay staff-only even though only one of them has a dashboard.
export const adminReady = (async () => {
  const session = await getSession();
  if (!session) {
    const next = location.pathname.endsWith('patient.html')
      ? `admin/patient.html${location.search}`
      : ROUTES.admin;
    location.href = route(ROUTES.login, { next });
    return false;
  }

  const { data: me } = await supabase
    .from('profiles')
    .select('role, full_name')
    .eq('id', session.user.id)
    .maybeSingle();

  if (me?.role !== 'admin') {
    location.href = ROUTES.book;
    return false;
  }

  if ($('adminGate')) $('adminGate').hidden = true;
  if ($('dashboard')) $('dashboard').hidden = false;
  if ($('adminName')) {
    $('adminName').textContent = me.full_name ? `Hi, ${me.full_name.split(' ')[0]}` : 'Hi';
  }

  if ($('dashboard')) await initDashboard();
  return true;
})();

async function initDashboard() {
  const filter = $('fltStatus');
  if (filter) filter.addEventListener('change', loadAppointments);
  await Promise.allSettled([
    loadStats(),
    loadToday(),
    loadAppointments(),
    loadWalkins(),
    loadBills(),
    loadStock(),
  ]);
}

// ---------- PART 3: Main Overview stat cards ----------
async function loadStats() {
  const set = (id, v) => {
    $(id).textContent = v ?? '—';
  };
  try {
    const { data, error } = await supabase.rpc('admin_dashboard_stats');
    if (error) throw error;
    set('stToday', data.today);
    set('stPending', data.pending);
    set('stUpcoming', data.upcoming ?? data.confirmed_upcoming);
    set('stCompleted', data.completed_today ?? data.completed);
    set('stWalkins', data.walk_ins_today);
    set('stPatients', data.total_patients ?? data.registered_patients);
    set('stUnpaid', data.unpaid_bills);
    set('stOutstanding', peso(data.outstanding_amount));
    set('stRevenue', peso(data.revenue_today));
    set('stLowStock', data.low_stock_items);
  } catch {
    document.querySelectorAll('#stats .num').forEach((el) => {
      el.textContent = '—';
    });
    setNote('statsNote', 'We could not load the overview numbers. Check your connection and try again.');
  }
}

// ---------- PART 4: Today's schedule (Calendar view data) ----------
async function loadToday() {
  const body = $('todayBody');
  try {
    const { data, error } = await supabase.rpc('admin_today_schedule');
    if (error) throw error;
    if (!data?.length) {
      body.innerHTML = '<tr><td colspan="5" class="empty-line">No appointments today.</td></tr>';
      return;
    }
    body.textContent = '';
    data.forEach((a) => {
      const row = document.createElement('tr');
      row.append(
        cell(fmtTime(a.starts_at)),
        cell(a.patient ?? '—'),
        cell(a.dentist ?? '—'),
        cell(a.service ?? '—'),
        cell(statusPill(a.status))
      );
      body.append(row);
    });
  } catch {
    // Fallback: same list straight from the appointments table.
    try {
      const [from, to] = manilaDayRange();
      const { data, error } = await supabase
        .from('appointments')
        .select('starts_at, status, walk_in_name, patient:profiles(full_name), dentist:dentists(full_name), service:services(name)')
        .gte('starts_at', from)
        .lt('starts_at', to)
        .order('starts_at');
      if (error) throw error;
      body.textContent = '';
      if (!data.length) {
        body.innerHTML = '<tr><td colspan="5" class="empty-line">No appointments today.</td></tr>';
        return;
      }
      data.forEach((a) => {
        const row = document.createElement('tr');
        row.append(
          cell(fmtTime(a.starts_at)),
          cell(a.patient?.full_name ?? a.walk_in_name ?? 'Walk-in'),
          cell(a.dentist?.full_name ?? '—'),
          cell(a.service?.name ?? '—'),
          cell(statusPill(a.status))
        );
        body.append(row);
      });
    } catch {
      body.innerHTML = '<tr><td colspan="5" class="empty-line">Today\'s schedule could not be loaded.</td></tr>';
    }
  }
}

// ---------- PART 5: Appointments table + Confirm / Complete / Cancel / No-show ----------
async function setAppointmentStatus(id, status) {
  const { error } = await supabase.rpc('admin_set_appointment_status', {
    p_appointment_id: id,
    p_status: status,
  });
  if (error && /schema cache|does not exist/i.test(error.message)) {
    // Migration not applied yet: same update the RPC would do (admin RLS allows it).
    const patch = { status };
    if (status === 'confirmed') patch.confirmed_at = new Date().toISOString();
    const { error: directError } = await supabase
      .from('appointments').update(patch).eq('id', id);
    if (directError) throw directError;
    return;
  }
  if (error) throw error;
}

async function loadAppointments() {
  const body = $('apptBody');
  const status = $('fltStatus').value || undefined;
  const message = $('apptMsg');
  if (message) message.textContent = '';
  body.innerHTML = '<tr><td colspan="5" class="empty-line">Loading…</td></tr>';
  try {
    let q = supabase
      .from('appointments')
      .select('id, starts_at, status, type, walk_in_name, patient:profiles(full_name), dentist:dentists(full_name), service:services(name)')
      .order('starts_at', { ascending: false })
      .limit(50);
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) throw error;
    if (!data.length) {
      body.innerHTML = '<tr><td colspan="5" class="empty-line">No appointments found.</td></tr>';
      return;
    }
    body.textContent = '';
    data.forEach((a) => {
      const tr = document.createElement('tr');
      const who = a.patient?.full_name ?? (a.walk_in_name ? `${a.walk_in_name} (walk-in)` : 'Walk-in');
      const actions = document.createElement('div');
      actions.className = 'row-actions';
      [
        ['Confirm', 'confirmed', 'primary'],
        ['Complete', 'completed', 'primary'],
        ['Cancel', 'cancelled', 'danger'],
        ['No-show', 'no_show', 'muted'],
      ].forEach(([label, next, tone]) => {
        if (a.status === next) return;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'row-action row-action--' + tone;
        b.textContent = label;
        b.setAttribute('aria-label', `${label} appointment for ${who}`);
        b.addEventListener('click', async () => {
          if (
            (next === 'cancelled' || next === 'no_show') &&
            !confirm(`Mark ${who}'s appointment as ${label.toLowerCase()}?`)
          ) {
            return;
          }
          b.disabled = true;
          try {
            await setAppointmentStatus(a.id, next);
            announce(`${who}'s appointment is now ${STATUS_LABEL[next]}.`);
            await Promise.all([loadAppointments(), loadToday(), loadStats()]);
            loadExtras().then(updateSideCounts);
          } catch (e) {
            if (message) message.textContent = 'We could not update that appointment. Please try again.';
            announce('The appointment could not be updated.');
            b.disabled = false;
          }
        });
        actions.append(b);
      });
      tr.append(
        cell(`${fmtDate(a.starts_at.slice(0, 10))}, ${fmtTime(a.starts_at)}`),
        cell(who),
        cell(`${a.dentist?.full_name ?? '—'} · ${a.service?.name ?? '—'}`),
        cell(statusPill(a.status)),
        cell(actions)
      );
      body.append(tr);
    });
  } catch {
    body.innerHTML = '<tr><td colspan="5" class="empty-line">Appointments could not be loaded. Check your connection and try again.</td></tr>';
    if (message) message.textContent = 'We could not load the appointment list.';
  }
}

// ---------- PART 6: Walk-in queue (today's walk-ins by arrival time) ----------
async function loadWalkins() {
  const list = $('walkinList');
  if (!list) return;
  try {
    const [from, to] = manilaDayRange();
    const { data, error } = await supabase
      .from('appointments')
      .select('starts_at, status, priority, walk_in_name, walk_in_contact, notes, dentist:dentists(full_name), service:services(name)')
      .eq('type', 'walk-in')
      .gte('starts_at', from)
      .lt('starts_at', to)
      .order('starts_at');
    if (error) throw error;
    list.textContent = '';
    if (!data.length) {
      const li = document.createElement('li');
      li.className = 'empty-line';
      li.textContent = 'No walk-ins today.';
      list.append(li);
      return;
    }
    data.forEach((w) => {
      const li = document.createElement('li');
      li.className = 'queue-item';
      const copy = document.createElement('div');
      const head = document.createElement('p');
      head.className = 'queue-head';
      head.textContent =
        `${fmtTime(w.starts_at)} · ${w.walk_in_name ?? 'Walk-in'}` +
        `${w.walk_in_contact ? ` (${w.walk_in_contact})` : ''}`;
      const sub = document.createElement('p');
      sub.className = 'queue-sub';
      sub.textContent =
        `${w.service?.name ?? 'Visit'} with ${w.dentist?.full_name ?? '—'}`;
      copy.append(head, sub);
      li.append(copy, statusPill(w.status));
      list.append(li);
    });
  } catch {
    list.textContent = '';
    const li = document.createElement('li');
    li.className = 'empty-line';
    li.textContent = 'The walk-in queue could not be loaded.';
    list.append(li);
  }
}

// ---------- PART 7: Patients + Patient Information ----------
async function loadPatients() {
  const list = $('patientList');
  if (!list) return;
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, email, phone, created_at')
      .eq('role', 'patient')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;
    list.textContent = '';
    if (!data.length) {
      const li = document.createElement('li');
      li.textContent = 'No patients yet.';
      list.append(li);
      return;
    }
    data.forEach((p) => {
      const li = document.createElement('li');
      li.append(`${p.full_name || p.email} — ${p.email ?? ''} `);
      const view = document.createElement('button');
      view.type = 'button';
      view.className = 'btn btn-ghost btn-sm';
      view.textContent = 'View';
      view.addEventListener('click', () => showPatientDetails(p.id));
      li.append(view);
      list.append(li);
    });
  } catch {
    list.textContent = '';
    const li = document.createElement('li');
    li.textContent = 'Patients unavailable.';
    list.append(li);
  }
}

async function showPatientDetails(patientId) {
  const box = $('patientDetail');
  box.textContent = 'Loading…';
  try {
    const { data, error } = await supabase.rpc('get_patient_details', {
      p_patient_id: patientId,
    });
    if (error) throw error;
    renderPatientDetails(data);
  } catch {
    // Fallback: same pieces assembled from readable tables.
    try {
      const [{ data: profile }, { data: appts }, { data: medical }, { data: bills }] =
        await Promise.all([
          supabase.from('profiles').select('*').eq('id', patientId).single(),
          supabase.from('appointments')
            .select('starts_at, status, dentist:dentists(full_name), service:services(name)')
            .eq('patient_id', patientId).order('starts_at', { ascending: false }),
          supabase.from('medical_records').select('*').eq('patient_id', patientId)
            .order('record_date', { ascending: false }),
          supabase.from('billing').select('*, payments(*)').eq('patient_id', patientId)
            .order('created_at', { ascending: false }),
        ].map((p) => p.then(
          (r) => r,
          () => ({ data: null, error: new Error('unavailable') })
        )));
      renderPatientDetails({
        profile,
        appointments: appts ?? [],
        medical_history: medical ?? [],
        bills: bills ?? [],
      });
    } catch {
      box.textContent = 'Patient details unavailable.';
    }
  }
}

function renderPatientDetails(d) {
  const box = $('patientDetail');
  const appts = (d.appointments ?? [])
    .map((a) => `<li>${a.starts_at.slice(0, 10)} — ${a.dentist?.full_name ?? a.dentist ?? ''} · ` +
      `${a.service?.name ?? a.service ?? ''} (${a.status})</li>`)
    .join('');
  const medical = (d.medical_history ?? [])
    .map((m) => `<li>${(m.record_date ?? '').slice(0, 10)} — ${m.diagnosis} / ${m.treatment}</li>`)
    .join('');
  const bills = (d.bills ?? [])
    .map((b) => `<li>${b.description} — balance ₱${Number(b.balance ?? 0).toLocaleString()} (${b.status})</li>`)
    .join('');
  box.innerHTML =
    `<h3>${d.profile?.full_name ?? ''}</h3>` +
    `<p class="note">${d.profile?.email ?? ''} · ${d.profile?.phone ?? 'no phone'}</p>` +
    `<h4>Appointments &amp; visit history</h4><ul>${appts || '<li>None.</li>'}</ul>` +
    `<h4>Medical history</h4><ul>${medical || '<li>None.</li>'}</ul>` +
    `<h4>Bills</h4><ul>${bills || '<li>None.</li>'}</ul>`;
}

// ---------- PART 8: Outstanding bills ----------
async function loadBills() {
  const body = $('billBody');
  try {
    const { data, error } = await supabase
      .from('billing')
      .select('description, total_amount, amount_paid, balance, status, patient:profiles(full_name)')
      .in('status', ['unpaid', 'partial'])
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw error;
    const total = data.reduce((sum, b) => sum + Number(b.balance ?? 0), 0);
    $('billTotals').textContent = data.length
      ? `${data.length} outstanding ${data.length === 1 ? 'bill' : 'bills'}, total balance ${peso(total)}.`
      : 'No outstanding bills.';
    body.innerHTML = data.length
      ? data.map((b) => `<tr><td>${b.patient?.full_name ?? '—'}</td><td>${b.description}</td>` +
          `<td>${peso(b.balance)}</td><td>${b.status}</td></tr>`).join('')
      : '<tr><td colspan="4" class="empty-line">No outstanding bills.</td></tr>';
  } catch {
    $('billTotals').textContent = '';
    body.innerHTML = '<tr><td colspan="4" class="empty-line">Bills could not be loaded. Check your connection and try again.</td></tr>';
  }
}

// ---------- PART 9: Stock alerts (low / out / near expiry / expired) ----------
function itemAlert(item, todayStr) {
  if (item.expiry_date && item.expiry_date < todayStr) return 'expired';
  if (item.quantity <= 0) return 'out of stock';
  if (item.expiry_date) {
    const limit = new Date();
    limit.setDate(limit.getDate() + 30);
    if (item.expiry_date <= limit.toISOString().slice(0, 10)) return 'near expiration';
  }
  if ((item.min_stock_level ?? 0) > 0 && item.quantity <= item.min_stock_level) {
    return 'low stock';
  }
  return null;
}

const ALERT_LABEL = {
  'out of stock': 'Out of stock',
  'low stock': 'Low stock',
  'near expiration': 'Near expiration',
  expired: 'Expired',
};
const ALERT_CLASS = {
  'out of stock': 'x-out-of-stock',
  'low stock': 'x-low',
  'near expiration': 'x-near-expiration',
  expired: 'x-expired',
};

async function loadStock() {
  const list = $('stockList');
  if (!list) return;
  try {
    const { data, error } = await supabase
      .from('inventory')
      .select('item_name, quantity, min_stock_level, expiry_date')
      .order('item_name');
    if (error) throw error;
    const todayStr = new Date().toISOString().slice(0, 10);
    const flagged = (data ?? [])
      .map((i) => ({ ...i, alert: itemAlert(i, todayStr) }))
      .filter((i) => i.alert);
    list.textContent = '';
    if (!flagged.length) {
      const li = document.createElement('li');
      li.className = 'empty-line';
      li.textContent = 'All stocked — nothing needs attention.';
      list.append(li);
      return;
    }
    flagged.forEach((i) => {
      const li = document.createElement('li');
      li.className = 'alert-item';
      const copy = document.createElement('div');
      const name = document.createElement('p');
      name.className = 'alert-name';
      name.textContent = i.item_name;
      const qty = document.createElement('p');
      qty.className = 'alert-qty';
      qty.textContent = `Quantity: ${i.quantity}`;
      copy.append(name, qty);
      const chip = document.createElement('span');
      chip.className = 'x-badge ' + (ALERT_CLASS[i.alert] || 'x-low');
      chip.textContent = ALERT_LABEL[i.alert] || i.alert;
      li.append(copy, chip);
      list.append(li);
    });
  } catch {
    list.textContent = '';
    const li = document.createElement('li');
    li.className = 'empty-line';
    li.textContent = 'Stock alerts could not be loaded.';
    list.append(li);
  }
}

// =====================================================================
// Extras for the new dashboard layout and the patient profile page:
// analytics, inquiries, patient records and stock management.
// Kept in this file so the admin pages load a single script.
// =====================================================================

// ---------- PART 10: Extras: helpers ----------
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
};

// Fallback prices, used only when an appointment's service row has no price.
const PRICES = {
  'Check-up and Cleaning': 800,
  'Fillings and Restoration': 1000,
  'Braces and Alignment': 500,
  'Teeth Whitening': 3500,
  'Tooth Extraction': 1200,
  'Dental X-ray': 600,
  'Root Canal Treatment': 2500,
  'Dentures and Crowns': 4000,
};

const compact = (n) => (n >= 1000 ? '₱' + +(n / 1000).toFixed(1) + 'k' : '₱' + n);
const iso = (d) =>
  d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const day = (s) => new Date(`${s}T00:00`);
const fdate = (s) => {
  if (!s) return '—';
  const d = day(typeof s === 'string' ? s.slice(0, 10) : iso(s));
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
};
const pick = (row, keys, d = null) => {
  for (const k of keys) if (row[k] != null && row[k] !== '') return row[k];
  return d;
};
const cell = (...kids) => el('td', {}, ...kids);
const badge = (t) =>
  el('span', { className: 'x-badge x-' + t.replace(/\s/g, '-').toLowerCase(), textContent: t });
const empty = (t) => el('p', { className: 'x-empty', textContent: t });

// Tables in this project. Kept in one place so the dashboard queries are easy
// to follow; the aliases match the wording used on the page.
const T = {
  appointments: 'appointments',
  patients: 'profiles',
  inquiries: 'inquiries',
  stock: 'inventory',
};

let DB = { appts: [], patients: [], inquiries: [], stock: [] };
let unit = 'month';
let started = false;
const warnings = [];

// ---------- PART 11: Extras: loading ----------
// The dashboard shows names, not ids, so appointments are read with their
// related profile, dentist and service rows in the same request.
const APPT_SELECT =
  'id, patient_id, starts_at, status, notes, type, walk_in_name, ' +
  'patient:profiles(full_name), dentist:dentists(full_name), service:services(name, price)';

const normAppt = (r) => {
  const start = r.starts_at ? new Date(r.starts_at) : null;
  return {
    id: r.id,
    patient: r.patient_id,
    name: r.patient?.full_name || r.walk_in_name || 'Walk-in',
    date: start ? start.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) : '',
    time: start
      ? start.toLocaleTimeString('en-PH', {
          timeZone: 'Asia/Manila',
          hour: 'numeric',
          minute: '2-digit',
        })
      : '',
    dentist: r.dentist?.full_name || '',
    service: r.service?.name || 'Other',
    status: String(r.status || 'pending').toLowerCase().replace(/[\s-]/g, '_'),
    notes: r.notes || '',
    fee: Number(r.service?.price ?? NaN),
    type: r.type || 'online',
  };
};

const normPatient = (r) => ({
  id: pick(r, ['id', 'user_id']),
  name: pick(r, ['full_name', 'name', 'username'], 'Patient'),
  email: pick(r, ['email'], ''),
  age: pick(r, ['age']),
});

const normInq = (r) => ({
  id: r.id,
  name: r.name,
  email: r.email,
  message: r.message,
  date: r.created_at || new Date().toISOString(),
  status: String(r.status || 'new').toLowerCase(),
});

const normStock = (r) => ({
  id: r.id,
  name: pick(r, ['item_name', 'name', 'item'], 'Item'),
  unit: pick(r, ['unit'], 'pcs'),
  qty: Number(pick(r, ['quantity', 'qty', 'current_stock', 'current_quantity'], 0)),
  min: Number(pick(r, ['min_stock_level', 'min_quantity', 'minimum', 'min_stock'], 0)),
});

const feeOf = (a) => (Number.isFinite(a.fee) ? a.fee : PRICES[a.service] ?? 0);

async function safe(table, select = '*') {
  const { data, error } = await supabase.from(table).select(select);
  if (error) {
    warnings.push(table + ': ' + error.message);
    return [];
  }
  return data ?? [];
}

async function loadExtras() {
  warnings.length = 0;
  const [a, p, q, s] = await Promise.all([
    safe(T.appointments, APPT_SELECT),
    safe(T.patients, 'id, full_name, email, age, role'),
    safe(T.inquiries),
    safe(T.stock, 'id, item_name, unit, quantity, min_stock_level'),
  ]);

  DB = {
    appts: a.map(normAppt),
    patients: p.filter((x) => x.role === 'patient').map(normPatient),
    inquiries: q.map(normInq),
    stock: s.map(normStock),
  };
}

// ---------- PART 12: Extras: analytics ----------
function bars(host, labels, vals, fmt = String) {
  if (!host) return;
  host.textContent = '';
  const max = Math.max(...vals, 1);
  labels.forEach((l, i) => {
    const bar = el('div', { className: 'bar' });
    bar.style.height = (vals[i] / max) * 78 + '%';
    host.append(
      el(
        'div',
        { className: 'col', title: l + ': ' + fmt(vals[i]) },
        el('span', { className: 'val', textContent: fmt(vals[i]) }),
        bar,
        el('span', { className: 'lab', textContent: l })
      )
    );
  });
}

function hbars(host, rows) {
  // [label, text, ratio, state?] where state is "low" or "out".
  if (!host) return;
  host.textContent = '';
  if (!rows.length) return host.append(empty('No data yet.'));
  rows.forEach(([name, text, ratio, state]) => {
    const fill = el('i');
    fill.style.width = state === 'out' ? '0%' : Math.max(ratio * 100, 2) + '%';
    const metric = el('div', { className: 'metric' });
    if (state) metric.append(el('span', { className: 'hdot hdot--' + state }));
    metric.append(el('div', { className: 'track' }, fill));
    host.append(
      el(
        'div',
        { className: 'hrow' + (state ? ' hrow--' + state : '') },
        el('span', { textContent: name }),
        metric,
        el('b', { textContent: text })
      )
    );
  });
}

function buckets(u) {
  const n = { day: 14, week: 12, month: 12, year: 5 }[u];
  const t = new Date();
  const out = [];
  t.setHours(0, 0, 0, 0);
  for (let i = n - 1; i >= 0; i--) {
    let s, e, l;
    const short = (d) => d.toLocaleDateString('en', { month: 'short', day: 'numeric' });
    if (u === 'day') {
      s = new Date(t);
      s.setDate(t.getDate() - i);
      e = new Date(s);
      e.setDate(s.getDate() + 1);
      l = short(s);
    } else if (u === 'week') {
      s = new Date(t);
      s.setDate(t.getDate() - i * 7 - 6);
      e = new Date(s);
      e.setDate(s.getDate() + 7);
      l = short(s);
    } else if (u === 'month') {
      s = new Date(t.getFullYear(), t.getMonth() - i, 1);
      e = new Date(t.getFullYear(), t.getMonth() - i + 1, 1);
      l = s.toLocaleDateString('en', { month: 'short' });
    } else {
      s = new Date(t.getFullYear() - i, 0, 1);
      e = new Date(t.getFullYear() - i + 1, 0, 1);
      l = String(s.getFullYear());
    }
    out.push({ s, e, l });
  }
  return out;
}

function renderAnalytics() {
  if (!$('xNote')) return;
  const bs = buckets(unit);
  const from = bs[0].s;
  const to = bs[bs.length - 1].e;
  const live = DB.appts.filter((a) => a.status !== 'cancelled' && a.date);
  const within = (a, b) => day(a.date) >= b.s && day(a.date) < b.e;
  const inRange = live.filter((a) => within(a, { s: from, e: to }));
  const per = bs.map((b) => live.filter((a) => within(a, b)));

  const pts = per.map((l) => new Set(l.map((a) => a.patient || a.name)).size);
  const sales = per.map((l) =>
    l.filter((a) => a.status === 'completed').reduce((s, a) => s + feeOf(a), 0)
  );
  const low = DB.stock.filter((i) => i.qty <= i.min).length;

  if (warnings.length) console.warn('Dashboard data:', warnings.join('; '));
  $('xNote').textContent =
    'Showing ' +
    fdate(from) +
    ' to ' +
    fdate(new Date(to.getTime() - 1)) +
    '.' +
    (warnings.length ? ' Some data could not be loaded, so these numbers may be incomplete.' : '');

  const kpi = (l, v) =>
    el(
      'div',
      { className: 'stat' },
      el('div', { className: 'num', textContent: v }),
      el('div', { className: 'lbl', textContent: l })
    );
  $('xKpis').textContent = '';
  $('xKpis').append(
    kpi('Patients', new Set(inRange.map((a) => a.patient || a.name)).size),
    kpi('Appointments', inRange.length),
    kpi('Sales', peso(sales.reduce((x, y) => x + y, 0))),
    kpi('Low or out of stock', low)
  );

  bars($('chPatients'), bs.map((b) => b.l), pts);
  $('chPatients')?.setAttribute(
    'aria-label',
    'Patients: ' + bs.map((b, i) => `${b.l} ${pts[i]}`).join(', ')
  );
  bars($('chSales'), bs.map((b) => b.l), sales, compact);
  $('chSales')?.setAttribute(
    'aria-label',
    'Sales: ' + bs.map((b, i) => `${b.l} ${peso(sales[i])}`).join(', ')
  );

  const count = {};
  inRange.forEach((a) => (count[a.service] = (count[a.service] || 0) + 1));
  const top = Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 8);
  hbars(
    $('chTreat'),
    top.length ? top.map(([n, v]) => [n, v, v / top[0][1]]) : []
  );
  hbars(
    $('chStock'),
    DB.stock
      .slice()
      .sort((a, b) => a.qty / (a.min || 1) - b.qty / (b.min || 1))
      .slice(0, 8)
      .map((i) => {
        const state = i.qty === 0 ? 'out' : i.qty <= i.min ? 'low' : '';
        return [
          i.name,
          i.qty + ' ' + i.unit,
          Math.min(1, i.qty / ((i.min || 1) * 2)),
          state,
        ];
      })
  );
}

// ---------- PART 13: Extras: inquiries ----------
function renderInq() {
  const host = $('inqList');
  if (!host) return;
  host.textContent = '';
  if (!DB.inquiries.length) {
    return host.append(
      empty('No inquiries yet. Messages sent from the Contact page appear here.')
    );
  }
  DB.inquiries
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date))
    .forEach((q) => {
      const next = q.status === 'new' ? 'replied' : 'new';
      const flip = el('button', {
        type: 'button',
        className: 'btn btn-ghost',
        textContent: q.status === 'new' ? 'Mark as replied' : 'Mark as new',
        onclick: async () => {
          const { error } = await supabase
            .from(T.inquiries)
            .update({ status: next })
            .eq('id', q.id);
          if (error) return alert(error.message);
          q.status = next;
          renderInq();
        },
      });
      host.append(
        el(
          'article',
          { className: 'x-card' },
          el(
            'p',
            { className: 'x-meta' },
            el('strong', { textContent: q.name }),
            ' ',
            el('a', { href: 'mailto:' + q.email, textContent: q.email }),
            ' ',
            el('small', { textContent: fdate(q.date) }),
            ' ',
            badge(q.status)
          ),
          el('p', { textContent: q.message }),
          el('a', {
            className: 'btn btn-solid',
            href:
              'mailto:' +
              q.email +
              '?subject=' +
              encodeURIComponent('Re: your inquiry to DentaCare Clinic'),
            textContent: 'Reply by email',
          }),
          ' ',
          flip
        )
      );
    });
}

// ---------- PART 14: Extras: patient records ----------
const byDate = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);
const mineOf = (p) =>
  DB.appts.filter(
    (a) => (a.patient && a.patient === p.id) || (!a.patient && a.name === p.name)
  );

function renderPatients() {
  const body = $('xPatBody');
  if (!body) return;
  const q = ($('xPatSearch')?.value || '').trim().toLowerCase();
  body.textContent = '';
  const list = DB.patients.filter((p) => p.name.toLowerCase().includes(q));
  if (!list.length) {
    return body.append(el('tr', {}, el('td', { colSpan: 5 }, empty('No patients found.'))));
  }
  list.forEach((p) => {
    const mine = mineOf(p)
      .filter((a) => a.status !== 'cancelled')
      .sort(byDate);
    body.append(
      el(
        'tr',
        {},
        cell(p.name),
        cell(p.age ?? '—'),
        cell(mine[0] ? fdate(mine[0].date) : '—'),
        cell(mine.length),
        cell(
          el('a', {
            className: 'row-action row-action--primary',
            href: 'admin/patient.html?id=' + encodeURIComponent(p.id),
            textContent: 'View profile',
          })
        )
      )
    );
  });
}

function showProfile(p) {
  const box = $('xProfile');
  if (!box) return;
  const mine = mineOf(p).sort(byDate);
  const real = mine.filter((a) => a.status !== 'cancelled');
  const billed = mine
    .filter((a) => a.status === 'completed')
    .reduce((s, a) => s + feeOf(a), 0);

  const age = el('input', {
    type: 'number',
    min: 0,
    max: 120,
    value: p.age ?? '',
    ariaLabel: 'Age',
  });
  const save = el('button', {
    type: 'button',
    className: 'btn btn-ghost',
    textContent: 'Save age',
    onclick: async () => {
      const v = Number(age.value) || null;
      const { error } = await supabase.from(T.patients).update({ age: v }).eq('id', p.id);
      if (error) return alert(error.message);
      p.age = v;
      if ($('xPatBody')) renderPatients();
      showProfile(p);
    },
  });

  const item = (k, ...v) =>
    el('div', {}, el('dt', { textContent: k }), el('dd', {}, ...v));
  const rows = mine
    .slice()
    .reverse()
    .map((a) =>
      el(
        'tr',
        {},
        cell(fdate(a.date) + (a.time ? ', ' + a.time : '')),
        cell(a.service),
        cell(a.dentist || '—'),
        cell(badge(a.status.replace('_', '-'))),
        cell(a.status === 'completed' ? peso(feeOf(a)) : '—'),
        cell(a.notes || '—')
      )
    );

  box.textContent = '';
  box.append(
    el('h3', { textContent: p.name }),
    el(
      'dl',
      { className: 'x-dl' },
      item('Email', p.email || '—'),
      item('Age', age, save),
      item('First appointment', real[0] ? fdate(real[0].date) : '—'),
      item('Total billed', peso(billed))
    ),
    el('h3', { textContent: 'Appointments and treatment records' }),
    el(
      'div',
      { className: 'table-wrap' },
      el(
        'table',
        { className: 'grid' },
        el(
          'thead',
          {},
          el(
            'tr',
            {},
            ...['Date and time', 'Treatment', 'Dentist', 'Status', 'Fee', 'Notes'].map((h) =>
              el('th', { textContent: h })
            )
          )
        ),
        el(
          'tbody',
          {},
          ...(rows.length
            ? rows
            : [el('tr', {}, el('td', { colSpan: 6 }, empty('No appointments yet.')))])
        )
      )
    )
  );
}

// ---------- PART 15: Extras: stock management ----------
async function adjust(i, d) {
  const qty = Math.max(0, i.qty + d);
  const { error } = await supabase.from(T.stock).update({ quantity: qty }).eq('id', i.id);
  if (error) return alert(error.message);
  i.qty = qty;
  renderStock();
  renderAnalytics();
  updateSideCounts();
}

function renderStock() {
  const body = $('stockBody');
  if (!body) return;
  body.textContent = '';
  if (!DB.stock.length) {
    return body.append(el('tr', {}, el('td', { colSpan: 6 }, empty('No items yet. Add one above.'))));
  }
  DB.stock.forEach((i) => {
    const status = i.qty === 0 ? 'Out of stock' : i.qty <= i.min ? 'Low' : 'In stock';
    const qty = el(
      'div',
      { className: 'qty' },
      el('button', {
        type: 'button',
        textContent: '−',
        ariaLabel: 'Reduce ' + i.name,
        onclick: () => adjust(i, -1),
      }),
      el('strong', { textContent: i.qty }),
      el('button', {
        type: 'button',
        textContent: '+',
        ariaLabel: 'Add ' + i.name,
        onclick: () => adjust(i, 1),
      })
    );
    body.append(
      el(
        'tr',
        {},
        cell(i.name),
        cell(i.unit),
        cell(qty),
        cell(i.min),
        cell(badge(status)),
        cell(
          el('button', {
            type: 'button',
            className: 'btn btn-ghost',
            textContent: 'Remove',
            onclick: async () => {
              if (!confirm('Remove ' + i.name + ' from stock?')) return;
              const { error } = await supabase.from(T.stock).delete().eq('id', i.id);
              if (error) return alert(error.message);
              DB.stock = DB.stock.filter((x) => x !== i);
              renderStock();
              renderAnalytics();
              updateSideCounts();
            },
          })
        )
      )
    );
  });
}

$('stockForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('stName').value.trim();
  if (!name) return $('stName').focus();
  const row = {
    item_name: name,
    unit: $('stUnit').value.trim() || 'pcs',
    quantity: Math.max(0, Number($('stQty').value) || 0),
    min_stock_level: Math.max(0, Number($('stMin').value) || 0),
  };
  const { error } = await supabase.from(T.stock).insert(row);
  if (error) return alert(error.message);
  await loadExtras();
  e.target.reset();
  $('stQty').value = 0;
  $('stMin').value = 5;
  renderAll();
});

// ---------- PART 16: Extras: start after the staff gate passes ----------
function setSideBadge(id, count) {
  const node = $(id);
  if (!node) return;
  node.textContent = count > 0 ? String(count) : '';
  node.hidden = count <= 0;
}

function updateSideCounts() {
  setSideBadge('navApptCount', DB.appts.filter((a) => a.status === 'pending').length);
  setSideBadge('navStockCount', DB.stock.filter((i) => i.qty <= i.min).length);
  setSideBadge('navInqCount', DB.inquiries.filter((q) => q.status === 'new').length);
}

function renderAll() {
  renderAnalytics();
  renderInq();
  renderPatients();
  renderStock();
  updateSideCounts();
}

async function initExtras() {
  if (started) return;
  started = true;
  await loadExtras();
  renderAll();
}

document.querySelectorAll('#unitSeg button').forEach((b) =>
  b.addEventListener('click', () => {
    unit = b.dataset.unit;
    document
      .querySelectorAll('#unitSeg button')
      .forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    renderAnalytics();
  })
);
$('xPatSearch')?.addEventListener('input', renderPatients);

// ---------- PART 17: Sidebar views ----------
const VIEWS = ['overview', 'analytics', 'appointments', 'patients', 'bills', 'stock', 'inquiries'];

function showView(name) {
  if (!VIEWS.includes(name)) name = 'overview';
  document.querySelectorAll('.side-link').forEach((button) => {
    if (button.dataset.view === name) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  document.querySelectorAll('.admin-view').forEach((view) => {
    view.hidden = view.id !== 'view-' + name;
  });
  if (location.hash !== '#' + name) {
    history.replaceState(null, '', '#' + name);
  }
}

if (document.querySelector('.admin-shell')) {
  document.querySelectorAll('.side-link').forEach((button) =>
    button.addEventListener('click', () => {
      showView(button.dataset.view);
      const heading = document.querySelector('#view-' + button.dataset.view + ' h2');
      if (heading) {
        heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
      }
    })
  );
  window.addEventListener('hashchange', () => showView(location.hash.slice(1)));
  showView(location.hash.slice(1));
}

// Profile page (admin/patient.html reuses this same file).
async function openProfile() {
  await loadExtras();
  const id = new URLSearchParams(location.search).get('id');
  const p = DB.patients.find((x) => String(x.id) === id);
  const box = $('xProfile');
  if (!box) return;
  if (!p) {
    box.textContent = '';
    box.append(empty('Patient not found, or you do not have access.'));
    return;
  }
  showProfile(p);
}

const dash = $('dashboard');
adminReady.then((ok) => {
  if (!ok) return;
  if ($('profilePage')) {
    openProfile();
    return;
  }
  if (dash) {
    if (!dash.hidden) initExtras();
    new MutationObserver(() => {
      if (!dash.hidden) initExtras();
    }).observe(dash, { attributes: true, attributeFilter: ['hidden'] });
  }
});
