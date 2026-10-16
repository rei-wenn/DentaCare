import { supabase, getSession } from './supabase.js';

// Admin dashboard (admin.html). Staff only: patients are sent back to
// booking, visitors to login. Every section degrades to a short note when
// its table/RPC is not available yet, so the page never renders broken.

// ---------- PART 1: Helpers ----------
const $ = (id) => document.getElementById(id);

const fmtDate = (yyyyMmDd) =>
  new Date(yyyyMmDd + 'T00:00').toLocaleDateString('en-PH', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
const fmtTime = (iso) =>
  new Date(iso).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
const peso = (n) => (n == null ? '—' : '₱' + Number(n).toLocaleString('en-PH'));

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

// ---------- PART 2: Staff-only gate ----------
const session = await getSession();
if (!session) {
  location.href = 'login.html';
} else {
  const { data: me } = await supabase
    .from('profiles')
    .select('role, full_name')
    .eq('id', session.user.id)
    .single();
  if (me?.role !== 'admin') {
    location.href = 'appointment.html';
  } else {
    $('adminGate').hidden = true;
    $('dashboard').hidden = false;
    $('adminName').textContent = me.full_name ? `Hi, ${me.full_name.split(' ')[0]}` : 'Hi';
    await initDashboard();
  }
}

async function initDashboard() {
  $('fltStatus').addEventListener('change', loadAppointments);
  await Promise.allSettled([
    loadStats(),
    loadToday(),
    loadAppointments(),
    loadWalkins(),
    loadPatients(),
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
    setNote('statsNote', 'Stats are unavailable (login as admin, or apply the flow-alignment migration).');
  }
}

// ---------- PART 4: Today's schedule (Calendar view data) ----------
async function loadToday() {
  const body = $('todayBody');
  try {
    const { data, error } = await supabase.rpc('admin_today_schedule');
    if (error) throw error;
    if (!data?.length) {
      body.innerHTML = '<tr><td colspan="5">No appointments today.</td></tr>';
      return;
    }
    body.innerHTML = data
      .map(
        (a) => `<tr><td>${fmtTime(a.starts_at)}</td><td>${a.patient ?? '—'}</td>` +
          `<td>${a.dentist ?? '—'}</td><td>${a.service ?? '—'}</td><td>${a.status}</td></tr>`
      )
      .join('');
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
      body.innerHTML = data.length
        ? data.map((a) => `<tr><td>${fmtTime(a.starts_at)}</td>` +
            `<td>${a.patient?.full_name ?? a.walk_in_name ?? 'Walk-in'}</td>` +
            `<td>${a.dentist?.full_name ?? '—'}</td><td>${a.service?.name ?? '—'}</td>` +
            `<td>${a.status}</td></tr>`).join('')
        : '<tr><td colspan="5">No appointments today.</td></tr>';
    } catch {
      body.innerHTML = '<tr><td colspan="5">Schedule unavailable.</td></tr>';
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
      body.innerHTML = '<tr><td colspan="5">No appointments found.</td></tr>';
      return;
    }
    body.innerHTML = '';
    data.forEach((a) => {
      const tr = document.createElement('tr');
      const who = a.patient?.full_name ?? (a.walk_in_name ? `${a.walk_in_name} (walk-in)` : 'Walk-in');
      tr.innerHTML =
        `<td>${fmtDate(a.starts_at.slice(0, 10))}, ${fmtTime(a.starts_at)}</td>` +
        `<td>${who}</td><td>${a.dentist?.full_name ?? '—'} · ${a.service?.name ?? '—'}</td>` +
        `<td><span class="badge">${a.status}</span></td><td></td>`;
      const cell = tr.lastChild;
      const actions = document.createElement('div');
      actions.className = 'row-btns';
      [
        ['Confirm', 'confirmed'],
        ['Complete', 'completed'],
        ['Cancel', 'cancelled'],
        ['No-show', 'no_show'],
      ].forEach(([label, next]) => {
        if (a.status === next) return;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-ghost btn-sm';
        b.textContent = label;
        b.addEventListener('click', async () => {
          b.disabled = true;
          try {
            await setAppointmentStatus(a.id, next);
            await loadAppointments();
            await loadToday();
          } catch (e) {
            alert(e.message ?? 'Could not update the appointment.');
            b.disabled = false;
          }
        });
        actions.append(b);
      });
      cell.append(actions);
      body.append(tr);
    });
  } catch {
    body.innerHTML = '<tr><td colspan="5">Appointments unavailable (admin login required).</td></tr>';
  }
}

// ---------- PART 6: Walk-in queue (today's walk-ins by arrival time) ----------
async function loadWalkins() {
  const list = $('walkinList');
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
      li.textContent = 'No walk-ins today.';
      list.append(li);
      return;
    }
    data.forEach((w) => {
      const li = document.createElement('li');
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = w.status;
      li.append(
        `${fmtTime(w.starts_at)} — ${w.walk_in_name ?? 'Walk-in'}` +
          `${w.walk_in_contact ? ` (${w.walk_in_contact})` : ''} · ` +
          `${w.service?.name ?? 'visit'} with ${w.dentist?.full_name ?? '—'} `,
        badge
      );
      list.append(li);
    });
  } catch {
    list.textContent = '';
    const li = document.createElement('li');
    li.textContent = 'Walk-in queue unavailable.';
    list.append(li);
  }
}

// ---------- PART 7: Patients + Patient Information ----------
async function loadPatients() {
  const list = $('patientList');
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
    $('billTotals').textContent =
      `${data.length} outstanding bill(s), total balance ${peso(total)}.`;
    body.innerHTML = data.length
      ? data.map((b) => `<tr><td>${b.patient?.full_name ?? '—'}</td><td>${b.description}</td>` +
          `<td>${peso(b.balance)}</td><td>${b.status}</td></tr>`).join('')
      : '<tr><td colspan="4">No outstanding bills.</td></tr>';
  } catch {
    $('billTotals').textContent = '';
    body.innerHTML = '<tr><td colspan="4">Bills unavailable.</td></tr>';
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

async function loadStock() {
  const list = $('stockList');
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
      li.textContent = 'All stocked — nothing needs attention.';
      list.append(li);
      return;
    }
    flagged.forEach((i) => {
      const li = document.createElement('li');
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = i.alert;
      li.append(`${i.item_name} — qty ${i.quantity} `, badge);
      list.append(li);
    });
  } catch {
    list.textContent = '';
    const li = document.createElement('li');
    li.textContent = 'Stock alerts unavailable.';
    list.append(li);
  }
}
