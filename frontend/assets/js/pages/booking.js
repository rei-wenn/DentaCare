// Booking page (pages/appointment.html)
// Only signed-in patients with a finished account (username) can book:
//   signed out      -> "You need an account" gate (sign up / log in)
//   no username yet -> account/complete-profile.html
// Dentists/services/slots come from the backend; booking goes through the
// book_appointment database function; "your appointments" lists your rows.
import { supabase } from '../core/supabase.js';
import { getProfile } from '../core/auth.js';
import { MSG, friendlyError, errorCode } from '../core/errors.js';
import { fmtDate, fmtTime, todayInManila, dayOfWeek } from '../core/format.js';
import { $, setBusy } from '../core/form.js';
import { ROUTES, route } from '../core/routes.js';

// ---------- PART 1: Small helpers (dropdowns, lists) ----------
const isSunday = (yyyyMmDd) => dayOfWeek(yyyyMmDd) === 0;

function fillOptions(select, items, labelOf) {
  select.textContent = '';
  items.forEach((item) => {
    const o = document.createElement('option');
    o.value = item.id;
    o.textContent = labelOf(item);
    select.append(o);
  });
}

function fillSummary(dl, rows) {
  dl.textContent = '';
  rows.forEach(([k, v]) => {
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = k;
    dd.textContent = v;
    dl.append(dt, dd);
  });
}

function addNotice(list, text) {
  const li = document.createElement('li');
  li.className = 'appt-empty';
  li.textContent = text;
  list.append(li);
}

const APPT_STATUS = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

function apptStatusChip(status) {
  const key = String(status || '').toLowerCase().replace(/[\s-]/g, '_');
  const chip = document.createElement('span');
  chip.className = 'status-pill status-pill--' + key;
  chip.textContent = APPT_STATUS[key] || status || '—';
  return chip;
}

if ($('bookForm')) await initBooking();

// ---------- PART 2: Page start + login gate ----------
async function initBooking() {
  const form = $('bookForm');
  const dentistSel = $('dentist');
  const serviceSel = $('service');
  const dateInput = $('date');
  const timeSel = $('time');
  const alts = $('alts');
  const say = (t) => {
    $('bookMsg').textContent = t ?? '';
  };

  let profile;
  try {
    profile = await getProfile();
  } catch (error) {
    $('gate').hidden = false;
    $('gateMsg').textContent = friendlyError(error);
    return;
  }
  if (!profile) {
    $('gate').hidden = false; // new visitors must create an account first
    return;
  }
  if (!profile.username) {
    location.replace(route(ROUTES.completeProfile, { next: ROUTES.book }));
    return;
  }
  $('bookingArea').hidden = false;

  dateInput.min = todayInManila();

  const dentistsById = new Map();

  // ---------- PART 3: Load dentists + services from the backend ----------
  // Dentists + services load live so the page matches the clinic's data.
  const [{ data: dentists, error: dErr }, { data: services, error: sErr }] =
    await Promise.all([
      supabase
        .from('dentists')
        .select('id, full_name, specialization')
        .eq('is_active', true)
        .order('full_name'),
      supabase
        .from('services')
        .select('id, name, duration_minutes')
        .eq('is_active', true)
        .order('name'),
    ]);

  if (dErr || sErr || !dentists?.length || !services?.length) {
    say(dErr || sErr ? friendlyError(dErr || sErr, MSG.SCHEDULE_LOAD) : MSG.SCHEDULE_LOAD);
    form.querySelectorAll('select, input, textarea, button').forEach((el) => {
      el.disabled = true;
    });
    return;
  }

  dentists.forEach((d) => dentistsById.set(d.id, d));
  fillOptions(dentistSel, dentists, (d) =>
    `${d.full_name}${d.specialization ? ` (${d.specialization})` : ''}`
  );
  fillOptions(serviceSel, services, (s) => s.name);

  // Preselect ?dentist= : a UUID, the legacy d1/d2/d3 card values from
  // pages/about.html (matched by surname, so list order never matters),
  // or a name fragment.
  const pre = new URLSearchParams(location.search).get('dentist');
  if (pre) {
    const legacySurname = {
      d1: 'de guzman',
      d2: 'montalbo',
      d3: 'casalme',
    }[pre.toLowerCase()];
    const hit =
      dentists.find((d) => d.id === pre) ??
      (legacySurname
        ? dentists.find((d) => d.full_name.toLowerCase().includes(legacySurname))
        : undefined) ??
      dentists.find((d) => d.full_name.toLowerCase().includes(pre.toLowerCase()));
    if (hit) dentistSel.value = hit.id;
  }

  await refreshSlots();
  dentistSel.addEventListener('change', refreshSlots);
  serviceSel.addEventListener('change', refreshSlots);
  dateInput.addEventListener('change', refreshSlots);

  // ---------- PART 4: Open time slots ("Is the dentist available?") ----------
  // Open slots for the chosen dentist/day/service ("Is the dentist available?").
  async function refreshSlots() {
    say('');
    alts.textContent = '';
    timeSel.textContent = '';
    if (!dentistSel.value || !serviceSel.value || !dateInput.value) return;
    const { data: slots, error } = await supabase.rpc('get_available_slots', {
      p_dentist_id: dentistSel.value,
      p_date: dateInput.value,
      p_service_id: serviceSel.value,
    });
    if (error) {
      say(friendlyError(error, MSG.SLOTS_LOAD));
      return;
    }
    if (!slots.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = 'No open times';
      o.disabled = true;
      timeSel.append(o);
      return;
    }
    slots.forEach((s) => {
      const o = document.createElement('option');
      o.value = s.slot_start; // full timestamptz, sent straight to book_appointment
      o.textContent = fmtTime(s.slot_start);
      timeSel.append(o);
    });
  }

  // ---------- PART 5: Review step (draft shown before confirming) ----------
  let draft = null;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    say('');
    alts.textContent = '';
    if (!dateInput.value) return say('Please choose a date.');
    if (dateInput.value < dateInput.min)
      return say('Please choose today or a later date.');
    if (isSunday(dateInput.value))
      return say('The clinic is closed on Sundays. Please pick another day.');
    if (!timeSel.value) return say('Please choose a time.');
    const dentist = dentistsById.get(dentistSel.value);
    draft = {
      dentistId: dentistSel.value,
      dentistName: dentist?.full_name ?? 'Dentist',
      serviceId: serviceSel.value,
      serviceName: serviceSel.options[serviceSel.selectedIndex].textContent,
      startsAt: timeSel.value,
      date: dateInput.value,
      time: timeSel.options[timeSel.selectedIndex].textContent,
      notes: $('notes').value.trim(),
    };
    fillSummary($('summary'), [
      ['Dentist', draft.dentistName],
      ['Service', draft.serviceName],
      ['Date', fmtDate(draft.date)],
      ['Time', draft.time],
      ['Notes', draft.notes || 'None'],
    ]);
    form.hidden = true;
    $('review').hidden = false;
  });

  $('editBtn').addEventListener('click', () => {
    $('review').hidden = true;
    form.hidden = false;
  });

  // ---------- PART 6: Confirm booking (+ refer to another dentist) ----------
  $('confirmBtn').addEventListener('click', async () => {
    setBusy($('confirmBtn'), true, 'Booking…');
    try {
      const { error } = await supabase.rpc('book_appointment', {
        p_dentist_id: draft.dentistId,
        p_service_id: draft.serviceId,
        p_starts_at: draft.startsAt,
        p_notes: draft.notes || null,
      });
      if (error) throw error;
      fillSummary($('doneSummary'), [
        ['Dentist', draft.dentistName],
        ['Service', draft.serviceName],
        ['Date', fmtDate(draft.date)],
        ['Time', draft.time],
      ]);
      $('review').hidden = true;
      $('done').hidden = false;
      await showList();
    } catch (error) {
      // Messages live in the form, so bring the form back into view.
      $('review').hidden = true;
      form.hidden = false;
      // "Is the dentist available?" -> No -> "Refer to..." another dentist.
      const code = errorCode(error);
      if (code === 'NOT_AUTHENTICATED') {
        location.href = route(ROUTES.login, { next: ROUTES.book });
        return;
      }
      if (code === 'PROFILE_INCOMPLETE') {
        location.href = route(ROUTES.completeProfile, { next: ROUTES.book });
        return;
      }
      if (code === 'DENTIST_UNAVAILABLE') {
        const base = `${draft.dentistName} is not available at that time.`;
        const { data: free } = await supabase.rpc('suggest_alternative_dentists', {
          p_dentist_id: draft.dentistId,
          p_starts_at: draft.startsAt,
          p_service_id: draft.serviceId,
        });
        if (!free?.length) {
          say(`${base} Please choose another time.`);
        } else {
          say(`${base} You can book with another dentist:`);
          free.forEach((d) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn btn-ghost';
            b.textContent = 'Book with ' + d.full_name;
            b.addEventListener('click', async () => {
              dentistsById.set(d.id, d);
              dentistSel.value = d.id;
              $('review').hidden = true;
              form.hidden = false;
              await refreshSlots();
            });
            alts.append(b);
          });
        }
        return;
      }
      say(friendlyError(error, 'Your appointment could not be booked. Please try again.'));
      if (code === 'DATE_IN_PAST') await refreshSlots();
    } finally {
      setBusy($('confirmBtn'), false);
    }
  });

  // ---------- PART 7: "Your appointments" list + cancel ----------
  await showList();

  async function showList() {
    const list = $('myAppts');
    list.textContent = '';
    const { data: mine, error } = await supabase
      .from('appointments')
      .select(
        'id, starts_at, status, dentist:dentists(full_name), service:services(name)'
      )
      .order('starts_at', { ascending: false })
      .limit(20);
    if (error) {
      addNotice(list, friendlyError(error, MSG.APPTS_LOAD));
      return;
    }
    if (!mine.length) {
      addNotice(list, 'No appointments yet.');
      return;
    }
    mine.forEach((a) => {
      const li = document.createElement('li');

      const when = document.createElement('p');
      when.className = 'appt-when';
      when.textContent = `${fmtDate(a.starts_at)}, ${fmtTime(a.starts_at)}`;

      const desc = document.createElement('p');
      desc.className = 'appt-desc';
      desc.textContent =
        `${a.service?.name ?? 'Visit'} with ${a.dentist?.full_name ?? 'Dentist'}`;

      const aside = document.createElement('div');
      aside.className = 'appt-aside';
      aside.append(apptStatusChip(a.status));

      if (a.status === 'pending' || a.status === 'confirmed') {
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'appt-cancel';
        cancel.textContent = 'Cancel';
        cancel.addEventListener('click', async () => {
          if (!confirm('Cancel this appointment?')) return;
          const { error: cancelError } = await supabase.rpc('cancel_appointment', {
            p_appointment_id: a.id,
          });
          if (cancelError) {
            const note = document.createElement('p');
            note.className = 'form-msg appt-note';
            note.textContent = friendlyError(cancelError);
            li.append(note);
            return;
          }
          await showList();
        });
        aside.append(cancel);
      }

      li.append(when, desc, aside);
      list.append(li);
    });
  }
}
