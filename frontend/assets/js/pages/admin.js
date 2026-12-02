// Admin Dashboard (admin/index.html) & Patient Profile (admin/patient.html).
// Architecture:
//  - Single-fetch shared `adminStore` consumed by Overview, Appointments, Patients,
//    Bills (admin-billing.js), Stock (admin-stock.js), Records (admin-records.js),
//    Analytics, and Robi staff mode (robi.js, the shared assistant).
//  - Uses accessible dialogs/toasts and strict DOM construction (textContent/createElement only).
import { supabase } from '../core/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../core/config.js';
import { getSession, signOut } from '../core/auth.js';
import { fmtDate as formatDate, fmtTime, todayInManila, peso, dentistName } from '../core/format.js';
import { ROUTES, route } from '../core/routes.js';
import { subscribeAdminWorkspace } from '../core/realtime.js';
import { showToast, createRetryBanner } from '../components/toast.js';
import { createDrawer } from '../components/drawer.js';
import { attachStaffWorkspace } from '../components/robi.js';
import { initGooeyPill, countTo, playEntrance, replayCharts } from '../components/admin-motion.js';
import { renderBillsView, openCreateBillDrawer, openRecordPaymentDrawer } from './admin-billing.js';
import { renderStockView, openStockItemDrawer, itemAlertState } from './admin-stock.js';
import { renderPatientProfilePage } from './admin-records.js';
import {
  renderAnalyticsView,
  renderRevenueView,
  renderInteractiveDonutChart,
  buildAnalyticsCsv,
  buildRevenueCsv,
} from './admin-analytics.js';
import {
  weekTrends,
  dailyCollected,
  billedOn,
  chairTime,
  treatmentMix,
  initials,
  renderTrendCards,
  renderSnapChart,
  renderChairs,
} from './admin-desk.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids);
  return node;
};
const cell = (...kids) => el('td', {}, ...kids);
const fmtDate = (v) => (v ? formatDate(v, 'short') : '—');

const STATUS_LABEL = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

const INQUIRY_LABEL = { new: 'New', read: 'Read', replied: 'Replied' };

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Three-dot "more actions" glyph, drawn so it matches the rest of the icon set. */
function moreIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'more-icon');
  for (const cx of [6, 12, 18]) {
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('cx', String(cx));
    dot.setAttribute('cy', '12');
    dot.setAttribute('r', '1.6');
    svg.append(dot);
  }
  return svg;
}

function statusPill(status) {
  const key = String(status || '').toLowerCase().replace(/[\s-]/g, '_');
  return el('span', {
    className: 'status-pill status-pill--' + key,
    textContent: STATUS_LABEL[key] || status || '—',
  });
}

function announce(message) {
  const live = $('adminLive');
  if (live) live.textContent = message;
}

// ---------- Single-Fetch Shared State Store ----------
export const adminStore = {
  stats: null,
  today: [],
  appts: [],
  patients: [],
  bills: [],
  payments: [],
  stock: [],
  inventoryLogs: [],
  inquiries: [],
  dentists: [],
  services: [],
  reports: null,
  loadedAt: null,
};

export function getAdminStore() {
  return adminStore;
}

// View state: sorting, pagination, bulk selection, analytics & revenue filters
let apptSort = { key: 'starts_at', dir: 'desc' };
let apptLimit = 25;
let patLimit = 25;
let analyticsUnit = 'month';
let analyticsChartMode = 'area';
let revUnit = 'month';
let revChartMode = 'area';
const selectedPendingIds = new Set();
let robiApi = null;
let walkinDrawer = null;
let apptDetailDrawer = null;
let adminFirstName = '';

// Set clinic Manila date pill
const adminDate = $('adminDate');
if (adminDate) {
  const now = new Date();
  adminDate.textContent = now.toLocaleDateString('en-PH', {
    timeZone: 'Asia/Manila',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  adminDate.title = now.toLocaleDateString('en-PH', {
    timeZone: 'Asia/Manila',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

// ---------- Reusable Accessible Confirm Dialog ----------
function openConfirmDialog({ title, message, confirmLabel = 'Confirm', showReason = false, onConfirm }) {
  const dialog = $('confirmDialog');
  if (!dialog) {
    onConfirm?.('');
    return;
  }
  $('confirmDialogTitle').textContent = title || 'Confirm action';
  $('confirmDialogMsg').textContent = message || '';
  const reasonWrap = $('confirmReasonWrap');
  const reasonInput = $('confirmReasonInput');
  reasonWrap.hidden = !showReason;
  reasonInput.value = '';
  const okBtn = $('confirmDialogOk');
  const cancelBtn = $('confirmDialogCancel');
  okBtn.textContent = confirmLabel;

  const cleanup = () => {
    okBtn.onclick = null;
    cancelBtn.onclick = null;
  };
  cancelBtn.onclick = () => {
    cleanup();
    dialog.close();
  };
  okBtn.onclick = async () => {
    const reason = reasonInput.value.trim();
    cleanup();
    dialog.close();
    await onConfirm?.(reason);
  };
  dialog.showModal();
}

// ---------- Single-Fetch Data Loader ----------
// A query that fails keeps what was already on screen (a dropped connection must
// never blank the desk) and the banner says so. Resolves true when every main
// table (appointments, patients, bills, stock, inquiries) loaded.
const manilaClock = (date) =>
  date.toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });

async function fetchAdminStore() {
  const errHost = $('adminErrorBanner');
  if (errHost) errHost.textContent = '';
  const previousLoad = adminStore.loadedAt;

  const [
    statsRes,
    todayRes,
    apptsRes,
    patientsRes,
    billsRes,
    paymentsRes,
    stockRes,
    inqRes,
    dentistsRes,
    servicesRes,
    reportsRes,
    outboxRes,
    invLogsRes,
  ] = await Promise.all([
    supabase.rpc('admin_dashboard_stats').then((r) => r, (e) => ({ error: e })),
    supabase.rpc('admin_today_schedule').then((r) => r, (e) => ({ error: e })),
    supabase
      .from('appointments')
      .select(
        'id, patient_id, dentist_id, service_id, starts_at, created_at, status, type, priority, walk_in_name, walk_in_contact, walk_in_age, notes, confirmed_at, patient:profiles(full_name, age), dentist:dentists!appointments_dentist_id_fkey(full_name), service:services(name, price, duration_minutes)'
      )
      .order('starts_at', { ascending: false })
      .then((res) => {
        if (res.error && /walk_in_age|42703/i.test(res.error.message || res.error.code || '')) {
          return supabase
            .from('appointments')
            .select(
              'id, patient_id, dentist_id, service_id, starts_at, created_at, status, type, priority, walk_in_name, walk_in_contact, notes, confirmed_at, patient:profiles(full_name, age), dentist:dentists!appointments_dentist_id_fkey(full_name), service:services(name, price, duration_minutes)'
            )
            .order('starts_at', { ascending: false });
        }
        return res;
      }),
    supabase
      .from('profiles')
      .select('id, full_name, username, email, phone, age, role, created_at')
      .eq('role', 'patient')
      .order('created_at', { ascending: false }),
    supabase
      .from('billing')
      .select('id, patient_id, description, total_amount, amount_paid, balance, status, created_at, patient:profiles(full_name)')
      .order('created_at', { ascending: false }),
    supabase
      .from('payments')
      .select('id, billing_id, amount, payment_method, reference_number, created_at')
      .order('created_at', { ascending: false })
      .limit(500)
      .then((r) => r, (e) => ({ error: e })),
    supabase
      .from('inventory')
      .select('id, item_name, category, supplier, unit, quantity, min_stock_level, expiry_date')
      .order('item_name'),
    supabase.from('inquiries').select('*').order('created_at', { ascending: false }),
    supabase.from('dentists').select('id, full_name, specialization').eq('is_active', true).order('full_name'),
    supabase.from('services').select('id, name, duration_minutes, price').eq('is_active', true).order('name'),
    supabase.rpc('admin_reports', { p_days: 365 }).then((r) => r, (e) => ({ error: e })),
    supabase
      .from('email_outbox')
      .select('id, appointment_id, template_key, status, last_error, sent_at, scheduled_for, attempts, created_at')
      .order('created_at', { ascending: false })
      .limit(300)
      .then((r) => r, (e) => ({ error: e })),
    supabase
      .from('inventory_logs')
      .select('id, item_id, action, change_amount, old_quantity, new_quantity, created_at')
      .order('created_at', { ascending: false })
      .limit(500)
      .then((r) => r, (e) => ({ error: e })),
  ]);

  // Raw response for the Appointments tab, so a failing query can't hide as an empty table.
  console.log('[admin] appointments query', { data: apptsRes.data, error: apptsRes.error });

  const mainTables = [
    ['appointments', apptsRes],
    ['patients', patientsRes],
    ['bills', billsRes],
    ['stock', stockRes],
    ['inquiries', inqRes],
  ];
  const failures = mainTables.filter(([, res]) => res.error);
  failures.forEach(([name, res]) => console.error(`[admin] ${name} query failed:`, res.error));
  const failed = failures.map(([name]) => name);
  if (failed.length && errHost) {
    const kept = previousLoad ? ` Showing what was loaded at ${manilaClock(previousLoad)}.` : '';
    const what =
      apptsRes.error && patientsRes.error && billsRes.error
        ? 'clinic data'
        : failed.length > 1
          ? `${failed.slice(0, -1).join(', ')} and ${failed[failed.length - 1]}`
          : failed[0];
    errHost.append(
      createRetryBanner({
        message: `Could not refresh ${what}.${kept} Check your connection and try again.`,
        onRetry: refreshAll,
      })
    );
  }

  if (!statsRes.error) adminStore.stats = statsRes.data;
  if (!dentistsRes.error) adminStore.dentists = dentistsRes.data || [];
  if (!servicesRes.error) adminStore.services = servicesRes.data || [];
  if (!reportsRes.error) adminStore.reports = reportsRes.data;
  if (!paymentsRes.error && Array.isArray(paymentsRes.data)) adminStore.payments = paymentsRes.data;
  if (!invLogsRes.error && Array.isArray(invLogsRes.data)) adminStore.inventoryLogs = invLogsRes.data;

  // Email status per appointment; if the outbox query fails, each visit keeps its last known one.
  const outboxByAppt = new Map();
  if (!outboxRes.error && Array.isArray(outboxRes.data)) {
    for (const row of outboxRes.data) {
      if (row.appointment_id && !outboxByAppt.has(row.appointment_id)) {
        outboxByAppt.set(row.appointment_id, row);
      }
    }
  } else {
    adminStore.appts.forEach((a) => a.email_outbox && outboxByAppt.set(a.id, a.email_outbox));
  }

  if (!apptsRes.error) adminStore.appts = (apptsRes.data || []).map((r) => {
    const start = r.starts_at ? new Date(r.starts_at) : null;
    return {
      id: r.id,
      patient: r.patient_id,
      dentist_id: r.dentist_id,
      service_id: r.service_id,
      name: r.patient?.full_name || r.walk_in_name || 'Walk-in',
      walk_in_contact: r.walk_in_contact || '',
      age: r.patient?.age ?? r.walk_in_age ?? null,
      starts_at: r.starts_at,
      created_at: r.created_at,
      confirmed_at: r.confirmed_at,
      email_outbox: outboxByAppt.get(r.id) ?? null,
      date: start ? start.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) : '',
      time: start ? fmtTime(r.starts_at) : '',
      dentist: dentistName(r.dentist?.full_name) || '—',
      service: r.service?.name || 'Dental Visit',
      duration: r.service?.duration_minutes ?? 30,
      status: String(r.status || 'pending').toLowerCase().replace(/[\s-]/g, '_'),
      type: r.type || 'online',
      priority: r.priority || 'normal',
      notes: r.notes || '',
    };
  });

  const todayIso = todayInManila();
  if (!todayRes.error && Array.isArray(todayRes.data)) {
    adminStore.today = todayRes.data;
  } else {
    adminStore.today = adminStore.appts
      .filter((a) => a.date === todayIso)
      .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)))
      .map((a) => ({
        starts_at: a.starts_at,
        patient: a.name,
        dentist: a.dentist,
        service: a.service,
        status: a.status,
      }));
  }

  if (!patientsRes.error) adminStore.patients = (patientsRes.data || []).map((r) => ({
    id: r.id,
    name: r.full_name || r.username || r.email || 'Patient',
    email: r.email || '',
    phone: r.phone || '',
    age: r.age ?? null,
    created_at: r.created_at,
  }));

  if (!billsRes.error) adminStore.bills = (billsRes.data || []).map((b) => ({
    ...b,
    status: String(b.status || 'unpaid').toLowerCase(),
    patientName: b.patient?.full_name || 'Patient',
  }));

  if (!stockRes.error) adminStore.stock = (stockRes.data || []).map((s) => ({
    id: s.id,
    name: s.item_name || 'Item',
    category: s.category || '',
    supplier: s.supplier || '',
    unit: s.unit || 'pcs',
    qty: Number(s.quantity ?? 0),
    min: Number(s.min_stock_level ?? 0),
    expiry_date: s.expiry_date || '',
  }));

  if (!inqRes.error) adminStore.inquiries = (inqRes.data || []).map((q) => ({
    id: q.id,
    name: q.name,
    email: q.email,
    phone: q.phone || '',
    subject: q.subject || '',
    message: q.message,
    date: q.created_at || new Date().toISOString(),
    status: String(q.status || 'new').toLowerCase(),
  }));

  // "Updated" keeps the time of the last load that brought anything back.
  if (failed.length < mainTables.length) adminStore.loadedAt = new Date();
  return failed.length === 0;
}

// ---------- Today: "needs you" counts, the day's board, numbers & stock alerts ----------
// The board is one time-ordered list of today's visits and walk-ins. Rows that need
// staff (a booking to confirm, a walk-in waiting, a visit due to complete) carry their
// single action. A row that changed since the board was last marked seen stays lit
// with a "New" or "Changed" tag until someone marks it seen.
let boardShowDone = false;
const SEEN_KEY = () => `dentacare:board-seen:${todayInManila()}`;

function readSeen() {
  try {
    const raw = localStorage.getItem(SEEN_KEY());
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeSeen(map) {
  try {
    localStorage.setItem(SEEN_KEY(), JSON.stringify(map));
  } catch {
    /* storage unavailable: highlights simply reset on reload */
  }
}

function todaysBoardRows() {
  const todayIso = todayInManila();
  const rows = adminStore.appts
    .filter((a) => a.date === todayIso)
    .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
  if (rows.length) return rows;
  // Read-only fallback when only the schedule RPC answered
  return adminStore.today.map((t, i) => ({
    id: t.id || `today-${i}`,
    readOnly: true,
    starts_at: t.starts_at,
    time: fmtTime(t.starts_at),
    name: t.patient || '—',
    dentist: t.dentist || '—',
    service: t.service || '—',
    status: String(t.status || 'pending').toLowerCase().replace(/[\s-]/g, '_'),
    type: 'online',
    priority: 'normal',
  }));
}

function boardAction(a, nowMs) {
  if (a.readOnly) return null;
  if (a.status === 'pending') return { label: 'Confirm', next: 'confirmed' };
  if (a.status === 'confirmed') {
    const startMs = new Date(a.starts_at).getTime();
    if (startMs <= nowMs) return { label: 'Complete', next: 'completed' };
  }
  return null;
}

function setNum(id, val) {
  countTo($(id), val ?? '—');
}

function greetingFor(date = new Date()) {
  const hour = Number(date.toLocaleString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', hour12: false }));
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/** Day so far: one mark per plannable visit today, filled for each one done. */
function renderDayMarks(done, total) {
  const host = $('dayMarks');
  if (!host) return;
  host.textContent = '';
  host.hidden = !total;
  // Past a couple of dozen marks the row stops being countable; a plain bar says it better.
  if (total > 24) {
    host.classList.add('day-track--bar');
    const fill = el('i', { className: 'is-done' });
    fill.style.width = ((done / total) * 100).toFixed(1) + '%';
    host.append(fill);
    return;
  }
  host.classList.remove('day-track--bar');
  for (let i = 0; i < total; i += 1) host.append(el('i', { className: i < done ? 'is-done' : '' }));
}

function renderTodayPulse(rows, s) {
  const done = rows.filter((a) => a.status === 'completed').length;
  const open = rows.filter((a) => a.status === 'pending' || a.status === 'confirmed').length;
  const plannable = done + open;

  setNum('heroRevenue', s ? peso(s.revenue_today) : '—');
  setNum('snapBilled', peso(billedOn(adminStore, todayInManila())));
  const heroDone = $('heroDone');
  if (heroDone) heroDone.textContent = `${done} of ${plannable}`;
  renderDayMarks(done, plannable);
  const sub = $('dayProgressSub');
  if (sub) sub.textContent = open ? `${open} still on the board` : plannable ? 'Board is clear' : 'No visits booked yet';

  const greeting = $('overviewGreeting');
  if (greeting) greeting.textContent = greetingFor() + (adminFirstName ? `, ${adminFirstName}` : '');
}

/** The desk's figures: the week's trends, the 7-day takings, chair time and the treatment mix. */
let deskDrawnFor = null;
function renderDesk() {
  const todayIso = todayInManila();
  // Chair time moves with the clock; the rest only changes when the data does.
  renderChairs($('chairSplit'), $('dentistList'), chairTime(adminStore, todayIso), $('chairsHours'));
  if (deskDrawnFor === adminStore.loadedAt) return;
  deskDrawnFor = adminStore.loadedAt;
  renderTrendCards($('trendCards'), weekTrends(adminStore, todayIso));
  renderSnapChart($('snapChart'), dailyCollected(adminStore, todayIso));
  const MIX_COLORS = [
    'var(--mix-1, #0E7C82)',
    'var(--mix-2, #2B6CB0)',
    'var(--mix-3, #C87A14)',
    'var(--mix-4, #6E59A5)',
    'var(--mix-5, #768E98)',
  ];
  const mix = treatmentMix(adminStore, todayIso).map((seg, i) => ({ ...seg, color: MIX_COLORS[i] }));
  renderInteractiveDonutChart($('treatMix'), mix, {
    centerTitle: String(mix.reduce((sum, seg) => sum + seg.value, 0)),
    centerSub: 'Visits',
    valueFormatter: (v) => `${v} ${v === 1 ? 'visit' : 'visits'}`,
    emptyMessage: 'No visits in the last 30 days.',
  });
}

function renderOverview() {
  const s = adminStore.stats;
  const todayIso = todayInManila();
  const nowMs = Date.now();
  const rows = todaysBoardRows();

  // Today's visits card: the board's count and the facts beside it
  if (s) {
    setNum('stToday', s.today);
    setNum('stUpcoming', s.upcoming ?? s.confirmed_upcoming);
    setNum('stWalkins', s.walk_ins_today);
    setNum('stPatients', s.total_patients ?? s.registered_patients);
  } else {
    setNum('stToday', rows.length);
    setNum('stWalkins', rows.filter((a) => a.type === 'walk-in').length);
    setNum('stPatients', adminStore.patients.length);
  }

  // Needs you
  const pendingCount = adminStore.appts.filter((a) => a.status === 'pending' && a.date >= todayIso).length;
  const waitingWalkins = rows.filter((a) => a.type === 'walk-in' && (a.status === 'pending' || a.status === 'confirmed'));
  const unpaid = adminStore.bills.filter((b) => b.status === 'unpaid' || b.status === 'partial');
  const outstanding = unpaid.reduce((sum, b) => sum + Number(b.balance || 0), 0);
  const flagged = adminStore.stock
    .map((i) => ({ ...i, alert: itemAlertState(i, todayIso) }))
    .filter((i) => i.alert);

  setNum('stPending', s?.pending ?? pendingCount);
  setNum('needWalkinsNum', waitingWalkins.length);
  setNum('stUnpaid', s?.outstanding_bills ?? s?.unpaid_bills ?? unpaid.length);
  setNum('stOutstanding', peso(s?.outstanding_amount ?? outstanding));
  setNum('stLowStock', flagged.length);
  const flag = (id, on) => $(id)?.classList.toggle('glance-item--on', Boolean(on));
  flag('needConfirm', Number(s?.pending ?? pendingCount) > 0);
  flag('needWalkins', waitingWalkins.length > 0);
  // Unpaid bills are a standing ledger, not today's queue: the figure stays neutral.
  flag('needBills', false);
  flag('needStock', flagged.length > 0);
  renderTodayPulse(rows, s);

  // The board: one list in time order, each visit a row with its single action
  const todayBody = $('todayBody');
  if (todayBody) {
    todayBody.textContent = '';
    let seen = readSeen();
    const firstLook = !seen;
    if (firstLook) {
      seen = Object.fromEntries(rows.map((a) => [a.id, a.status]));
      writeSeen(seen);
    }

    if (!rows.length) {
      todayBody.append(el('li', { className: 'empty-line', textContent: 'No appointments or walk-ins today yet. New bookings appear here as they come in.' }));
    }

    let changedCount = 0;
    let nextUpMarked = false;
    const doneCount = rows.filter((a) => ['completed', 'cancelled', 'no_show'].includes(a.status)).length;
    const hasOpenRows = doneCount < rows.length;
    if (doneCount && hasOpenRows) {
      const toggle = el('button', {
        type: 'button',
        className: 'link-btn',
        textContent: boardShowDone
          ? `Hide ${doneCount} finished ${doneCount === 1 ? 'visit' : 'visits'}`
          : `Show ${doneCount} finished ${doneCount === 1 ? 'visit' : 'visits'}`,
      });
      toggle.setAttribute('aria-expanded', String(boardShowDone));
      toggle.addEventListener('click', () => {
        boardShowDone = !boardShowDone;
        renderOverview();
      });
      todayBody.append(el('li', { className: 'visit-fold' }, toggle));
    }
    // The Now line: a live rule between what has started and what is still to come.
    const nowRow = rows.length
      ? el(
          'li',
          { className: 'visit-now' },
          el('span', { className: 'visit-now-mark' }, el('span', { className: 'live-dot' }), el('span', { textContent: 'Now ' }), el('span', { className: 'num', textContent: fmtTime(new Date(nowMs).toISOString()) }))
        )
      : null;
    let nowPlaced = false;
    rows.forEach((a) => {
      if (nowRow && !nowPlaced && new Date(a.starts_at).getTime() > nowMs) {
        todayBody.append(nowRow);
        nowPlaced = true;
      }
      const li = el('li', { className: 'visit' });
      li.dataset.id = a.id;
      const startMs = new Date(a.starts_at).getTime();
      const duration = Number(a.duration || 30) * 60000;
      const inChair = a.status === 'confirmed' && startMs <= nowMs && nowMs < startMs + duration;
      const isNextUp = !nextUpMarked && !inChair && startMs > nowMs && (a.status === 'confirmed' || a.status === 'pending');
      if (isNextUp) nextUpMarked = true;
      const action = boardAction(a, nowMs);
      const isWalkinWaiting = a.type === 'walk-in' && (a.status === 'pending' || a.status === 'confirmed');
      // Amber is reserved for what needs staff soon: waiting walk-ins, visits due to
      // complete, and unconfirmed bookings starting within the next three hours.
      const soon = startMs - nowMs <= 3 * 60 * 60000;
      const needsYou = isWalkinWaiting || (Boolean(action) && (action.next === 'completed' || soon));
      const isDone = ['completed', 'cancelled', 'no_show'].includes(a.status);

      const change = !(a.id in seen) ? 'New' : seen[a.id] !== a.status ? 'Changed' : '';
      if (change) changedCount += 1;

      if (inChair) li.classList.add('visit--now');
      if (needsYou) li.classList.add('visit--needs');
      if (change) li.classList.add('visit--changed');
      if (isDone) {
        li.classList.add('visit--done');
        // Finished visits fold away so the board opens on what is happening now.
        if (!boardShowDone && !change && hasOpenRows) li.hidden = true;
      }

      const nameLine = el('p', { className: 'visit-name' }, el('span', { className: 'board-name', textContent: a.name }));
      if (inChair) nameLine.append(el('span', { className: 'chair-tag', textContent: 'In the chair' }));
      if (isNextUp) nameLine.append(el('span', { className: 'next-up-badge', textContent: 'Next' }));
      if (a.type === 'walk-in') {
        const arrivedMs = new Date(a.created_at || a.starts_at).getTime();
        const waitMins = Math.max(0, Math.round((nowMs - arrivedMs) / 60000));
        nameLine.append(el('span', { className: 'walkin-tag', textContent: a.priority === 'urgent' ? 'Walk-in · urgent' : 'Walk-in' }));
        if (isWalkinWaiting) nameLine.append(el('span', { className: 'wait-pill', textContent: `Waiting ${waitMins} min` }));
      }
      if (change) {
        const ack = el('button', { type: 'button', className: 'change-tag', textContent: change });
        ack.setAttribute('aria-label', `${change}: ${a.name}. Mark as seen`);
        ack.addEventListener('click', () => {
          const map = readSeen() || {};
          map[a.id] = a.status;
          writeSeen(map);
          renderOverview();
        });
        nameLine.append(ack);
      }
      const meta = el(
        'p',
        { className: 'visit-meta' },
        el('span', { className: 'num visit-time', textContent: a.time || fmtTime(a.starts_at) }),
        el('span', { textContent: ` · ${a.service ?? 'Dental visit'}` }),
        a.dentist && a.dentist !== '—' ? el('span', { className: 'visit-dentist', textContent: ` · ${a.dentist}` }) : ''
      );

      const act = el('div', { className: 'visit-act' });
      if (action) {
        const btn = el('button', { type: 'button', className: 'row-action row-action--primary', textContent: action.label });
        btn.setAttribute('aria-label', `${action.label} ${a.name}'s ${a.time} visit`);
        btn.addEventListener('click', () => {
          const appt = adminStore.appts.find((x) => x.id === a.id);
          if (!appt) return;
          // Your own change is already seen; record it before the board re-renders.
          const map = readSeen() || {};
          map[a.id] = action.next;
          writeSeen(map);
          transitionWithUndo(appt, action.next);
        });
        act.append(btn);
      }

      li.append(
        el('span', { className: 'desk-initials', textContent: initials(a.name), ariaHidden: 'true' }),
        el('div', { className: 'visit-main' }, nameLine, meta),
        el('div', { className: 'visit-status' }, statusPill(a.status)),
        act
      );
      todayBody.append(li);
    });
    if (nowRow && !nowPlaced) todayBody.append(nowRow);

    const seenBtn = $('boardSeenBtn');
    if (seenBtn) {
      seenBtn.hidden = changedCount === 0;
      seenBtn.textContent = changedCount === 1 ? 'Mark 1 change as seen' : `Mark ${changedCount} changes as seen`;
    }
    setNavBadge('navTodayCount', rows.filter((a) => boardAction(a, nowMs)).length + waitingWalkins.filter((a) => !boardAction(a, nowMs)).length);
  }

  // Stock alerts
  const stockList = $('stockList');
  if (stockList) {
    stockList.textContent = '';
    if (!flagged.length) {
      stockList.append(el('li', { className: 'empty-line', textContent: 'Nothing needs restocking right now.' }));
    } else {
      flagged.slice(0, 5).forEach((i) => {
        const tone = i.alert === 'expired' || i.alert === 'out of stock' ? 'cancelled' : 'pending';
        const label = i.alert.charAt(0).toUpperCase() + i.alert.slice(1);
        // How full the shelf is against twice its minimum: empty at zero, full at 2 × min.
        const fill = Math.max(0, Math.min(1, i.min > 0 ? i.qty / (i.min * 2) : i.qty > 0 ? 1 : 0));
        const gauge = el('span', { className: `stock-gauge stock-gauge--${tone}`, ariaHidden: 'true' }, el('i'));
        gauge.firstChild.style.width = (fill * 100).toFixed(0) + '%';
        stockList.append(
          el(
            'li',
            { className: 'alert-row' },
            el(
              'div',
              { className: 'alert-main' },
              el('p', { className: 'alert-row-name', textContent: i.name }),
              el('p', { className: 'alert-row-qty' }, el('span', { className: 'num', textContent: `${i.qty} ${i.unit}` }), el('span', { textContent: ` left · min ${i.min}` })),
              gauge
            ),
            el('span', { className: `status-pill status-pill--${tone}`, textContent: label })
          )
        );
      });
    }
  }

  renderDesk();

  // Freshness
  const upd = $('adminUpdated');
  if (upd && adminStore.loadedAt) {
    upd.textContent = `Updated ${adminStore.loadedAt.toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' })}`;
    upd.title = 'Live: the dashboard refreshes itself when clinic data changes.';
  }
}

function markBoardSeen() {
  writeSeen(Object.fromEntries(todaysBoardRows().map((a) => [a.id, a.status])));
  renderOverview();
  announce('All board changes marked as seen.');
}

function goToView(name, filter) {
  if (name === 'board') {
    const first = document.querySelector('#todayBody .visit--needs');
    (first || $('todayBoard'))?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  showView(name);
  if (filter) {
    const select = name === 'appointments' ? $('fltStatus') : name === 'bills' ? $('billFilterStatus') : null;
    if (select) {
      select.value = filter;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  const heading = document.querySelector('#view-' + name + ' h2');
  if (heading) {
    heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
  }
  requestAnimationFrame(() => window.scrollTo({ top: 0 }));
}

// ---------- "+ Register Walk-In" Slide-Over Drawer ----------
function openRegisterWalkinDrawer(presetPatient = null) {
  if (!walkinDrawer) {
    walkinDrawer = createDrawer({
      id: 'walkinDrawer',
      title: 'Register Walk-In Patient',
      subtitle: 'Inserts immediately into today’s walk-in queue with live wait timer.',
      width: '28rem',
    });
  }

  const form = el('form', { noValidate: true });
  const nameIn = el('input', { type: 'text', value: presetPatient?.name ?? '', placeholder: 'Patient full name' });
  const ageIn = el('input', {
    type: 'number',
    inputMode: 'numeric',
    min: 0,
    max: 120,
    step: 1,
    value: presetPatient?.age != null ? String(presetPatient.age) : '',
    placeholder: 'e.g. 28',
  });
  const contactIn = el('input', { type: 'tel', value: presetPatient?.phone ?? '', placeholder: '+63 9XX XXX XXXX' });

  const dentistSel = el('select', {});
  adminStore.dentists.forEach((d) => dentistSel.append(el('option', { value: d.id, textContent: dentistName(d.full_name) })));

  const serviceSel = el('select', {});
  adminStore.services.forEach((s) =>
    serviceSel.append(el('option', { value: s.id, textContent: `${s.name} (${s.duration_minutes ?? 30}m)` }))
  );

  const prioritySel = el('select', {});
  prioritySel.append(
    el('option', { value: 'normal', textContent: 'Normal priority' }),
    el('option', { value: 'urgent', textContent: 'Urgent (pain / emergency)' })
  );

  const notesIn = el('textarea', { rows: 2, placeholder: 'Chief complaint or notes (optional)' });
  const msg = el('p', { className: 'form-msg', role: 'alert' });

  form.append(
    el('label', { textContent: 'Patient name' }, nameIn),
    el('label', { textContent: 'Age' }, ageIn),
    el('label', { textContent: 'Contact number' }, contactIn),
    el('label', { textContent: 'Dentist' }, dentistSel),
    el('label', { textContent: 'Service' }, serviceSel),
    el('label', { textContent: 'Priority' }, prioritySel),
    el('label', { textContent: 'Notes' }, notesIn),
    msg
  );

  const cancel = el('button', {
    type: 'button',
    className: 'btn btn-ghost',
    textContent: 'Cancel',
    onclick: () => walkinDrawer.close(),
  });
  const save = el('button', {
    type: 'button',
    className: 'btn btn-solid',
    textContent: 'Add to walk-in queue',
  });

  save.addEventListener('click', async () => {
    const walkInName = nameIn.value.trim();
    if (!walkInName) return (msg.textContent = 'Enter the walk-in patient name.');
    const ageRaw = ageIn.value.trim();
    const walkInAge = ageRaw === '' ? null : Number(ageRaw);
    if (ageRaw !== '' && (!/^\d{1,3}$/.test(ageRaw) || walkInAge < 0 || walkInAge > 120)) {
      return (msg.textContent = 'Enter an age from 0 to 120.');
    }
    if (!dentistSel.value || !serviceSel.value) return (msg.textContent = 'Select a dentist and service.');

    save.disabled = true;
    msg.textContent = '';

    const nowIso = new Date().toISOString();
    const walkInContact = contactIn.value.trim() || null;
    const walkInNotes = notesIn.value.trim() || null;

    let { error } = await supabase.rpc('admin_create_walk_in', {
      p_walk_in_name: walkInName,
      p_walk_in_contact: walkInContact,
      p_walk_in_age: walkInAge,
      p_dentist_id: dentistSel.value,
      p_service_id: serviceSel.value,
      p_starts_at: nowIso,
      p_priority: prioritySel.value,
      p_notes: walkInNotes,
      p_patient_id: presetPatient?.id || null,
    });

    if (error && /schema cache|does not exist|Could not find the function|PGRST202/i.test(error.message || '')) {
      const notesWithAge = walkInAge != null ? [walkInNotes, `Age: ${walkInAge}`].filter(Boolean).join(' · ') : walkInNotes;
      ({ error } = await supabase.rpc('admin_create_walk_in', {
        p_walk_in_name: walkInName,
        p_walk_in_contact: walkInContact,
        p_dentist_id: dentistSel.value,
        p_service_id: serviceSel.value,
        p_starts_at: nowIso,
        p_priority: prioritySel.value,
        p_notes: notesWithAge,
        p_patient_id: presetPatient?.id || null,
      }));
    }

    if (error && /schema cache|does not exist|Could not find the function|PGRST202/i.test(error.message || '')) {
      const svc = adminStore.services.find((s) => String(s.id) === String(serviceSel.value));
      const endsIso = new Date(Date.now() + Math.max(15, Number(svc?.duration_minutes ?? 30)) * 60000).toISOString();
      const payload = {
        patient_id: presetPatient?.id || null,
        dentist_id: dentistSel.value,
        service_id: serviceSel.value,
        starts_at: nowIso,
        ends_at: endsIso,
        status: 'confirmed',
        type: 'walk-in',
        priority: prioritySel.value,
        walk_in_name: walkInName,
        walk_in_contact: walkInContact,
        walk_in_age: walkInAge,
        notes: walkInNotes,
      };
      ({ error } = await supabase.from('appointments').insert(payload));
      if (error && /walk_in_age|42703/i.test(error.message || error.code || '')) {
        delete payload.walk_in_age;
        payload.notes = walkInAge != null ? [walkInNotes, `Age: ${walkInAge}`].filter(Boolean).join(' · ') : walkInNotes;
        ({ error } = await supabase.from('appointments').insert(payload));
      }
    }

    save.disabled = false;
    if (error) {
      msg.textContent = error.message || 'Could not register walk-in.';
      return;
    }
    walkinDrawer.close();
    showToast({ message: `Walk-in added for ${walkInName}.`, tone: 'success' });
    await refreshAll();
  });

  walkinDrawer.open({ content: form, footer: [cancel, save] });
}

// ---------- Appointment Status Updates + 5s Undo Toast ----------
async function commitAppointmentStatus(id, nextStatus, reason = '', undo = false) {
  let { error } = await supabase.rpc('admin_set_appointment_status', {
    p_appointment_id: id,
    p_status: nextStatus,
    p_reason: reason || null,
    p_undo: Boolean(undo),
  });
  if (error && /schema cache|does not exist|Could not find the function|PGRST202/i.test(error.message || '')) {
    ({ error } = await supabase.rpc('admin_set_appointment_status', {
      p_appointment_id: id,
      p_status: nextStatus,
    }));
  }
  if (error && /schema cache|does not exist|Could not find the function|PGRST202/i.test(error.message || '')) {
    const patch = { status: nextStatus };
    if (nextStatus === 'confirmed') patch.confirmed_at = new Date().toISOString();
    if (reason) patch.notes = reason;
    const { error: directErr } = await supabase.from('appointments').update(patch).eq('id', id);
    if (directErr) throw directErr;
    return;
  }
  if (error) throw error;
}

function transitionWithUndo(appt, nextStatus) {
  const prevStatus = appt.status;
  appt.status = nextStatus;
  renderAppointments();
  updateNavCounts();

  showToast({
    message: `Marked ${STATUS_LABEL[nextStatus]} for ${appt.name} — Email queued`,
    tone: 'success',
    duration: 5000,
    actionLabel: 'Undo',
    onUndo: () => {
      appt.status = prevStatus;
      renderAppointments();
      updateNavCounts();
      announce(`Reverted ${appt.name}'s appointment back to ${STATUS_LABEL[prevStatus]}.`);
    },
    onCommit: async () => {
      try {
        await commitAppointmentStatus(appt.id, nextStatus);
        announce(`${appt.name}'s appointment is now ${STATUS_LABEL[nextStatus]}.`);
        await refreshAll();
      } catch {
        appt.status = prevStatus;
        renderAppointments();
        showToast({ message: `Could not update ${appt.name}'s appointment.`, tone: 'error' });
      }
    },
  });
}

// ---------- Admin Reschedule Modal ----------
async function openAdminRescheduleModal(appt) {
  const dialog = $('rescheduleDialog');
  if (!dialog) return;

  $('reschedSub').textContent = `${appt.name} · ${appt.service} (currently ${fmtDate(appt.date)}, ${appt.time})`;
  const dSel = $('reschedDentist');
  dSel.textContent = '';
  adminStore.dentists.forEach((d) => {
    const opt = el('option', { value: d.id, textContent: dentistName(d.full_name) });
    if (d.id === appt.dentist_id) opt.selected = true;
    dSel.append(opt);
  });

  const dateIn = $('reschedDate');
  dateIn.min = todayInManila();
  dateIn.value = appt.date >= dateIn.min ? appt.date : dateIn.min;

  const slotsBox = $('reschedSlots');
  const msg = $('reschedMsg');
  let chosenSlot = '';

  async function loadModalSlots() {
    chosenSlot = '';
    msg.textContent = '';
    slotsBox.textContent = 'Loading slots…';
    const { data, error } = await supabase.rpc('get_available_slots', {
      p_dentist_id: dSel.value,
      p_date: dateIn.value,
      p_service_id: appt.service_id,
    });
    slotsBox.textContent = '';
    if (error || !data?.length) {
      slotsBox.append(el('span', { className: 'note', textContent: 'No open slots on this date.' }));
      return;
    }
    data.forEach((s) => {
      const btn = el('button', {
        type: 'button',
        className: 'slot-pill',
        textContent: fmtTime(s.slot_start),
      });
      btn.addEventListener('click', () => {
        slotsBox.querySelectorAll('.slot-pill').forEach((x) => x.classList.remove('is-selected'));
        btn.classList.add('is-selected');
        chosenSlot = s.slot_start;
      });
      slotsBox.append(btn);
    });
  }

  dSel.onchange = loadModalSlots;
  dateIn.onchange = loadModalSlots;
  $('reschedCancelBtn').onclick = () => dialog.close();

  $('adminReschedForm').onsubmit = async (e) => {
    e.preventDefault();
    if (!chosenSlot) {
      msg.textContent = 'Select a new time slot first.';
      return;
    }
    const saveBtn = $('reschedSaveBtn');
    saveBtn.disabled = true;

    const rpc = await supabase.rpc('admin_reschedule_appointment', {
      p_appointment_id: appt.id,
      p_dentist_id: dSel.value,
      p_starts_at: chosenSlot,
    });
    if (rpc.error) {
      const missingRpc = /schema cache|does not exist|Could not find the function|PGRST202/i.test(
        rpc.error.message || ''
      );
      if (!missingRpc) {
        saveBtn.disabled = false;
        msg.textContent = rpc.error.message || 'Could not reschedule.';
        return;
      }
      const endsIso = new Date(
        new Date(chosenSlot).getTime() + Math.max(15, Number(appt.duration || 30)) * 60000
      ).toISOString();
      const upd = await supabase
        .from('appointments')
        .update({ dentist_id: dSel.value, starts_at: chosenSlot, ends_at: endsIso })
        .eq('id', appt.id);
      if (upd.error) {
        saveBtn.disabled = false;
        msg.textContent = upd.error.message || 'Could not reschedule.';
        return;
      }
    }

    saveBtn.disabled = false;
    dialog.close();
    showToast({ message: `Rescheduled ${appt.name} to ${fmtDate(dateIn.value)}, ${fmtTime(chosenSlot)}.`, tone: 'success' });
    await refreshAll();
  };

  dialog.showModal();
  await loadModalSlots();
}

// ---------- Appointments Table (Bulk, Sort, Pagination, Overflow Menu, Email Visibility) ----------
function updateBulkBar() {
  const bar = $('bulkBar');
  if (!bar) return;
  const n = selectedPendingIds.size;
  bar.hidden = n === 0;
  $('bulkCount').textContent = `${n} pending visit${n === 1 ? '' : 's'} selected`;
}

function closeAllOverflows() {
  document.querySelectorAll('.overflow-popover:not([hidden])').forEach((p) => {
    p.hidden = true;
    p.previousElementSibling?.setAttribute('aria-expanded', 'false');
  });
}

function positionOverflowPopover(trigger, pop) {
  const rect = trigger.getBoundingClientRect();
  pop.style.position = 'fixed';
  pop.style.zIndex = '120';
  pop.style.right = 'auto';
  pop.style.bottom = 'auto';
  const popW = pop.offsetWidth || 184;
  const popH = pop.offsetHeight || 160;
  const pad = 12;
  const left = Math.max(pad, Math.min(rect.right - popW, window.innerWidth - popW - pad));
  const spaceBelow = window.innerHeight - rect.bottom - pad;
  const spaceAbove = rect.top - pad;
  const top =
    spaceBelow >= popH || spaceBelow >= spaceAbove
      ? Math.min(rect.bottom + 4, window.innerHeight - popH - pad)
      : Math.max(pad, rect.top - popH - 4);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

document.addEventListener('click', (e) => {
  if (!e.target.closest?.('.overflow-menu')) closeAllOverflows();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeAllOverflows();
});
window.addEventListener('resize', closeAllOverflows, { passive: true });
window.addEventListener('scroll', closeAllOverflows, { capture: true, passive: true });

function openAppointmentDetailsDrawer(a) {
  if (!apptDetailDrawer) {
    apptDetailDrawer = createDrawer({
      id: 'apptDetailDrawer',
      title: 'Appointment Details',
      subtitle: 'Schedule, contact, and status history.',
      width: '28rem',
    });
  }

  const head = el('div', { className: 'appt-detail-head' }, statusPill(a.status));
  if (a.type === 'walk-in') {
    head.append(el('span', { className: 'walkin-tag', textContent: a.priority === 'urgent' ? 'Walk-in · urgent' : 'Walk-in' }));
  }

  const fact = (label, value, wide = false) =>
    el('div', { className: wide ? 'is-wide' : '' }, el('dt', { textContent: label }), el('dd', {}, value));

  const patientVal = a.patient
    ? el('a', { className: 'link-btn', href: `./patient.html?id=${encodeURIComponent(a.patient)}`, textContent: `${a.name} →` })
    : el('span', { textContent: a.name });

  const dl = el(
    'dl',
    { className: 'appt-detail-dl' },
    fact('Patient', patientVal),
    fact('Age', a.age != null ? `${a.age} yrs` : '—'),
    fact('Date', fmtDate(a.date)),
    fact('Time & duration', `${a.time} · ${a.duration}m`),
    fact('Dentist', a.dentist),
    fact('Service', a.service),
    ...(a.walk_in_contact ? [fact('Contact', a.walk_in_contact)] : []),
    fact('Booked', a.created_at ? `${fmtDate(a.created_at)}, ${fmtTime(a.created_at)}` : '—'),
    ...(a.confirmed_at ? [fact('Confirmed', `${fmtDate(a.confirmed_at)}, ${fmtTime(a.confirmed_at)}`)] : []),
    fact(
      'Notes',
      el('p', { className: 'appt-detail-notes', textContent: a.notes || 'No notes recorded.' }),
      true
    )
  );

  const body = el('div', {}, head, dl);
  const footer = [
    el('button', {
      type: 'button',
      className: 'btn btn-ghost',
      textContent: 'Close',
      onclick: () => apptDetailDrawer.close(),
    }),
  ];

  if (a.status === 'pending' || a.status === 'confirmed') {
    footer.push(
      el('button', {
        type: 'button',
        className: 'btn btn-ghost',
        textContent: 'Reschedule',
        onclick: () => {
          apptDetailDrawer.close();
          openAdminRescheduleModal(a);
        },
      })
    );
  }
  if (a.status === 'pending') {
    footer.push(
      el('button', {
        type: 'button',
        className: 'btn btn-solid',
        textContent: 'Confirm',
        onclick: () => {
          apptDetailDrawer.close();
          transitionWithUndo(a, 'confirmed');
        },
      })
    );
  } else if (a.status === 'confirmed') {
    footer.push(
      el('button', {
        type: 'button',
        className: 'btn btn-solid',
        textContent: 'Complete',
        onclick: () => {
          apptDetailDrawer.close();
          transitionWithUndo(a, 'completed');
        },
      })
    );
  }

  apptDetailDrawer.open({
    title: a.name,
    subtitle: `${fmtDate(a.date)} · ${a.time}`,
    content: body,
    footer,
  });
}

const APPT_STATUS_ORDER = { pending: 0, confirmed: 1, completed: 2, no_show: 3, cancelled: 4 };

function filterAppointmentsBase() {
  const whenFilter = $('fltWhen')?.value || '';
  const query = ($('apptSearch')?.value || '').trim().toLowerCase();
  const todayIso = todayInManila();

  return adminStore.appts.filter((a) => {
    if (whenFilter === 'today' && a.date !== todayIso) return false;
    if (whenFilter === 'upcoming' && a.date < todayIso) return false;
    if (whenFilter === 'past' && a.date >= todayIso) return false;
    if (
      query &&
      !a.name.toLowerCase().includes(query) &&
      !a.dentist.toLowerCase().includes(query) &&
      !a.service.toLowerCase().includes(query) &&
      !a.notes.toLowerCase().includes(query) &&
      !a.walk_in_contact.toLowerCase().includes(query)
    ) {
      return false;
    }
    return true;
  });
}

function renderAppointments() {
  const body = $('apptBody');
  if (!body) return;
  closeAllOverflows();

  const statusFilter = $('fltStatus')?.value || '';
  const baseList = filterAppointmentsBase();

  // Update status summary pills with live counts matching current search & date window
  const counts = { '': baseList.length, pending: 0, confirmed: 0, completed: 0, cancelled: 0, no_show: 0 };
  baseList.forEach((a) => {
    if (a.status in counts) counts[a.status] += 1;
  });
  document.querySelectorAll('#apptStatusPills .appt-status-pill').forEach((pill) => {
    const st = pill.dataset.status ?? '';
    pill.setAttribute('aria-pressed', String(st === statusFilter));
    const badge = pill.querySelector('.appt-status-count');
    if (badge) badge.textContent = String(counts[st] ?? 0);
  });

  const list = statusFilter ? baseList.filter((a) => a.status === statusFilter) : baseList.slice();

  const parseStart = (item) => {
    const t = Date.parse(item.starts_at || '');
    return Number.isFinite(t) ? t : 0;
  };
  list.sort((a, b) => {
    let cmp = 0;
    if (apptSort.key === 'starts_at') {
      cmp = parseStart(a) - parseStart(b);
    } else if (apptSort.key === 'status') {
      cmp = (APPT_STATUS_ORDER[a.status] ?? 99) - (APPT_STATUS_ORDER[b.status] ?? 99);
    } else {
      cmp = String(a[apptSort.key] || '').localeCompare(String(b[apptSort.key] || ''), undefined, { sensitivity: 'base' });
    }
    if (cmp !== 0) return apptSort.dir === 'asc' ? cmp : -cmp;
    return parseStart(b) - parseStart(a);
  });
  document.querySelectorAll('.table-appointments .sort-btn').forEach((btn) => {
    const active = btn.dataset.sort === apptSort.key;
    btn.closest('th')?.setAttribute('aria-sort', active ? (apptSort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
  });

  const visible = list.slice(0, apptLimit);
  const pageInfo = $('apptPageInfo');
  const loadMore = $('apptLoadMore');
  if (pageInfo) pageInfo.textContent = `Showing ${visible.length} of ${list.length} appointments`;
  if (loadMore) loadMore.hidden = visible.length >= list.length;

  // Sync select-all checkbox with currently filtered pending rows
  const selectAll = $('apptSelectAll');
  if (selectAll) {
    const pendingInView = list.filter((a) => a.status === 'pending');
    const selectedInView = pendingInView.filter((a) => selectedPendingIds.has(a.id)).length;
    selectAll.disabled = pendingInView.length === 0;
    selectAll.checked = pendingInView.length > 0 && selectedInView === pendingInView.length;
    selectAll.indeterminate = selectedInView > 0 && selectedInView < pendingInView.length;
  }

  body.textContent = '';
  if (!visible.length) {
    body.append(el('tr', {}, el('td', { colSpan: 7, className: 'empty-line', textContent: 'No appointments found.' })));
    return;
  }

  visible.forEach((a) => {
    const tr = el('tr');

    // Bulk checkbox (enabled for pending visits)
    const chk = el('input', {
      type: 'checkbox',
      checked: selectedPendingIds.has(a.id),
      disabled: a.status !== 'pending',
      ariaLabel: `Select ${a.name}`,
    });
    chk.addEventListener('change', () => {
      if (chk.checked) selectedPendingIds.add(a.id);
      else selectedPendingIds.delete(a.id);
      updateBulkBar();
      const sa = $('apptSelectAll');
      if (sa) {
        const pendingInView = list.filter((x) => x.status === 'pending');
        const selectedInView = pendingInView.filter((x) => selectedPendingIds.has(x.id)).length;
        sa.checked = pendingInView.length > 0 && selectedInView === pendingInView.length;
        sa.indeterminate = selectedInView > 0 && selectedInView < pendingInView.length;
      }
    });

    // Email delivery visibility cell (outbox status + Retry action on failed rows)
    const outbox = a.email_outbox;
    let emailCell;
    if (outbox?.status === 'failed') {
      const reason = outbox.last_error || 'Delivery failed';
      emailCell = el('button', {
        type: 'button',
        className: 'email-status email-status--failed',
        title: `${reason} — Click to retry`,
        textContent: 'Failed — Retry',
        onclick: () => retryAppointmentEmail(outbox),
      });
    } else if (outbox?.status === 'sent') {
      emailCell = el('span', {
        className: 'email-status',
        title: `Email sent ${fmtTime(outbox.sent_at)}`,
        textContent: `Sent ${fmtTime(outbox.sent_at)}`,
      });
    } else if (outbox?.status === 'queued' || outbox?.status === 'sending') {
      emailCell = el('span', {
        className: 'email-status',
        title: 'Notification queued for dispatch',
        textContent: 'Queued',
      });
    } else if (outbox?.status === 'skipped') {
      emailCell = el('span', {
        className: 'email-status',
        title: outbox.last_error || 'Skipped (no email or opted out)',
        textContent: 'Skipped',
      });
    } else {
      emailCell = el('span', {
        className: 'email-status',
        title: a.confirmed_at
          ? `Confirmation email sent ${fmtTime(a.confirmed_at)}`
          : a.status === 'pending'
          ? 'Confirmation email pending approval'
          : 'Notification logged',
        textContent: a.confirmed_at ? `Sent ${fmtTime(a.confirmed_at)}` : a.status === 'pending' ? 'Queued' : 'Logged',
      });
    }

    // Contextual primary action (every status has a clear action) + floating overflow menu
    const actions = el('div', { className: 'row-actions' });
    if (a.status === 'pending') {
      actions.append(
        el('button', {
          type: 'button',
          className: 'row-action row-action--primary',
          textContent: 'Confirm',
          onclick: () => transitionWithUndo(a, 'confirmed'),
        })
      );
    } else if (a.status === 'confirmed') {
      actions.append(
        el('button', {
          type: 'button',
          className: 'row-action row-action--primary',
          textContent: 'Complete',
          onclick: () => transitionWithUndo(a, 'completed'),
        })
      );
    } else {
      actions.append(
        el('button', {
          type: 'button',
          className: 'row-action',
          textContent: 'Details',
          onclick: () => openAppointmentDetailsDrawer(a),
        })
      );
    }

    const menuWrap = el('div', { className: 'overflow-menu' });
    const trigger = el('button', {
      type: 'button',
      className: 'overflow-trigger',
      ariaLabel: `More actions for ${a.name}`,
    });
    trigger.append(moreIcon());
    trigger.setAttribute('aria-expanded', 'false');

    const pop = el('div', { className: 'overflow-popover', hidden: true });
    const addMenuItem = (label, handler, danger = false) => {
      pop.append(
        el('button', {
          type: 'button',
          className: `overflow-item${danger ? ' overflow-item--danger' : ''}`,
          textContent: label,
          onclick: () => {
            pop.hidden = true;
            trigger.setAttribute('aria-expanded', 'false');
            handler();
          },
        })
      );
    };

    addMenuItem('View details', () => openAppointmentDetailsDrawer(a));
    if (a.patient) {
      addMenuItem('Patient record', () => {
        window.location.href = `./patient.html?id=${encodeURIComponent(a.patient)}`;
      });
    }
    if (a.status === 'pending' || a.status === 'confirmed') {
      addMenuItem('Reschedule…', () => openAdminRescheduleModal(a));
    }
    if (a.status !== 'cancelled' && a.status !== 'completed') {
      addMenuItem(
        'Cancel with reason…',
        () =>
          openConfirmDialog({
            title: `Cancel ${a.name}'s appointment?`,
            message: `${fmtDate(a.date)}, ${a.time} · ${a.service}`,
            confirmLabel: 'Cancel appointment',
            showReason: true,
            onConfirm: async (reason) => {
              await commitAppointmentStatus(a.id, 'cancelled', reason);
              showToast({ message: `Cancelled ${a.name}'s visit.`, tone: 'info' });
              await refreshAll();
            },
          }),
        true
      );
    }
    if (a.status !== 'no_show' && a.status !== 'completed' && a.status !== 'cancelled') {
      addMenuItem(
        'Mark no-show',
        () =>
          openConfirmDialog({
            title: `Mark ${a.name} as no-show?`,
            message: 'This records the missed visit in the schedule history.',
            confirmLabel: 'Mark no-show',
            onConfirm: async () => {
              await commitAppointmentStatus(a.id, 'no_show');
              showToast({ message: `${a.name} marked no-show.`, tone: 'warning' });
              await refreshAll();
            },
          }),
        true
      );
    }

    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = pop.hidden;
      closeAllOverflows();
      if (willOpen) {
        pop.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        positionOverflowPopover(trigger, pop);
      }
    });

    menuWrap.append(trigger, pop);
    actions.append(menuWrap);

    const who = a.patient
      ? el('a', { className: 'cell-main patient-inline-link', href: `./patient.html?id=${encodeURIComponent(a.patient)}`, textContent: a.name })
      : el('span', { className: 'cell-main', textContent: a.name });
    const walkinMeta = [a.age != null ? `${a.age} yrs` : '', a.walk_in_contact].filter(Boolean).join(' · ');
    const whoParts = [who];
    if (a.type === 'walk-in') {
      whoParts.push(el('span', { className: 'walkin-tag', textContent: a.priority === 'urgent' ? 'Walk-in · urgent' : 'Walk-in' }));
      if (walkinMeta) whoParts.push(el('span', { className: 'cell-sub', textContent: walkinMeta }));
    }

    tr.append(
      cell(chk),
      cell(
        el('span', { className: 'cell-main', textContent: fmtDate(a.date) }),
        el('span', { className: 'cell-sub', textContent: `${a.time} · ${a.duration}m` })
      ),
      cell(...whoParts),
      cell(el('span', { className: 'cell-main', textContent: a.dentist }), el('span', { className: 'cell-sub', textContent: a.service })),
      cell(statusPill(a.status)),
      cell(emailCell),
      cell(actions)
    );
    body.append(tr);
  });

  const wrap = body.closest('.table-wrap');
  if (wrap) wrap.classList.toggle('is-scrollable', wrap.scrollWidth > wrap.clientWidth + 1);
}

// ---------- Patients Table (with Pagination) ----------
function renderPatients() {
  const body = $('xPatBody');
  if (!body) return;
  const q = ($('xPatSearch')?.value || '').trim().toLowerCase();
  const filtered = adminStore.patients.filter(
    (p) => !q || p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)
  );
  const visible = filtered.slice(0, patLimit);

  const info = $('patPageInfo');
  const more = $('patLoadMore');
  if (info) info.textContent = `Showing ${visible.length} of ${filtered.length} patients`;
  if (more) more.hidden = visible.length >= filtered.length;

  body.textContent = '';
  if (!visible.length) {
    body.append(el('tr', {}, el('td', { colSpan: 5, className: 'empty-line', textContent: 'No patients found.' })));
    return;
  }

  visible.forEach((p) => {
    const mine = adminStore.appts.filter((a) => a.patient === p.id && a.status !== 'cancelled');
    const firstDate = mine.length ? mine[mine.length - 1].date : '';
    body.append(
      el(
        'tr',
        {},
        cell(p.name),
        cell(p.age ?? '—'),
        cell(firstDate ? fmtDate(firstDate) : '—'),
        cell(String(mine.length)),
        cell(
          el('a', {
            className: 'row-action row-action--primary',
            href: `admin/patient.html?id=${encodeURIComponent(p.id)}`,
            textContent: 'View profile',
          })
        )
      )
    );
  });
}

// ---------- Inquiries ----------
function renderInquiries() {
  const host = $('inqList');
  if (!host) return;
  host.textContent = '';
  if (!adminStore.inquiries.length) {
    host.append(el('p', { className: 'x-empty', textContent: 'No inquiries yet.' }));
    return;
  }
  adminStore.inquiries.forEach((q) => {
    const next = q.status === 'new' ? 'replied' : 'new';
    const flip = el('button', {
      type: 'button',
      className: 'btn btn-ghost',
      textContent: q.status === 'new' ? 'Mark as replied' : 'Mark as new',
      onclick: async () => {
        const { error } = await supabase.from('inquiries').update({ status: next }).eq('id', q.id);
        if (error) {
          showToast({ message: error.message || 'Could not update inquiry.', tone: 'error' });
          return;
        }
        q.status = next;
        renderInquiries();
        updateNavCounts();
      },
    });
    host.append(
      el(
        'article',
        { className: 'x-card' },
        el(
          'div',
          { className: 'x-card-head' },
          el(
            'p',
            { className: 'x-meta' },
            el('strong', { textContent: q.name }),
            el('a', { href: 'mailto:' + q.email, textContent: q.email }),
            ...(q.phone ? [el('a', { href: 'tel:' + q.phone.replace(/[^\d+]/g, ''), textContent: q.phone })] : [])
          ),
          el(
            'p',
            { className: 'x-card-status' },
            el('time', { className: 'x-date', dateTime: q.date, textContent: fmtDate(q.date) }),
            el('span', {
              className: `status-pill status-pill--${q.status === 'new' ? 'pending' : 'completed'}`,
              textContent: INQUIRY_LABEL[q.status] || q.status.charAt(0).toUpperCase() + q.status.slice(1),
            })
          )
        ),
        ...(q.subject ? [el('h3', { className: 'x-subject', textContent: q.subject })] : []),
        el('p', { className: 'x-message', textContent: q.message }),
        el(
          'div',
          { className: 'row' },
          el('a', {
            className: 'btn btn-solid',
            href: 'mailto:' + q.email + '?subject=' + encodeURIComponent(q.subject ? `Re: ${q.subject}` : 'Re: your inquiry to DentaCare Clinic'),
            textContent: 'Reply by email',
          }),
          flip
        )
      )
    );
  });
}

// ---------- Analytics & Revenue (Delegated to admin-analytics.js) ----------
let lastAnalyticsRows = [];
let lastRevenueRows = [];

function renderAnalytics() {
  lastAnalyticsRows = renderAnalyticsView({
    store: adminStore,
    unit: analyticsUnit,
    chartType: analyticsChartMode,
  });
}

function renderRevenue() {
  lastRevenueRows = renderRevenueView({
    store: adminStore,
    unit: revUnit,
    chartType: revChartMode,
    search: $('revSearch')?.value || '',
    statusFilter: $('revStatusFilter')?.value || '',
    onRecordPayment: (billId) => {
      const bill = adminStore.bills.find((b) => String(b.id) === String(billId));
      if (bill) openRecordPaymentDrawer({ bill, onSaved: refreshAll });
    },
  });
}

function downloadCsvFile(csvText, filename, toastMsg) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast({ message: toastMsg, tone: 'success' });
}

function exportAnalyticsCsv() {
  downloadCsvFile(
    buildAnalyticsCsv(lastAnalyticsRows),
    `dentacare-analytics-${todayInManila()}.csv`,
    'Analytics CSV exported.'
  );
}

function exportRevenueCsv() {
  downloadCsvFile(
    buildRevenueCsv(lastRevenueRows),
    `dentacare-sales-${todayInManila()}.csv`,
    'Revenue and sales CSV exported.'
  );
}

// ---------- Today: the Robi card ----------
// Questions the staff assistant answers from the dashboard's own data.
const ROBI_SUGGESTIONS = [
  "Show me today's schedule and who hasn't confirmed yet.",
  'Which walk-ins are waiting, and for how long?',
  'What is running low in stock?',
  'How much have we collected this week?',
  'Which bills are still unpaid?',
];
let robiSuggestion = 0;

/**
 * The Today card is where Robi answers on this view: called by name ("Hi
 * Robi") or with the card's mic, the conversation plays out here, the chat
 * left closed. What was heard, then what Robi says, shows in place of the
 * suggested question, word by word as he speaks.
 */
function wireRobiCard() {
  if (!robiApi || !$('robiCardPrompt')) return;
  const prompt = $('robiCardPrompt');
  const state = $('robiCardState');
  const caption = $('robiCardCaption');
  const captionText = $('robiCardCaptionText');
  const voiceBtn = $('robiCardVoice');
  const voiceLabel = $('robiCardVoiceLabel');
  const next = $('robiCardNext');
  robiApi.mountOrb($('robiCardOrb'));
  const card = prompt.closest('.robi-card');
  const now = { live: false, voice: '', mood: 'idle', line: null };

  const render = () => {
    if (card) {
      card.dataset.voice = now.voice || '';
      card.classList.toggle('is-live', now.live);
    }
    const thinking = now.mood === 'thinking' || now.mood === 'working';
    if (state) {
      state.textContent =
        now.voice === 'listening'
          ? 'Listening…'
          : now.voice === 'speaking'
          ? 'Speaking…'
          : thinking
          ? 'Thinking…'
          : now.live
          ? 'Voice chat on'
          : 'Ready to help';
    }
    prompt.hidden = now.live;
    if (next) next.hidden = now.live;
    if (caption && captionText) {
      caption.hidden = !now.live;
      const line = now.line;
      captionText.textContent = line ? (line.who === 'user' ? `“${line.text}”` : line.text) : 'I’m listening. Ask me anything.';
      caption.dataset.who = line?.who || '';
      // The newest words sit at the bottom; the top fades once older ones scroll away.
      caption.classList.toggle('is-long', captionText.offsetHeight > caption.clientHeight + 1);
    }
    const label = now.live ? 'End the voice chat' : 'Talk to Robi';
    if (voiceBtn) voiceBtn.title = label;
    if (voiceLabel) voiceLabel.textContent = label;
  };

  robiApi.onLiveChange?.((live) => {
    now.live = !!live;
    render();
  });
  robiApi.onVoiceChange?.((voice) => {
    now.voice = voice || '';
    render();
  });
  robiApi.onMoodChange?.((mood) => {
    now.mood = mood || 'idle';
    render();
  });
  robiApi.onCaption?.((line) => {
    now.line = line;
    render();
  });

  prompt.addEventListener('click', () => robiApi.ask(prompt.textContent));
  // Mid-conversation the chat opens with the voice still on (the whole reply, and Approve, are there).
  $('robiCardChat')?.addEventListener('click', () => robiApi.openIn(now.live ? 'voice' : 'text'));
  voiceBtn?.addEventListener('click', () => (now.live ? robiApi.endTalk() : robiApi.talk()));
  next?.addEventListener('click', () => {
    robiSuggestion = (robiSuggestion + 1) % ROBI_SUGGESTIONS.length;
    prompt.textContent = ROBI_SUGGESTIONS[robiSuggestion];
  });
}

// ---------- Top bar badges & view switching ----------
const VIEWS = ['overview', 'analytics', 'revenue', 'appointments', 'patients', 'bills', 'stock', 'inquiries'];

function setNavBadge(id, count) {
  const node = $(id);
  if (!node) return;
  node.textContent = count > 0 ? String(count) : '';
  node.hidden = count <= 0;
}

/** The account menu in the top bar closes on a click elsewhere or Escape. */
function wireProfileMenu() {
  const menu = document.querySelector('.desk-profile');
  if (!menu) return;
  document.addEventListener('click', (event) => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      menu.querySelector('summary')?.focus();
    }
  });
}

// The count pills in the top bar: on the dashboard and on a patient's record.
function setNavCounts() {
  setNavBadge('navApptCount', adminStore.appts.filter((a) => a.status === 'pending').length);
  setNavBadge('navStockCount', adminStore.stock.filter((i) => i.qty <= i.min).length);
  setNavBadge('navInqCount', adminStore.inquiries.filter((q) => q.status === 'new').length);
}

function updateNavCounts() {
  setNavCounts();
  renderOverview();
}

function showView(name) {
  if (!VIEWS.includes(name)) name = 'overview';
  document.querySelectorAll('.desk-link').forEach((button) => {
    if (button.dataset.view === name) {
      button.setAttribute('aria-current', 'page');
      // On narrow screens the pill row scrolls: keep the current section in sight.
      const nav = button.parentElement;
      if (nav && nav.scrollWidth > nav.clientWidth) {
        const left = button.offsetLeft - (nav.clientWidth - button.offsetWidth) / 2;
        nav.scrollTo({ left: Math.max(0, left), behavior: 'auto' });
      }
    } else button.removeAttribute('aria-current');
  });
  let changed = false;
  document.querySelectorAll('.admin-view').forEach((view) => {
    const show = view.id === 'view-' + name;
    if (show && view.hidden) changed = true;
    view.hidden = !show;
  });
  // Skip the entrance until the first data load; refreshAll plays it then
  if (changed && adminStore.loadedAt) playEntrance($('view-' + name));
  if (location.hash !== '#' + name) {
    // Keep the path: the page's <base href="../"> would resolve a bare "#name" to the site root.
    history.replaceState(null, '', location.pathname + location.search + '#' + name);
  }
  // Today has Robi's own card; every other view gets the floating orb, as on the public pages.
  // Called by name ("Hi Robi"), Robi answers on whichever of the two is showing.
  robiApi?.setLauncherHidden(name === 'overview');
}

function renderAll() {
  renderOverview();
  renderAnalytics();
  renderRevenue();
  renderAppointments();
  renderPatients();
  renderBillsView({ store: adminStore, onRefresh: refreshAll });
  renderStock();
  renderInquiries();
  updateNavCounts();
}

// Stock tab: re-drawn on refresh and whenever its search or "Show" filter changes.
function renderStock() {
  renderStockView({ store: adminStore, onRefresh: refreshAll, onConfirmDelete: openConfirmDialog });
}

let firstRenderDone = false;
async function refreshOnce() {
  const ok = await fetchAdminStore();
  if ($('profilePage')) {
    setNavCounts();
    await openPatientProfile();
    return ok;
  }
  renderAll();
  if (!firstRenderDone) {
    firstRenderDone = true;
    playEntrance(document.querySelector('.admin-view:not([hidden])'));
  }
  return ok;
}

// One refresh at a time. A call that lands mid-refresh (Refresh pressed again, a
// live update, a saved form) waits for it and gets one more pass afterwards, so
// nothing it changed is missed and an older load never paints over a newer one.
// Resolves true when the last pass loaded everything.
let refreshRun = null;
let refreshAgain = false;
function refreshAll() {
  if (refreshRun) {
    refreshAgain = true;
    return refreshRun;
  }
  refreshRun = (async () => {
    try {
      let ok;
      do {
        refreshAgain = false;
        ok = await refreshOnce();
      } while (refreshAgain);
      return ok;
    } finally {
      refreshRun = null;
    }
  })();
  return refreshRun;
}

// The top bar's Refresh (and the R shortcut): the arrow turns while the data
// loads, and "refreshed" is only said when it worked; a failure leaves the
// banner, with Retry, instead.
async function refreshFromButton() {
  const btn = $('adminRefreshBtn');
  if (btn?.getAttribute('aria-busy') === 'true') return;
  const label = btn?.querySelector('.sr-only');
  btn?.setAttribute('aria-busy', 'true');
  if (label) label.textContent = 'Refreshing';
  try {
    if (await refreshAll()) showToast({ message: 'Dashboard refreshed.', tone: 'info', duration: 2200 });
  } catch (error) {
    console.error('[admin] refresh failed:', error);
    showToast({ message: 'Could not refresh the dashboard. Try again.', tone: 'error' });
  } finally {
    btn?.removeAttribute('aria-busy');
    if (label) label.textContent = 'Refresh';
  }
}

async function openPatientProfile() {
  const id = new URLSearchParams(location.search).get('id');
  const patient = adminStore.patients.find((p) => String(p.id) === id);
  const box = $('xProfile');
  if (!box) return;
  if (!patient) {
    box.textContent = '';
    box.removeAttribute('aria-busy');
    box.append(
      el('h1', { className: 'record-name', textContent: 'Patient not found' }),
      el('p', { className: 'record-missing', textContent: 'This record may have been removed, or your account cannot open it.' }),
      el('a', { className: 'btn btn-ghost', href: 'admin/index.html#patients', textContent: 'Back to Patients' })
    );
    return;
  }
  await renderPatientProfilePage({
    patient,
    store: adminStore,
    onRefresh: refreshAll,
    onAddWalkin: (p) => openRegisterWalkinDrawer(p),
  });
}

function wireLogout() {
  $('adminLogoutBtn')?.addEventListener('click', async () => {
    try {
      await signOut();
    } finally {
      location.href = ROUTES.home;
    }
  });
}

// A patient's record (admin/patient.html): its top bar links back into the
// dashboard, so only the account menu and the light / dark switch need wiring.
function wireRecordChrome() {
  wireProfileMenu();
  wireLogout();
}

// ---------- Wiring & Keyboard Shortcuts ('/', 'R', 'Q') ----------
function wireControls() {
  document.querySelectorAll('.desk-link').forEach((button) =>
    button.addEventListener('click', () => {
      showView(button.dataset.view);
      const heading = document.querySelector('#view-' + button.dataset.view + ' h2');
      if (heading) {
        heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
      }
    })
  );
  wireProfileMenu();
  initGooeyPill(document.querySelector('.desk-nav'), { item: '.desk-link', active: '[aria-current="page"]', attr: 'aria-current' });
  initGooeyPill($('apptStatusPills'), { item: '.appt-status-pill', active: '[aria-pressed="true"]', attr: 'aria-pressed' });
  document.querySelectorAll('.admin-shell .range-tabs').forEach((group) =>
    initGooeyPill(group, { item: 'button', active: '[aria-pressed="true"]', attr: 'aria-pressed' })
  );
  $('deskSearchBtn')?.addEventListener('click', () => {
    goToView('appointments');
    $('apptSearch')?.focus();
  });
  // Charts redraw on a filter, mode or series change: let them grow in again
  document.querySelector('.admin-main')?.addEventListener('click', (event) => {
    const trigger = event.target.closest('.range-tabs button, .ichart-series-btn');
    if (trigger) replayCharts(trigger.closest('.admin-view'));
  });

  // Top search: Enter jumps to Appointments filtered by the query
  const topSearch = $('topSearch');
  topSearch?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      topSearch.value = '';
      topSearch.blur();
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const apptSearch = $('apptSearch');
    if (apptSearch) {
      apptSearch.value = topSearch.value;
      apptSearch.dispatchEvent(new Event('input', { bubbles: true }));
    }
    goToView('appointments');
  });
  window.addEventListener('hashchange', () => showView(location.hash.slice(1)));
  showView(location.hash.slice(1));

  $('registerWalkinBtn')?.addEventListener('click', () => openRegisterWalkinDrawer());
  document.querySelectorAll('#view-overview [data-go]').forEach((button) =>
    button.addEventListener('click', () => goToView(button.dataset.go, button.dataset.filter))
  );
  $('boardSeenBtn')?.addEventListener('click', markBoardSeen);
  wireLogout();
  $('createBillBtn')?.addEventListener('click', () =>
    openCreateBillDrawer({ store: adminStore, onSaved: refreshAll })
  );
  $('addStockItemBtn')?.addEventListener('click', () => openStockItemDrawer({ onSaved: refreshAll }));
  $('billFilterStatus')?.addEventListener('change', () =>
    renderBillsView({ store: adminStore, onRefresh: refreshAll })
  );
  $('exportAnalyticsCsv')?.addEventListener('click', exportAnalyticsCsv);
  $('adminRefreshBtn')?.addEventListener('click', refreshFromButton);

  $('apptWalkinBtn')?.addEventListener('click', () => openRegisterWalkinDrawer());
  $('fltWhen')?.addEventListener('change', () => {
    apptLimit = 25;
    renderAppointments();
  });
  $('fltStatus')?.addEventListener('change', () => {
    apptLimit = 25;
    renderAppointments();
  });
  $('apptSearch')?.addEventListener('input', () => {
    apptLimit = 25;
    renderAppointments();
  });
  document.querySelectorAll('#apptStatusPills .appt-status-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const sel = $('fltStatus');
      if (sel) sel.value = pill.dataset.status ?? '';
      apptLimit = 25;
      renderAppointments();
    });
  });
  $('xPatSearch')?.addEventListener('input', renderPatients);
  $('stockSearch')?.addEventListener('input', renderStock);
  $('stockFilter')?.addEventListener('change', renderStock);

  $('apptLoadMore')?.addEventListener('click', () => {
    apptLimit += 25;
    renderAppointments();
  });
  $('patLoadMore')?.addEventListener('click', () => {
    patLimit += 25;
    renderPatients();
  });

  document.querySelectorAll('.sort-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.sort;
      apptSort = { key, dir: apptSort.key === key && apptSort.dir === 'desc' ? 'asc' : 'desc' };
      renderAppointments();
    });
  });

  $('apptSelectAll')?.addEventListener('change', (e) => {
    const statusFilter = $('fltStatus')?.value || '';
    const base = filterAppointmentsBase();
    const filtered = statusFilter ? base.filter((a) => a.status === statusFilter) : base;
    const pendingInView = filtered.filter((a) => a.status === 'pending');
    if (e.target.checked) {
      pendingInView.forEach((a) => selectedPendingIds.add(a.id));
    } else {
      pendingInView.forEach((a) => selectedPendingIds.delete(a.id));
    }
    renderAppointments();
    updateBulkBar();
  });

  $('bulkClearBtn')?.addEventListener('click', () => {
    selectedPendingIds.clear();
    if ($('apptSelectAll')) $('apptSelectAll').checked = false;
    renderAppointments();
    updateBulkBar();
  });

  $('bulkConfirmBtn')?.addEventListener('click', async () => {
    const ids = [...selectedPendingIds];
    if (!ids.length) return;
    selectedPendingIds.clear();
    updateBulkBar();
    const bulkRes = await supabase.rpc('admin_bulk_confirm_appointments', { p_appointment_ids: ids });
    let confirmedCount = ids.length;
    if (bulkRes.error) {
      const missingRpc = /schema cache|does not exist|Could not find the function|PGRST202/i.test(
        bulkRes.error.message || ''
      );
      if (!missingRpc) {
        showToast({ message: bulkRes.error.message || 'Could not confirm selected visits.', tone: 'error' });
        await refreshAll();
        return;
      }
      const results = await Promise.allSettled(ids.map((id) => commitAppointmentStatus(id, 'confirmed')));
      confirmedCount = results.filter((r) => r.status === 'fulfilled').length;
    } else if (Array.isArray(bulkRes.data)) {
      confirmedCount = bulkRes.data.filter((r) => r.success || r.outcome === 'confirmed').length;
    }
    showToast({
      message: `Confirmed ${confirmedCount} of ${ids.length} pending visit${ids.length === 1 ? '' : 's'}.`,
      tone: confirmedCount > 0 ? 'success' : 'warning',
    });
    await refreshAll();
  });

  document.querySelectorAll('#unitSeg button').forEach((b) =>
    b.addEventListener('click', () => {
      analyticsUnit = b.dataset.unit;
      document.querySelectorAll('#unitSeg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderAnalytics();
    })
  );

  document.querySelectorAll('#analyticsChartMode button').forEach((b) =>
    b.addEventListener('click', () => {
      analyticsChartMode = b.dataset.mode || 'area';
      document.querySelectorAll('#analyticsChartMode button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderAnalytics();
    })
  );

  document.querySelectorAll('#revUnitSeg button').forEach((b) =>
    b.addEventListener('click', () => {
      revUnit = b.dataset.unit;
      document.querySelectorAll('#revUnitSeg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderRevenue();
    })
  );

  document.querySelectorAll('#revChartMode button').forEach((b) =>
    b.addEventListener('click', () => {
      revChartMode = b.dataset.mode || 'area';
      document.querySelectorAll('#revChartMode button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderRevenue();
    })
  );

  $('revSearch')?.addEventListener('input', renderRevenue);
  $('revStatusFilter')?.addEventListener('change', renderRevenue);
  $('revCreateBillBtn')?.addEventListener('click', () =>
    openCreateBillDrawer({ store: adminStore, onSaved: refreshAll })
  );
  $('exportRevenueCsv')?.addEventListener('click', exportRevenueCsv);

  // Power-user keyboard shortcuts: / to search, R to refresh, Q to toggle Robi
  document.addEventListener('keydown', (event) => {
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (event.key === '/') {
      event.preventDefault();
      const local = !$('view-patients')?.hidden
        ? $('xPatSearch')
        : !$('view-appointments')?.hidden
        ? $('apptSearch')
        : !$('view-stock')?.hidden
        ? $('stockSearch')
        : null;
      const search = local && local.offsetParent !== null ? local : $('topSearch');
      if (search && search.offsetParent !== null) {
        search.focus();
      } else {
        showView('appointments');
        $('apptSearch')?.focus();
      }
    } else if (event.key.toLowerCase() === 'n') {
      event.preventDefault();
      openRegisterWalkinDrawer();
    } else if (event.key.toLowerCase() === 'r') {
      event.preventDefault();
      refreshFromButton();
    } else if (event.key.toLowerCase() === 'q') {
      event.preventDefault();
      robiApi?.toggleDrawer();
    }
  });

  // Tables that must scroll sideways get an edge shadow on their pinned actions column
  if (typeof ResizeObserver === 'function') {
    const wraps = document.querySelectorAll('#dashboard .table-wrap');
    const markScrollable = () => wraps.forEach((w) => w.classList.toggle('is-scrollable', w.scrollWidth > w.clientWidth + 1));
    const tableObserver = new ResizeObserver(markScrollable);
    wraps.forEach((w) => {
      tableObserver.observe(w);
      const table = w.querySelector('table');
      if (table) tableObserver.observe(table);
    });
  }

  // Robi is mounted site-wide; the dashboard lends it live data.
  robiApi = attachStaffWorkspace({ getStore: getAdminStore, onNavigate: showView, onRefresh: refreshAll });
  robiApi.setLauncherHidden($('view-overview')?.hidden === false);
  wireRobiCard();

  // Refresh walk-in wait timers every 60s and tear down on pagehide
  const walkinTimer = setInterval(() => {
    if (!$('view-overview')?.hidden) renderOverview();
  }, 60000);
  window.addEventListener('pagehide', () => clearInterval(walkinTimer), { once: true });
}

// ---------- Staff Gate & Boot ----------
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
  const fullName = String(me.full_name || '').trim();
  adminFirstName = fullName.split(/\s+/)[0] || '';
  if ($('adminName')) $('adminName').textContent = fullName || 'Staff';
  if ($('adminAvatar')) {
    const initials = fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
    $('adminAvatar').textContent = initials || 'DC';
  }

  if ($('dashboard')) wireControls();
  else if ($('profilePage')) wireRecordChrome();
  await refreshAll();

  subscribeAdminWorkspace({
    onAppointments: refreshAll,
    onInquiries: refreshAll,
    onInventory: refreshAll,
    onEmailOutbox: refreshAll,
  });

  return true;
})();

async function retryAppointmentEmail(outboxRow) {
  if (!outboxRow?.id) return;
  const session = await getSession().catch(() => null);
  let sentViaFn = false;
  if (session?.access_token) {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/send-appointment-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ outboxId: outboxRow.id, forceImmediate: true }),
      });
      if (res.ok) {
        const body = await res.json().catch(() => null);
        sentViaFn = Boolean(body?.ok && Number(body.processedCount ?? 0) > 0);
      }
    } catch {
      sentViaFn = false;
    }
  }
  if (!sentViaFn) {
    await supabase
      .from('email_outbox')
      .update({
        status: 'queued',
        attempts: 0,
        last_error: null,
        scheduled_for: new Date().toISOString(),
      })
      .eq('id', outboxRow.id);
  }
  showToast({
    message: sentViaFn
      ? 'Email dispatch retried immediately.'
      : 'Email requeued for delivery.',
    tone: 'info',
  });
  await refreshAll();
}
