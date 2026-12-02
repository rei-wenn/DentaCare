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
  buildAnalyticsCsv,
  buildRevenueCsv,
} from './admin-analytics.js';
import {
  manilaDate,
  dailyCollected,
  billedOn,
  chairTime,
  initials,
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

// View state: filters, pagination, analytics & revenue filters
const APPT_PAGE_SIZE = 50;
let apptStatusFilter = '';
let apptPage = 1;
const PAT_PAGE_SIZE = 25;
let patPage = 1;
let patFilter = '';
let patSort = 'name';
const BILL_PAGE_SIZE = 20;
let billStatusFilter = '';
let billSort = 'newest';
let billPage = 1;
const STOCK_PAGE_SIZE = 20;
let stockStatusFilter = '';
let stockSort = 'alerts';
let stockPage = 1;
const INQ_PAGE_SIZE = 15;
let inqStatusFilter = '';
let inqSort = 'newest';
let inqPage = 1;
let inqSelectedId = null;
let analyticsUnit = 'month';
let analyticsChartMode = 'area';
const REV_PAGE_SIZE = 15;
let revUnit = 'month';
let revChartMode = 'area';
let revPage = 1;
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
function openConfirmDialog({ title, message, confirmLabel = 'Confirm', showReason = false, tone = 'danger', onConfirm }) {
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
  okBtn.className = tone === 'primary' ? 'btn btn-solid' : 'btn btn-danger';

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
  // Strictly appointments scheduled on today's Manila calendar date
  const rows = adminStore.appts
    .filter((a) => (a.starts_at ? manilaDate(a.starts_at) === todayIso : a.date === todayIso))
    .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
  if (rows.length || adminStore.appts.length) return rows;
  // Read-only fallback when only the schedule RPC answered (still filtered to today in Manila)
  return adminStore.today
    .filter((t) => !t.starts_at || manilaDate(t.starts_at) === todayIso)
    .map((t, i) => ({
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

/**
 * Wait label for an active walk-in on today's board.
 * Only counts time elapsed TODAY in Manila — never uses a created_at from a prior day
 * (which produced bogus multi-day wait numbers like "Waiting 9972 min").
 */
function walkinWaitLabel(a, todayIso, nowMs) {
  const startMs = a.starts_at ? new Date(a.starts_at).getTime() : NaN;
  const createdMs = a.created_at ? new Date(a.created_at).getTime() : NaN;
  const createdToday = Boolean(a.created_at && manilaDate(a.created_at) === todayIso && !Number.isNaN(createdMs));

  let sinceMs = NaN;
  if (createdToday && createdMs <= nowMs) {
    sinceMs = createdMs;
  } else if (!Number.isNaN(startMs) && startMs <= nowMs) {
    sinceMs = startMs;
  }
  if (Number.isNaN(sinceMs)) return '';

  const mins = Math.max(0, Math.round((nowMs - sinceMs) / 60000));
  if (mins < 1) return 'Just arrived';
  if (mins < 60) return `Waiting ${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `Waiting ${hrs}h ${rem}m` : `Waiting ${hrs}h`;
}

function boardAction(a, nowMs) {
  if (a.readOnly) return null;
  const startMs = new Date(a.starts_at).getTime();
  const durationMs = Number(a.duration || 30) * 60000;
  if (a.status === 'pending') {
    if (!Number.isNaN(startMs) && startMs + durationMs <= nowMs) {
      return { label: 'Cancel', next: 'cancelled', tone: 'warn' };
    }
    return { label: 'Confirm', next: 'confirmed', tone: 'primary' };
  }
  if (a.status === 'confirmed') {
    if (!Number.isNaN(startMs) && startMs <= nowMs) {
      return { label: 'Complete', next: 'completed', tone: 'primary' };
    }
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
  const todayIso = todayInManila();
  const done = rows.filter((a) => a.status === 'completed').length;
  const open = rows.filter((a) => a.status === 'pending' || a.status === 'confirmed').length;
  const plannable = done + open;

  // Compute collected today strictly from payments recorded today in Manila time,
  // matching the "Today" bar in #snapChart. Fall back to stats RPC only if payments didn't load.
  const todayCollectedEntry = dailyCollected(adminStore, todayIso).find((d) => d.isToday);
  const collectedToday = adminStore.payments.length
    ? (todayCollectedEntry?.value ?? 0)
    : (s?.revenue_today ?? 0);

  setNum('heroRevenue', peso(collectedToday));
  setNum('snapBilled', peso(billedOn(adminStore, todayIso)));
  const heroDone = $('heroDone');
  if (heroDone) heroDone.textContent = `${done} of ${plannable}`;
  renderDayMarks(done, plannable);
  const sub = $('dayProgressSub');
  if (sub) sub.textContent = open ? `${open} still on today's board` : plannable ? 'Today’s board is clear' : 'No visits scheduled today';

  const greeting = $('overviewGreeting');
  if (greeting) greeting.textContent = greetingFor() + (adminFirstName ? `, ${adminFirstName}` : '');
}

/** The desk's figures: the 7-day takings strip and today's chair time. */
let deskDrawnFor = null;
function renderDesk() {
  const todayIso = todayInManila();
  // Chair time moves with the clock; the takings strip only changes when data reloads.
  renderChairs($('chairSplit'), $('dentistList'), chairTime(adminStore, todayIso), $('chairsHours'));
  if (deskDrawnFor === adminStore.loadedAt) return;
  deskDrawnFor = adminStore.loadedAt;
  renderSnapChart($('snapChart'), dailyCollected(adminStore, todayIso));
}

function renderOverview() {
  const s = adminStore.stats;
  const todayIso = todayInManila();
  const nowMs = Date.now();
  const rows = todaysBoardRows();

  // Strictly today's visit counts (single source of truth from todaysBoardRows)
  const activeRows = rows.filter((a) => a.status === 'pending' || a.status === 'confirmed');
  const pendingToday = rows.filter((a) => a.status === 'pending').length;
  const confirmedToday = rows.filter((a) => a.status === 'confirmed').length;
  const completedToday = rows.filter((a) => a.status === 'completed').length;
  const cancelledToday = rows.filter((a) => a.status === 'cancelled' || a.status === 'no_show').length;
  const waitingWalkins = activeRows.filter((a) => a.type === 'walk-in');
  const doneCount = completedToday + cancelledToday;
  const hasOpenRows = doneCount < rows.length;

  // Actionable queues across the clinic
  const pendingCount = adminStore.appts.filter((a) => a.status === 'pending' && (a.starts_at ? manilaDate(a.starts_at) >= todayIso : a.date >= todayIso)).length;
  const pendingFinal = s?.pending ?? pendingCount;
  const unpaid = adminStore.bills.filter((b) => b.status === 'unpaid' || b.status === 'partial');
  const outstanding = unpaid.reduce((sum, b) => sum + Number(b.balance || 0), 0);
  const flagged = adminStore.stock
    .map((i) => ({ ...i, alert: itemAlertState(i, todayIso) }))
    .filter((i) => i.alert);

  setNum('stPending', pendingFinal);
  setNum('needWalkinsNum', waitingWalkins.length);
  setNum('stUnpaid', s?.outstanding_bills ?? s?.unpaid_bills ?? unpaid.length);
  setNum('stOutstanding', peso(s?.outstanding_amount ?? outstanding));
  setNum('stLowStock', flagged.length);

  const confirmSub = $('needConfirmSub');
  if (confirmSub) confirmSub.textContent = pendingFinal > 0 ? 'Pending bookings' : 'All confirmed';
  const walkinSub = $('needWalkinsSub');
  if (walkinSub) walkinSub.textContent = waitingWalkins.length > 0 ? 'Active in queue' : 'No walk-ins waiting';
  const stockSub = $('needStockSub');
  if (stockSub) stockSub.textContent = flagged.length > 0 ? 'Low or expiring' : 'All stocked';

  const flag = (id, on) => $(id)?.classList.toggle('glance-item--on', Boolean(on));
  flag('needConfirm', Number(pendingFinal) > 0);
  flag('needWalkins', waitingWalkins.length > 0);
  // Unpaid bills are a standing ledger, not today's queue: the figure stays neutral.
  flag('needBills', false);
  flag('needStock', flagged.length > 0);
  renderTodayPulse(rows, s);

  // Today's visits summary pills — mutually exclusive counts so totals always add up cleanly
  const boardSummary = $('boardSummary');
  if (boardSummary) {
    boardSummary.textContent = '';
    const chips = [];
    if (pendingToday) {
      chips.push({ label: `${pendingToday} pending`, tone: 'due' });
    }
    if (confirmedToday) {
      chips.push({ label: `${confirmedToday} confirmed`, tone: 'active' });
    }
    if (completedToday) {
      chips.push({ label: `${completedToday} completed`, tone: 'done' });
    }
    if (cancelledToday) {
      chips.push({ label: `${cancelledToday} cancelled`, tone: 'muted' });
    }
    if (!chips.length) {
      chips.push({ label: 'No visits today', tone: 'muted' });
    }
    chips.forEach((c) => {
      boardSummary.append(el('span', { className: `board-chip board-chip--${c.tone} num`, textContent: c.label }));
    });

    if (doneCount && hasOpenRows) {
      const chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chev.setAttribute('viewBox', '0 0 24 24');
      chev.setAttribute('fill', 'none');
      chev.setAttribute('stroke', 'currentColor');
      chev.setAttribute('stroke-width', '2');
      chev.setAttribute('stroke-linecap', 'round');
      chev.setAttribute('stroke-linejoin', 'round');
      chev.setAttribute('aria-hidden', 'true');
      const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      poly.setAttribute('points', '6 9 12 15 18 9');
      chev.append(poly);

      const toggle = el(
        'button',
        {
          type: 'button',
          className: 'board-fold-btn',
          ariaExpanded: String(boardShowDone),
        },
        el('span', {
          textContent: boardShowDone
            ? `Hide ${doneCount} finished`
            : `Show ${doneCount} finished`,
        }),
        chev
      );
      toggle.addEventListener('click', () => {
        boardShowDone = !boardShowDone;
        renderOverview();
      });
      boardSummary.append(toggle);
    }
  }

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
      todayBody.append(el('li', { className: 'empty-line', textContent: 'No appointments or walk-ins scheduled for today yet.' }));
    }

    let changedCount = 0;
    let nextUpMarked = false;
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
      const isPastSlot = !Number.isNaN(startMs) && startMs + duration <= nowMs;
      const isOverdue = a.status === 'pending' && isPastSlot;
      const inChair = a.status === 'confirmed' && startMs <= nowMs && nowMs < startMs + duration;
      const isNextUp = !nextUpMarked && !inChair && startMs > nowMs && (a.status === 'confirmed' || a.status === 'pending');
      if (isNextUp) nextUpMarked = true;
      const action = boardAction(a, nowMs);
      const isWalkinWaiting = a.type === 'walk-in' && (a.status === 'pending' || a.status === 'confirmed');
      const waitText = isWalkinWaiting ? walkinWaitLabel(a, todayIso, nowMs) : '';
      // Amber is reserved for what needs staff soon: waiting walk-ins who have arrived,
      // overdue pending visits, visits due to complete, and unconfirmed bookings starting within 3 hours.
      const soon = startMs - nowMs <= 3 * 60 * 60000;
      const needsYou = Boolean(waitText) || isOverdue || (Boolean(action) && (action.next === 'completed' || soon));
      const isDone = ['completed', 'cancelled', 'no_show'].includes(a.status);
      const isHiddenDone = isDone && !boardShowDone && hasOpenRows;

      // Only flag New/Changed on visible rows so folded finished visits stay collapsed cleanly
      const change = isHiddenDone ? '' : !(a.id in seen) ? 'New' : seen[a.id] !== a.status ? 'Changed' : '';
      if (change) changedCount += 1;

      if (inChair) li.classList.add('visit--now');
      if (needsYou) li.classList.add('visit--needs');
      if (change) li.classList.add('visit--changed');
      if (isDone) {
        li.classList.add('visit--done');
        if (isHiddenDone) li.hidden = true;
      }

      const apptRecord = a.readOnly ? null : adminStore.appts.find((x) => x.id === a.id);
      if (apptRecord) {
        li.classList.add('visit--clickable');
        li.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          openAppointmentDetailsDrawer(apptRecord);
        });
      }

      const nameLine = el('p', { className: 'visit-name' }, el('span', { className: 'board-name', textContent: a.name }));
      if (isOverdue) nameLine.append(el('span', { className: 'overdue-tag', textContent: 'Overdue' }));
      if (inChair) nameLine.append(el('span', { className: 'chair-tag', textContent: 'In the chair' }));
      if (isNextUp) nameLine.append(el('span', { className: 'next-up-badge', textContent: 'Next' }));
      if (a.type === 'walk-in') {
        nameLine.append(el('span', { className: 'walkin-tag', textContent: a.priority === 'urgent' ? 'Walk-in · urgent' : 'Walk-in' }));
        if (waitText) nameLine.append(el('span', { className: 'wait-pill', textContent: waitText }));
      }
      if (change) {
        const ack = el('button', { type: 'button', className: 'change-tag', textContent: change });
        ack.setAttribute('aria-label', `${change}: ${a.name}. Mark as seen`);
        ack.addEventListener('click', (e) => {
          e.stopPropagation();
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
        const toneClass = action.tone === 'warn' ? 'row-action row-action--warn' : 'row-action row-action--primary';
        const btn = el('button', { type: 'button', className: toneClass, textContent: action.label });
        btn.setAttribute('aria-label', `${action.label} ${a.name}'s ${a.time} visit`);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!apptRecord) return;
          // Your own change is already seen; record it before the board re-renders.
          const map = readSeen() || {};
          map[a.id] = action.next;
          writeSeen(map);
          transitionWithUndo(apptRecord, action.next);
        });
        act.append(btn);
      } else if (apptRecord) {
        const btn = el('button', { type: 'button', className: 'row-action row-action--subtle', textContent: 'Details' });
        btn.setAttribute('aria-label', `View details for ${a.name}'s ${a.time} visit`);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          openAppointmentDetailsDrawer(apptRecord);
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
    if (name === 'appointments') {
      apptStatusFilter = filter;
      apptPage = 1;
      renderAppointments();
    } else if (name === 'bills') {
      billStatusFilter = filter;
      billPage = 1;
      renderBills();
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
      width: '34rem',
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
    el(
      'div',
      { className: 'modal-form-grid' },
      el('label', { textContent: 'Patient name' }, nameIn),
      el('label', { textContent: 'Age' }, ageIn),
      el('label', { textContent: 'Contact number' }, contactIn),
      el('label', { textContent: 'Priority' }, prioritySel),
      el('label', { textContent: 'Dentist' }, dentistSel),
      el('label', { textContent: 'Service' }, serviceSel),
      el('label', { className: 'modal-field--full', textContent: 'Notes' }, notesIn)
    ),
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
  // Older DB trigger (pre-20261127) only allows no_show from confirmed; step pending -> confirmed -> no_show.
  if (error && nextStatus === 'no_show' && /pending\s*->\s*no_show/i.test(error.message || '')) {
    await commitAppointmentStatus(id, 'confirmed', reason, undo);
    await commitAppointmentStatus(id, 'no_show', reason, undo);
    return;
  }
  if (error) throw error;
}

function transitionWithUndo(appt, nextStatus) {
  const prevStatus = appt.status;
  appt.status = nextStatus;
  renderOverview();
  renderAppointments();
  updateNavCounts();

  showToast({
    message: `Marked ${STATUS_LABEL[nextStatus]} for ${appt.name} — Email queued`,
    tone: 'success',
    duration: 5000,
    actionLabel: 'Undo',
    onUndo: () => {
      appt.status = prevStatus;
      renderOverview();
      renderAppointments();
      updateNavCounts();
      announce(`Reverted ${appt.name}'s appointment back to ${STATUS_LABEL[prevStatus]}.`);
    },
    onCommit: async () => {
      try {
        await commitAppointmentStatus(appt.id, nextStatus);
        announce(`${appt.name}'s appointment is now ${STATUS_LABEL[nextStatus]}.`);
        await refreshAll();
      } catch (err) {
        console.error('[admin] appointment status update failed:', err);
        appt.status = prevStatus;
        renderOverview();
        renderAppointments();
        updateNavCounts();
        const detail = err?.message ? ` (${err.message})` : '';
        showToast({ message: `Could not update ${appt.name}'s appointment.${detail}`, tone: 'error' });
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

// ---------- Appointments Table (Pagination, Overflow Menu, Email Visibility) ----------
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
      width: '34rem',
    });
  }

  const head = el('div', { className: 'appt-detail-head' }, statusPill(a.status));
  if (a.type === 'walk-in') {
    head.append(el('span', { className: 'walkin-tag', textContent: a.priority === 'urgent' ? 'Walk-in · urgent' : 'Walk-in' }));
  }

  const fact = (label, value, wide = false) =>
    el('div', { className: wide ? 'is-wide' : '' }, el('dt', { textContent: label }), el('dd', {}, value));

  const patientVal = a.patient
    ? el('a', { className: 'link-btn', href: `admin/patient.html?id=${encodeURIComponent(a.patient)}`, textContent: `${a.name} →` })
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
    const startMs = a.starts_at ? new Date(a.starts_at).getTime() : NaN;
    const isPastSlot = !Number.isNaN(startMs) && startMs + Number(a.duration || 30) * 60000 <= Date.now();
    if (isPastSlot) {
      footer.push(
        el('button', {
          type: 'button',
          className: 'btn btn-ghost',
          textContent: 'Mark no-show',
          onclick: () => {
            apptDetailDrawer.close();
            transitionWithUndo(a, 'no_show');
          },
        })
      );
    }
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

function filterAppointmentsBase() {
  const dateFilter = $('fltDate')?.value || '';
  const query = ($('apptSearch')?.value || '').trim().toLowerCase();

  return adminStore.appts.filter((a) => {
    if (dateFilter && a.date !== dateFilter) return false;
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

  const statusFilter = apptStatusFilter;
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

  const parseTs = (iso) => {
    const t = Date.parse(iso || '');
    return Number.isFinite(t) ? t : 0;
  };
  list.sort((a, b) => {
    const cmp = parseTs(b.starts_at) - parseTs(a.starts_at);
    return cmp !== 0 ? cmp : parseTs(b.created_at) - parseTs(a.created_at);
  });

  const totalPages = Math.max(1, Math.ceil(list.length / APPT_PAGE_SIZE));
  if (apptPage > totalPages) apptPage = totalPages;
  if (apptPage < 1) apptPage = 1;
  const startIdx = (apptPage - 1) * APPT_PAGE_SIZE;
  const visible = list.slice(startIdx, startIdx + APPT_PAGE_SIZE);

  const pageInfo = $('apptPageInfo');
  const pagerControls = $('apptPagerControls');
  const pageNum = $('apptPageNum');
  const prevBtn = $('apptPrevPage');
  const nextBtn = $('apptNextPage');
  if (pageInfo) {
    pageInfo.textContent = list.length
      ? `Showing ${startIdx + 1}–${startIdx + visible.length} of ${list.length} appointments`
      : 'Showing 0 appointments';
  }
  if (pagerControls) pagerControls.hidden = list.length === 0;
  if (pageNum) pageNum.textContent = `Page ${apptPage} of ${totalPages}`;
  if (prevBtn) prevBtn.disabled = apptPage <= 1;
  if (nextBtn) nextBtn.disabled = apptPage >= totalPages;

  body.textContent = '';
  if (!visible.length) {
    body.append(el('tr', {}, el('td', { colSpan: 6, className: 'empty-line', textContent: 'No appointments found.' })));
    return;
  }

  visible.forEach((a) => {
    const tr = el('tr');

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

    // Contextual primary action + overflow menu only when extra actions exist
    const actions = el('div', { className: 'row-actions' });
    const hasDetailsPrimary = a.status !== 'pending' && a.status !== 'confirmed';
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
          className: 'row-action row-action--muted',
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

    if (!hasDetailsPrimary) {
      addMenuItem('View details', () => openAppointmentDetailsDrawer(a));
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

    if (pop.childElementCount > 0) {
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
    }

    const who = a.patient
      ? el('a', { className: 'cell-main patient-inline-link', href: `admin/patient.html?id=${encodeURIComponent(a.patient)}`, textContent: a.name })
      : el('span', { className: 'cell-main', textContent: a.name });
    const walkinMeta = [a.age != null ? `${a.age} yrs` : '', a.walk_in_contact].filter(Boolean).join(' · ');
    const whoParts = [who];
    if (a.type === 'walk-in') {
      whoParts.push(el('span', { className: 'walkin-tag', textContent: a.priority === 'urgent' ? 'Walk-in · urgent' : 'Walk-in' }));
      if (walkinMeta) whoParts.push(el('span', { className: 'cell-sub', textContent: walkinMeta }));
    }

    tr.append(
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

// ---------- Patients Directory (Filters, Sort & Pagination) ----------
function renderPatients() {
  const body = $('xPatBody');
  if (!body) return;

  const today = todayInManila();
  const CLOSED = new Set(['completed', 'cancelled', 'no_show']);

  // Pre-index visits and balances per patient for O(N) rendering
  const apptsByPat = new Map();
  for (const a of adminStore.appts) {
    if (!a.patient || a.status === 'cancelled') continue;
    let bucket = apptsByPat.get(a.patient);
    if (!bucket) {
      bucket = [];
      apptsByPat.set(a.patient, bucket);
    }
    bucket.push(a);
  }
  const balByPat = new Map();
  for (const b of adminStore.bills) {
    if (!b.patient_id) continue;
    const key = String(b.patient_id);
    balByPat.set(key, (balByPat.get(key) || 0) + Number(b.balance ?? 0));
  }

  const enriched = adminStore.patients.map((p) => {
    const visits = apptsByPat.get(p.id) || [];
    const sorted = [...visits].sort((a, b) => String(b.starts_at || '').localeCompare(String(a.starts_at || '')));
    const nextVisit = sorted.filter((a) => a.date >= today && !CLOSED.has(a.status)).at(-1) || null;
    const lastVisit = sorted.find((a) => a.date < today || a.status === 'completed') || sorted[0] || null;
    const balance = balByPat.get(String(p.id)) || 0;
    return {
      ...p,
      visitCount: visits.length,
      nextVisit,
      lastVisit,
      balance,
    };
  });

  // Update segment filter counts across the full directory
  const setCount = (id, n) => {
    const node = $(id);
    if (node) node.textContent = String(n);
  };
  setCount('patCountAll', enriched.length);
  setCount('patCountUpcoming', enriched.filter((p) => Boolean(p.nextVisit)).length);
  setCount('patCountBalance', enriched.filter((p) => p.balance > 0).length);
  setCount('patCountNone', enriched.filter((p) => p.visitCount === 0).length);

  document.querySelectorAll('#patFilterPills .appt-status-pill').forEach((pill) => {
    pill.setAttribute('aria-pressed', String((pill.dataset.filter ?? '') === patFilter));
  });

  const q = ($('xPatSearch')?.value || '').trim().toLowerCase();
  const filtered = enriched.filter((p) => {
    if (patFilter === 'upcoming' && !p.nextVisit) return false;
    if (patFilter === 'balance' && p.balance <= 0) return false;
    if (patFilter === 'none' && p.visitCount > 0) return false;
    if (q) {
      const hay = `${p.name} ${p.email} ${p.phone}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (patSort === 'visits') return b.visitCount - a.visitCount || a.name.localeCompare(b.name);
    if (patSort === 'balance') return b.balance - a.balance || a.name.localeCompare(b.name);
    if (patSort === 'newest') return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    return a.name.localeCompare(b.name);
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAT_PAGE_SIZE));
  if (patPage > totalPages) patPage = totalPages;
  if (patPage < 1) patPage = 1;
  const startIdx = (patPage - 1) * PAT_PAGE_SIZE;
  const visible = filtered.slice(startIdx, startIdx + PAT_PAGE_SIZE);

  const info = $('patPageInfo');
  const pagerControls = $('patPagerControls');
  const pageNum = $('patPageNum');
  const prevBtn = $('patPrevPage');
  const nextBtn = $('patNextPage');

  if (info) {
    info.textContent = filtered.length
      ? `Showing ${startIdx + 1}–${startIdx + visible.length} of ${filtered.length} patient${filtered.length === 1 ? '' : 's'}`
      : '0 patients';
  }
  if (pagerControls) pagerControls.hidden = filtered.length === 0;
  if (pageNum) pageNum.textContent = `Page ${patPage} of ${totalPages}`;
  if (prevBtn) prevBtn.disabled = patPage <= 1;
  if (nextBtn) nextBtn.disabled = patPage >= totalPages;

  body.textContent = '';
  if (!visible.length) {
    const emptyMsg = q || patFilter
      ? 'No patients match the current filter.'
      : 'No patient records yet.';
    body.append(el('tr', {}, el('td', { colSpan: 6, className: 'empty-line', textContent: emptyMsg })));
    return;
  }

  visible.forEach((p) => {
    const href = `admin/patient.html?id=${encodeURIComponent(p.id)}`;
    const contactText = p.phone || 'No phone on file';

    const nameCell = el(
      'div',
      { className: 'pat-cell' },
      el('span', { className: 'desk-initials pat-avatar', textContent: initials(p.name), ariaHidden: 'true' }),
      el(
        'div',
        { className: 'pat-cell-info' },
        el('a', { className: 'pat-name-link', href, textContent: p.name }),
        el('span', { className: 'pat-sub num', textContent: contactText })
      )
    );

    let visitTag;
    if (p.nextVisit) {
      visitTag = el('span', {
        className: 'pat-visit-tag pat-visit-tag--next num',
        textContent: `Next · ${fmtDate(p.nextVisit.date)}`,
        title: `${p.nextVisit.service} with ${p.nextVisit.dentist}`,
      });
    } else if (p.lastVisit) {
      visitTag = el('span', {
        className: 'pat-visit-tag pat-visit-tag--last num',
        textContent: `Last · ${fmtDate(p.lastVisit.date)}`,
        title: `${p.lastVisit.service}`,
      });
    } else {
      visitTag = el('span', { className: 'pat-visit-tag pat-visit-tag--none', textContent: 'No visits' });
    }

    const balanceNode =
      p.balance > 0
        ? el('span', { className: 'pat-balance pat-balance--due num', textContent: peso(p.balance) })
        : el('span', { className: 'pat-balance pat-balance--clear', textContent: 'Settled' });

    body.append(
      el(
        'tr',
        {},
        cell(nameCell),
        el('td', { className: 'num', textContent: p.age != null ? String(p.age) : '—' }),
        cell(visitTag),
        el('td', { className: 'num', textContent: String(p.visitCount) }),
        cell(balanceNode),
        cell(
          el('a', {
            className: 'row-action row-action--primary',
            href,
            textContent: 'Open record',
          })
        )
      )
    );
  });
}

// ---------- Inquiries Inbox (Filters, Master-Detail Reader & Pagination) ----------
function inqIcon(paths, cls = 'inq-icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (cls) svg.setAttribute('class', cls);
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

function renderInquiries() {
  const host = $('inqList');
  const reader = $('inqReader');
  if (!host) return;

  const all = adminStore.inquiries || [];
  const newCount = all.filter((q) => q.status === 'new').length;
  const repliedCount = all.filter((q) => q.status !== 'new').length;

  const setCount = (id, n) => {
    const node = $(id);
    if (node) node.textContent = String(n);
  };
  setCount('inqCountAll', all.length);
  setCount('inqCountNew', newCount);
  setCount('inqCountReplied', repliedCount);

  const summaryNote = $('inqSummaryNote');
  if (summaryNote) {
    summaryNote.textContent = !all.length
      ? ''
      : newCount > 0
        ? `${newCount} awaiting reply`
        : 'All caught up';
  }

  document.querySelectorAll('#inqStatusPills .appt-status-pill').forEach((pill) => {
    pill.setAttribute('aria-pressed', String((pill.dataset.status ?? '') === inqStatusFilter));
  });

  const qStr = ($('inqSearch')?.value || '').trim().toLowerCase();
  const filtered = all.filter((item) => {
    if (inqStatusFilter === 'new' && item.status !== 'new') return false;
    if (inqStatusFilter === 'replied' && item.status === 'new') return false;
    if (qStr) {
      const hay = `${item.name} ${item.email} ${item.phone} ${item.subject} ${item.message}`.toLowerCase();
      if (!hay.includes(qStr)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (inqSort === 'oldest') return String(a.date || '').localeCompare(String(b.date || ''));
    if (inqSort === 'unread') {
      const aNew = a.status === 'new' ? 0 : 1;
      const bNew = b.status === 'new' ? 0 : 1;
      if (aNew !== bNew) return aNew - bNew;
    }
    return String(b.date || '').localeCompare(String(a.date || ''));
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / INQ_PAGE_SIZE));
  if (inqPage > totalPages) inqPage = totalPages;
  if (inqPage < 1) inqPage = 1;
  const startIdx = (inqPage - 1) * INQ_PAGE_SIZE;
  const visible = filtered.slice(startIdx, startIdx + INQ_PAGE_SIZE);

  const info = $('inqPageInfo');
  const pagerControls = $('inqPagerControls');
  const pageNum = $('inqPageNum');
  const prevBtn = $('inqPrevPage');
  const nextBtn = $('inqNextPage');

  if (info) {
    info.textContent = filtered.length
      ? `Showing ${startIdx + 1}–${startIdx + visible.length} of ${filtered.length} inquir${filtered.length === 1 ? 'y' : 'ies'}`
      : '0 inquiries';
  }
  if (pagerControls) pagerControls.hidden = filtered.length === 0;
  if (pageNum) pageNum.textContent = `Page ${inqPage} of ${totalPages}`;
  if (prevBtn) prevBtn.disabled = inqPage <= 1;
  if (nextBtn) nextBtn.disabled = inqPage >= totalPages;

  host.textContent = '';
  if (!visible.length) {
    const emptyTitle = qStr || inqStatusFilter ? 'No matching inquiries' : 'No inquiries yet';
    const emptySub = qStr || inqStatusFilter
      ? 'Try clearing your search or switching the status filter.'
      : 'Messages sent through the clinic contact form will appear here.';
    host.append(
      el(
        'div',
        { className: 'inq-empty' },
        el('p', { className: 'inq-empty-title', textContent: emptyTitle }),
        el('p', { className: 'inq-empty-sub', textContent: emptySub })
      )
    );
    if (reader) {
      reader.replaceChildren(
        el(
          'div',
          { className: 'inq-reader-empty' },
          el('p', { className: 'inq-empty-title', textContent: 'Select a message to read' }),
          el('p', { className: 'inq-empty-sub', textContent: 'Patient contact details and reply actions will open here.' })
        )
      );
    }
    return;
  }

  // Keep current selection if still visible; otherwise default to first visible message
  if (!visible.some((q) => String(q.id) === String(inqSelectedId))) {
    inqSelectedId = visible[0].id;
  }
  const active = visible.find((q) => String(q.id) === String(inqSelectedId)) || visible[0];

  visible.forEach((q) => {
    const isNew = q.status === 'new';
    const isSelected = String(q.id) === String(active.id);
    const preview = String(q.message || '').replace(/\s+/g, ' ').trim();
    const rowBtn = el(
      'button',
      {
        type: 'button',
        className: `inq-row${isNew ? ' is-unread' : ''}${isSelected ? ' is-selected' : ''}`,
        onclick: () => {
          inqSelectedId = q.id;
          renderInquiries();
          if (window.innerWidth <= 900 && reader) {
            reader.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        },
      },
      el('span', { className: `desk-initials inq-avatar${isNew ? ' inq-avatar--new' : ''}`, textContent: initials(q.name), ariaHidden: 'true' }),
      el(
        'div',
        { className: 'inq-row-body' },
        el(
          'div',
          { className: 'inq-row-top' },
          el('span', { className: 'inq-row-name', textContent: q.name }),
          el('time', { className: 'inq-row-date num', dateTime: q.date, textContent: fmtDate(q.date) })
        ),
        el('p', { className: 'inq-row-subject', textContent: q.subject || 'General inquiry' }),
        el('p', { className: 'inq-row-preview', textContent: preview }),
        el(
          'div',
          { className: 'inq-row-foot' },
          el('span', {
            className: `inq-state-tag inq-state-tag--${isNew ? 'new' : 'replied'}`,
            textContent: INQUIRY_LABEL[q.status] || (isNew ? 'New' : 'Replied'),
          })
        )
      )
    );
    if (isSelected) rowBtn.setAttribute('aria-current', 'true');
    host.append(el('div', { role: 'listitem' }, rowBtn));
  });

  if (!reader) return;
  const isNew = active.status === 'new';
  const nextStatus = isNew ? 'replied' : 'new';

  const mailSvg = inqIcon(['M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z', 'm22 8-10 6L2 8']);
  const phoneSvg = inqIcon(['M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92Z']);
  const copySvg = inqIcon(['M9 9h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z', 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1']);
  const replySvg = inqIcon(['M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z', 'm22 8-10 6L2 8'], 'btn-icon');
  const checkSvg = inqIcon(['M20 6 9 17l-5-5'], 'btn-icon');

  const contacts = el(
    'div',
    { className: 'inq-reader-contacts' },
    el(
      'a',
      { className: 'inq-contact-chip', href: `mailto:${active.email}` },
      mailSvg,
      el('span', { textContent: active.email })
    )
  );
  if (active.phone) {
    contacts.append(
      el(
        'a',
        { className: 'inq-contact-chip', href: `tel:${active.phone.replace(/[^\d+]/g, '')}` },
        phoneSvg,
        el('span', { className: 'num', textContent: active.phone })
      )
    );
  }
  contacts.append(
    el(
      'button',
      {
        type: 'button',
        className: 'inq-copy-btn',
        title: 'Copy email address',
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(active.email);
            showToast({ message: 'Email address copied.', tone: 'info', duration: 2000 });
          } catch {
            showToast({ message: 'Could not copy email address.', tone: 'error' });
          }
        },
      },
      copySvg,
      el('span', { textContent: 'Copy email' })
    )
  );

  const toggleBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-ghost',
      onclick: async () => {
        toggleBtn.disabled = true;
        const { error } = await supabase.from('inquiries').update({ status: nextStatus }).eq('id', active.id);
        toggleBtn.disabled = false;
        if (error) {
          showToast({ message: error.message || 'Could not update inquiry.', tone: 'error' });
          return;
        }
        active.status = nextStatus;
        showToast({
          message: nextStatus === 'replied' ? 'Marked as replied.' : 'Marked as new.',
          tone: 'success',
          duration: 2200,
        });
        renderInquiries();
        updateNavCounts();
      },
    },
    ...(isNew ? [checkSvg, 'Mark as replied'] : ['Mark as new'])
  );

  const replyLink = el(
    'a',
    {
      className: 'btn btn-solid',
      href: `mailto:${active.email}?subject=${encodeURIComponent(active.subject ? `Re: ${active.subject}` : 'Re: your inquiry to DentaCare Clinic')}`,
    },
    replySvg,
    'Reply by email'
  );

  reader.replaceChildren(
    el(
      'article',
      { className: 'inq-detail' },
      el(
        'header',
        { className: 'inq-detail-head' },
        el(
          'div',
          { className: 'inq-detail-who' },
          el('span', { className: `desk-initials inq-avatar inq-avatar--lg${isNew ? ' inq-avatar--new' : ''}`, textContent: initials(active.name), ariaHidden: 'true' }),
          el(
            'div',
            { className: 'inq-detail-id' },
            el(
              'div',
              { className: 'inq-detail-title-row' },
              el('h3', { className: 'inq-detail-name', textContent: active.name }),
              el('span', {
                className: `status-pill status-pill--${isNew ? 'pending' : 'completed'}`,
                textContent: INQUIRY_LABEL[active.status] || (isNew ? 'New' : 'Replied'),
              })
            ),
            el('time', { className: 'inq-detail-date num', dateTime: active.date, textContent: `Received ${fmtDate(active.date, 'record')}` })
          )
        ),
        contacts
      ),
      el(
        'div',
        { className: 'inq-detail-body' },
        el('h4', { className: 'inq-detail-subject', textContent: active.subject || 'General inquiry' }),
        el('p', { className: 'inq-detail-message', textContent: active.message })
      ),
      el('footer', { className: 'inq-detail-actions' }, replyLink, toggleBtn)
    )
  );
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
    page: revPage,
    pageSize: REV_PAGE_SIZE,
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
  const filename = `dentacare-analytics-${todayInManila()}.csv`;
  const count = Array.isArray(lastAnalyticsRows) ? lastAnalyticsRows.length : 0;
  openConfirmDialog({
    title: 'Export analytics CSV?',
    message: `Download ${filename} (${count} ${count === 1 ? 'row' : 'rows'}) for the selected period.`,
    confirmLabel: 'Export CSV',
    tone: 'primary',
    onConfirm: () =>
      downloadCsvFile(buildAnalyticsCsv(lastAnalyticsRows), filename, 'Analytics CSV exported.'),
  });
}

function exportRevenueCsv() {
  const filename = `dentacare-sales-${todayInManila()}.csv`;
  const count = Array.isArray(lastRevenueRows) ? lastRevenueRows.length : 0;
  openConfirmDialog({
    title: 'Export revenue & sales CSV?',
    message: `Download ${filename} (${count} ${count === 1 ? 'row' : 'rows'}) for the selected range.`,
    confirmLabel: 'Export CSV',
    tone: 'primary',
    onConfirm: () =>
      downloadCsvFile(buildRevenueCsv(lastRevenueRows), filename, 'Revenue and sales CSV exported.'),
  });
}

// ---------- Today: the Robi card ----------
/**
 * The Today card is where Robi answers on this view: called by name ("Hi
 * Robi") or with the card's mic, the conversation plays out here, the chat
 * left closed. What was heard, then what Robi says, shows word by word as he speaks.
 */
function wireRobiCard() {
  const orb = $('robiCardOrb');
  if (!robiApi || !orb) return;
  const state = $('robiCardState');
  const caption = $('robiCardCaption');
  const captionText = $('robiCardCaptionText');
  const voiceBtn = $('robiCardVoice');
  const voiceLabel = $('robiCardVoiceLabel');
  robiApi.mountOrb(orb);
  const card = orb.closest('.robi-card');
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

  // Mid-conversation the chat opens with the voice still on (the whole reply, and Approve, are there).
  $('robiCardChat')?.addEventListener('click', () => robiApi.openIn(now.live ? 'voice' : 'text'));
  voiceBtn?.addEventListener('click', () => (now.live ? robiApi.endTalk() : robiApi.talk()));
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
  renderBills();
  renderStock();
  renderInquiries();
  updateNavCounts();
}

function renderBills() {
  const res = renderBillsView({
    store: adminStore,
    statusFilter: billStatusFilter,
    search: $('billSearch')?.value || '',
    sort: billSort,
    page: billPage,
    pageSize: BILL_PAGE_SIZE,
    onRefresh: refreshAll,
  });
  if (res && billPage > res.totalPages) billPage = res.totalPages;
}

// Stock tab: re-drawn on refresh and whenever its search, filter pill, sort, or page changes.
function renderStock() {
  const res = renderStockView({
    store: adminStore,
    statusFilter: stockStatusFilter,
    search: $('stockSearch')?.value || '',
    sort: stockSort,
    page: stockPage,
    pageSize: STOCK_PAGE_SIZE,
    onRefresh: refreshAll,
    onConfirmDelete: openConfirmDialog,
  });
  if (res && stockPage > res.totalPages) stockPage = res.totalPages;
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
  initGooeyPill($('patFilterPills'), { item: '.appt-status-pill', active: '[aria-pressed="true"]', attr: 'aria-pressed' });
  initGooeyPill($('billStatusPills'), { item: '.appt-status-pill', active: '[aria-pressed="true"]', attr: 'aria-pressed' });
  initGooeyPill($('stockStatusPills'), { item: '.appt-status-pill', active: '[aria-pressed="true"]', attr: 'aria-pressed' });
  initGooeyPill($('inqStatusPills'), { item: '.appt-status-pill', active: '[aria-pressed="true"]', attr: 'aria-pressed' });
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
  $('billSearch')?.addEventListener('input', () => {
    billPage = 1;
    renderBills();
  });
  $('billSort')?.addEventListener('change', (e) => {
    billSort = e.target.value || 'newest';
    billPage = 1;
    renderBills();
  });
  document.querySelectorAll('#billStatusPills .appt-status-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      billStatusFilter = pill.dataset.status ?? '';
      billPage = 1;
      renderBills();
    });
  });
  const scrollBillsTop = () => {
    const card = $('view-bills')?.querySelector('.table-card');
    if (card && card.getBoundingClientRect().top < 80) {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };
  $('billPrevPage')?.addEventListener('click', () => {
    if (billPage > 1) {
      billPage -= 1;
      renderBills();
      scrollBillsTop();
    }
  });
  $('billNextPage')?.addEventListener('click', () => {
    billPage += 1;
    renderBills();
    scrollBillsTop();
  });
  $('exportAnalyticsCsv')?.addEventListener('click', exportAnalyticsCsv);
  $('adminRefreshBtn')?.addEventListener('click', refreshFromButton);

  $('apptWalkinBtn')?.addEventListener('click', () => openRegisterWalkinDrawer());
  const syncDateFilter = () => {
    const clearBtn = $('fltDateClear');
    if (clearBtn) clearBtn.hidden = !($('fltDate')?.value);
    apptPage = 1;
    renderAppointments();
  };
  $('fltDate')?.addEventListener('change', syncDateFilter);
  $('fltDate')?.addEventListener('input', syncDateFilter);
  $('fltDateClear')?.addEventListener('click', () => {
    const inp = $('fltDate');
    if (inp) inp.value = '';
    syncDateFilter();
  });
  $('apptSearch')?.addEventListener('input', () => {
    apptPage = 1;
    renderAppointments();
  });
  document.querySelectorAll('#apptStatusPills .appt-status-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      apptStatusFilter = pill.dataset.status ?? '';
      apptPage = 1;
      renderAppointments();
    });
  });
  $('xPatSearch')?.addEventListener('input', () => {
    patPage = 1;
    renderPatients();
  });
  $('patSort')?.addEventListener('change', (e) => {
    patSort = e.target.value || 'name';
    patPage = 1;
    renderPatients();
  });
  $('patWalkinBtn')?.addEventListener('click', () => openRegisterWalkinDrawer());
  document.querySelectorAll('#patFilterPills .appt-status-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      patFilter = pill.dataset.filter ?? '';
      patPage = 1;
      renderPatients();
    });
  });
  $('stockSearch')?.addEventListener('input', () => {
    stockPage = 1;
    renderStock();
  });
  $('stockSort')?.addEventListener('change', (e) => {
    stockSort = e.target.value || 'alerts';
    stockPage = 1;
    renderStock();
  });
  document.querySelectorAll('#stockStatusPills .appt-status-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      stockStatusFilter = pill.dataset.filter ?? '';
      stockPage = 1;
      renderStock();
    });
  });
  const scrollStockTop = () => {
    const card = $('view-stock')?.querySelector('.table-card');
    if (card && card.getBoundingClientRect().top < 80) {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };
  $('stockPrevPage')?.addEventListener('click', () => {
    if (stockPage > 1) {
      stockPage -= 1;
      renderStock();
      scrollStockTop();
    }
  });
  $('stockNextPage')?.addEventListener('click', () => {
    stockPage += 1;
    renderStock();
    scrollStockTop();
  });

  const scrollApptsTop = () => {
    const card = $('view-appointments')?.querySelector('.table-card');
    if (card && card.getBoundingClientRect().top < 80) {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };
  $('apptPrevPage')?.addEventListener('click', () => {
    if (apptPage > 1) {
      apptPage -= 1;
      renderAppointments();
      scrollApptsTop();
    }
  });
  $('apptNextPage')?.addEventListener('click', () => {
    apptPage += 1;
    renderAppointments();
    scrollApptsTop();
  });

  const scrollPatsTop = () => {
    const card = $('view-patients')?.querySelector('.table-card');
    if (card && card.getBoundingClientRect().top < 80) {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };
  $('patPrevPage')?.addEventListener('click', () => {
    if (patPage > 1) {
      patPage -= 1;
      renderPatients();
      scrollPatsTop();
    }
  });
  $('patNextPage')?.addEventListener('click', () => {
    patPage += 1;
    renderPatients();
    scrollPatsTop();
  });

  $('inqSearch')?.addEventListener('input', () => {
    inqPage = 1;
    renderInquiries();
  });
  $('inqSort')?.addEventListener('change', (e) => {
    inqSort = e.target.value || 'newest';
    inqPage = 1;
    renderInquiries();
  });
  document.querySelectorAll('#inqStatusPills .appt-status-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      inqStatusFilter = pill.dataset.status ?? '';
      inqPage = 1;
      renderInquiries();
    });
  });
  const scrollInqTop = () => {
    const card = $('view-inquiries')?.querySelector('.inq-shell');
    if (card && card.getBoundingClientRect().top < 80) {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };
  $('inqPrevPage')?.addEventListener('click', () => {
    if (inqPage > 1) {
      inqPage -= 1;
      renderInquiries();
      scrollInqTop();
    }
  });
  $('inqNextPage')?.addEventListener('click', () => {
    inqPage += 1;
    renderInquiries();
    scrollInqTop();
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
      revPage = 1;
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

  $('revSearch')?.addEventListener('input', () => {
    revPage = 1;
    renderRevenue();
  });
  $('revStatusFilter')?.addEventListener('change', () => {
    revPage = 1;
    renderRevenue();
  });
  $('revPrevPage')?.addEventListener('click', () => {
    if (revPage > 1) {
      revPage -= 1;
      renderRevenue();
    }
  });
  $('revNextPage')?.addEventListener('click', () => {
    revPage += 1;
    renderRevenue();
  });
  $('revOpenBillsBtn')?.addEventListener('click', () => showView('bills'));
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
        : !$('view-bills')?.hidden
        ? $('billSearch')
        : !$('view-inquiries')?.hidden
        ? $('inqSearch')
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

  if ($('adminLoading')) $('adminLoading').hidden = true;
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
