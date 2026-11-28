// Booking page (pages/appointment.html):
// - 14-day interactive calendar strip synced with native date input
// - Grouped Morning / Afternoon interactive time-slot pills + shimmer skeletons + duration end badge
// - 1-click Reschedule mode (?reschedule=<appointment_id>) with old vs. new comparison
// - Confirmation step with email indicator, Google Calendar link, .ics download, and Portal CTA
// - Accessible <dialog> cancel confirmation + global Toast feedback (zero native confirm/alert)
import { supabase } from '../core/supabase.js';
import { getDentistsList, getServicesList, getAvailableSlots, bookAppointment } from '../core/api.js';
import { getProfile } from '../core/auth.js';
import { MSG, friendlyError, errorCode } from '../core/errors.js';
import { fmtDate, fmtTime, todayInManila, dayOfWeek, dentistName } from '../core/format.js';
import { $, setBusy } from '../core/form.js';
import { ROUTES, route } from '../core/routes.js';
import { showToast } from '../components/toast.js';
import { buildGoogleCalendarUrl, downloadIcsFile } from '../components/calendar-export.js';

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

function setStepperStep(stepNum) {
  const fill = $('stepperFill');
  if (fill) {
    fill.style.setProperty('--stepper-progress', `${Math.round((stepNum / 3) * 100)}%`);
  }
  document.querySelectorAll('#bookingStepper .stepper-step').forEach((li) => {
    const s = Number(li.dataset.step);
    li.classList.toggle('is-active', s === stepNum);
    li.classList.toggle('is-done', s < stepNum);
  });
}

function manilaHourOf(iso) {
  const h = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Manila',
      hour: 'numeric',
      hour12: false,
    }).format(new Date(iso))
  );
  return h % 24;
}

function formatEndTime(iso, durationMinutes) {
  const end = new Date(new Date(iso).getTime() + (Number(durationMinutes) || 30) * 60 * 1000);
  return fmtTime(end.toISOString());
}

if ($('bookForm')) await initBooking();

async function initBooking() {
  const form = $('bookForm');
  const dentistSel = $('dentist');
  const serviceSel = $('service');
  const dateInput = $('date');
  const dateStrip = $('dateStrip');
  const timeInput = $('time');
  const slotGroups = $('slotGroups');
  const slotEndBadge = $('slotEndBadge');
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
    $('gate').hidden = false;
    return;
  }
  if (!profile.username) {
    location.replace(route(ROUTES.completeProfile, { next: ROUTES.book }));
    return;
  }
  $('bookingArea').hidden = false;
  setStepperStep(1);

  const today = todayInManila();
  dateInput.min = today;

  const dentistsById = new Map();
  const servicesById = new Map();

  // Load dentists + services live from the Express API (GET /api/dentists, /api/services)
  const [{ data: dentists, error: dErr }, { data: serviceRows, error: sErr }] = await Promise.all([
    getDentistsList(),
    getServicesList(),
  ]);
  const services = serviceRows ? [...serviceRows].sort((a, b) => a.name.localeCompare(b.name)) : serviceRows;

  if (dErr || sErr || !dentists?.length || !services?.length) {
    say(dErr || sErr ? friendlyError(dErr || sErr, MSG.SCHEDULE_LOAD) : MSG.SCHEDULE_LOAD);
    form.querySelectorAll('select, input, textarea, button').forEach((el) => {
      el.disabled = true;
    });
    return;
  }

  dentists.forEach((d) => dentistsById.set(d.id, d));
  services.forEach((s) => servicesById.set(s.id, s));

  fillOptions(dentistSel, dentists, (d) => `${dentistName(d.full_name)}${d.specialization ? ` (${d.specialization})` : ''}`);
  fillOptions(serviceSel, services, (s) => `${s.name} (${s.duration_minutes ?? 30}m)`);

  // Parse URL params (?dentist=, ?service=, ?date=, ?reschedule=)
  const params = new URLSearchParams(location.search);
  const rescheduleId = params.get('reschedule');
  let rescheduleSource = null;

  if (rescheduleId) {
    const { data: existing } = await supabase
      .from('appointments')
      .select('id, starts_at, dentist_id, service_id, notes, status, dentist:dentists!appointments_dentist_id_fkey(full_name), service:services(name)')
      .eq('id', rescheduleId)
      .maybeSingle();

    if (existing && (existing.status === 'pending' || existing.status === 'confirmed')) {
      rescheduleSource = existing;
      if (dentistsById.has(existing.dentist_id)) dentistSel.value = existing.dentist_id;
      if (servicesById.has(existing.service_id)) serviceSel.value = existing.service_id;
      if (existing.notes) $('notes').value = existing.notes;
      $('bookingTitle').textContent = 'Reschedule your appointment';
      $('bookingSubtitle').textContent = 'Pick a new open day and time — your old slot is released automatically.';
      $('formHeading').textContent = 'Choose a new schedule';
      $('reviewHeading').textContent = 'Confirm new schedule';
      $('confirmBtn').textContent = 'Confirm reschedule';
      const banner = $('rescheduleBanner');
      banner.hidden = false;
      banner.textContent = `Rescheduling: ${existing.service?.name ?? 'Visit'} currently on ${fmtDate(existing.starts_at, 'short')}, ${fmtTime(existing.starts_at)}.`;
    }
  }

  const preDentist = params.get('dentist');
  if (preDentist && !rescheduleSource) {
    const legacySurname = { d1: 'de guzman', d2: 'montalbo', d3: 'casalme' }[preDentist.toLowerCase()];
    const hit =
      dentists.find((d) => d.id === preDentist) ??
      (legacySurname ? dentists.find((d) => d.full_name.toLowerCase().includes(legacySurname)) : undefined) ??
      dentists.find((d) => d.full_name.toLowerCase().includes(preDentist.toLowerCase()));
    if (hit) dentistSel.value = hit.id;
  }

  const preService = params.get('service');
  if (preService && !rescheduleSource) {
    const hit =
      services.find((s) => s.id === preService) ??
      services.find((s) => s.name.toLowerCase().includes(preService.toLowerCase()));
    if (hit) serviceSel.value = hit.id;
  }

  // Build 14-day interactive date strip
  function build14DayStrip(selectedDate) {
    if (!dateStrip) return;
    dateStrip.textContent = '';
    const base = new Date(`${today}T12:00:00+08:00`);
    for (let i = 0; i < 14; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      const iso = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
      const closed = isSunday(iso);
      const isSel = iso === selectedDate;
      const isToday = iso === today;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'date-chip';
      if (isSel) btn.classList.add('is-selected');
      if (isToday) btn.classList.add('is-today');
      btn.disabled = closed;
      btn.dataset.date = iso;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(isSel));

      const dayLab = document.createElement('span');
      dayLab.className = 'date-chip-day';
      dayLab.textContent = d.toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', weekday: 'short' });

      const numLab = document.createElement('span');
      numLab.className = 'date-chip-num';
      numLab.textContent = String(d.getDate());

      const tagLab = document.createElement('span');
      tagLab.className = 'date-chip-tag';
      tagLab.textContent = closed ? 'Closed' : isToday ? 'Today' : d.toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short' });

      btn.append(dayLab, numLab, tagLab);
      btn.addEventListener('click', () => {
        dateInput.value = iso;
        build14DayStrip(iso);
        refreshSlots();
      });
      dateStrip.append(btn);
    }
  }

  // Default initial date: ?date= or today (or Monday if today is Sunday)
  let initialDate = params.get('date');
  if (!initialDate || initialDate < today || isSunday(initialDate)) {
    const start = new Date(`${today}T12:00:00+08:00`);
    if (isSunday(today)) start.setDate(start.getDate() + 1);
    initialDate = start.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  }
  dateInput.value = initialDate;
  build14DayStrip(initialDate);

  function renderSlotSkeletons() {
    slotGroups.textContent = '';
    const grid = document.createElement('div');
    grid.className = 'slot-pill-grid';
    for (let i = 0; i < 6; i++) {
      const sk = document.createElement('span');
      sk.className = 'skeleton skeleton--pill';
      grid.append(sk);
    }
    slotGroups.append(grid);
  }

  function updateDurationBadge(startsAt) {
    if (!slotEndBadge) return;
    if (!startsAt) {
      slotEndBadge.hidden = true;
      return;
    }
    const svc = servicesById.get(serviceSel.value);
    const mins = svc?.duration_minutes ?? 30;
    slotEndBadge.textContent = `Ends at ${formatEndTime(startsAt, mins)} (${mins}m)`;
    slotEndBadge.hidden = false;
  }

  let selectedTimeLabel = '';

  async function refreshSlots() {
    say('');
    alts.textContent = '';
    timeInput.value = '';
    selectedTimeLabel = '';
    updateDurationBadge(null);

    if (!dentistSel.value || !serviceSel.value || !dateInput.value) return;
    if (isSunday(dateInput.value)) {
      slotGroups.textContent = '';
      const p = document.createElement('p');
      p.className = 'note';
      p.textContent = 'The clinic is closed on Sundays. Please pick another day.';
      slotGroups.append(p);
      return;
    }

    renderSlotSkeletons();

    const { data: slots, error } = await getAvailableSlots({
      dentistId: dentistSel.value,
      date: dateInput.value,
      serviceId: serviceSel.value,
    });

    slotGroups.textContent = '';
    if (error) {
      say(friendlyError(error, MSG.SLOTS_LOAD));
      return;
    }

    if (!slots?.length) {
      const p = document.createElement('p');
      p.className = 'note';
      p.textContent = 'No open times for this dentist on this date. Try another day or dentist.';
      slotGroups.append(p);
      return;
    }

    const morning = slots.filter((s) => manilaHourOf(s.slot_start) < 12);
    const afternoon = slots.filter((s) => manilaHourOf(s.slot_start) >= 12);

    const groups = [
      ['Morning (9:00–11:30 AM)', morning],
      ['Afternoon (1:00–5:30 PM)', afternoon],
    ].filter(([, list]) => list.length > 0);

    groups.forEach(([heading, list]) => {
      const section = document.createElement('div');
      const h = document.createElement('p');
      h.className = 'slot-group-title';
      h.textContent = heading;

      const grid = document.createElement('div');
      grid.className = 'slot-pill-grid';

      list.forEach((s) => {
        const label = fmtTime(s.slot_start);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'slot-pill';
        btn.textContent = label;
        btn.setAttribute('aria-pressed', 'false');
        btn.addEventListener('click', () => {
          slotGroups.querySelectorAll('.slot-pill').forEach((other) => {
            other.classList.remove('is-selected');
            other.setAttribute('aria-pressed', 'false');
          });
          btn.classList.add('is-selected');
          btn.setAttribute('aria-pressed', 'true');
          timeInput.value = s.slot_start;
          selectedTimeLabel = label;
          updateDurationBadge(s.slot_start);
          say('');
        });
        grid.append(btn);
      });

      section.append(h, grid);
      slotGroups.append(section);
    });
  }

  dentistSel.addEventListener('change', refreshSlots);
  serviceSel.addEventListener('change', refreshSlots);
  dateInput.addEventListener('change', () => {
    build14DayStrip(dateInput.value);
    refreshSlots();
  });

  await refreshSlots();

  // Review step
  let draft = null;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    say('');
    alts.textContent = '';
    if (!dateInput.value) return say('Please choose a date.');
    if (dateInput.value < dateInput.min) return say('Please choose today or a later date.');
    if (isSunday(dateInput.value)) return say('The clinic is closed on Sundays. Please pick another day.');
    if (!timeInput.value) return say('Please choose an available time slot.');

    const dentist = dentistsById.get(dentistSel.value);
    const service = servicesById.get(serviceSel.value);
    draft = {
      dentistId: dentistSel.value,
      dentistName: dentistName(dentist?.full_name) || 'Dentist',
      serviceId: serviceSel.value,
      serviceName: service?.name ?? 'Dental Visit',
      durationMinutes: service?.duration_minutes ?? 30,
      startsAt: timeInput.value,
      date: dateInput.value,
      time: selectedTimeLabel || fmtTime(timeInput.value),
      notes: $('notes').value.trim(),
    };

    const compareEl = $('rescheduleCompare');
    if (rescheduleSource && compareEl) {
      compareEl.textContent = '';
      const oldBox = document.createElement('div');
      oldBox.className = 'compare-box';
      const oldHead = document.createElement('strong');
      oldHead.textContent = 'Previous time';
      const oldVal = document.createElement('span');
      oldVal.textContent = `${fmtDate(rescheduleSource.starts_at, 'short')}, ${fmtTime(rescheduleSource.starts_at)}`;
      oldBox.append(oldHead, oldVal);

      const newBox = document.createElement('div');
      newBox.className = 'compare-box compare-box--new';
      const newHead = document.createElement('strong');
      newHead.textContent = 'New time';
      const newVal = document.createElement('span');
      newVal.textContent = `${fmtDate(draft.date, 'short')}, ${draft.time}`;
      newBox.append(newHead, newVal);

      compareEl.append(oldBox, newBox);
      compareEl.hidden = false;
    } else if (compareEl) {
      compareEl.hidden = true;
    }

    fillSummary($('summary'), [
      ['Dentist', draft.dentistName],
      ['Treatment', `${draft.serviceName} (${draft.durationMinutes} mins)`],
      ['Date', fmtDate(draft.date)],
      ['Time', `${draft.time} – ${formatEndTime(draft.startsAt, draft.durationMinutes)}`],
      ['Notes', draft.notes || 'None'],
    ]);

    form.hidden = true;
    $('review').hidden = false;
    setStepperStep(2);
  });

  $('editBtn').addEventListener('click', () => {
    $('review').hidden = true;
    form.hidden = false;
    setStepperStep(1);
  });

  // Confirm booking or reschedule
  $('confirmBtn').addEventListener('click', async () => {
    setBusy($('confirmBtn'), true, rescheduleSource ? 'Rescheduling…' : 'Booking…');
    try {
      if (rescheduleSource) {
        const { error } = await supabase.rpc('patient_reschedule_appointment', {
          p_appointment_id: rescheduleSource.id,
          p_dentist_id: draft.dentistId,
          p_service_id: draft.serviceId,
          p_starts_at: draft.startsAt,
          p_notes: draft.notes || null,
        });
        if (error) throw error;
      } else {
        // POST /api/appointments (Express forwards the patient's login token)
        const { error } = await bookAppointment({
          dentistId: draft.dentistId,
          serviceId: draft.serviceId,
          startsAt: draft.startsAt,
          notes: draft.notes || null,
        });
        if (error) throw error;
      }

      fillSummary($('doneSummary'), [
        ['Dentist', draft.dentistName],
        ['Treatment', draft.serviceName],
        ['Date', fmtDate(draft.date)],
        ['Time', `${draft.time} – ${formatEndTime(draft.startsAt, draft.durationMinutes)}`],
      ]);

      $('doneHeading').textContent = rescheduleSource ? 'Appointment rescheduled' : 'Appointment requested';
      $('doneEmailNote').textContent = profile.email
        ? `We've sent a summary to ${profile.email}. Status stays Pending until clinic staff confirms.`
        : 'It is saved as Pending until the clinic confirms it.';

      const calPayload = {
        title: `DentaCare: ${draft.serviceName} with ${draft.dentistName}`,
        description: draft.notes ? `Notes: ${draft.notes}` : 'DentaCare Clinic appointment',
        startsAt: draft.startsAt,
        durationMinutes: draft.durationMinutes,
      };
      $('gcalBtn').href = buildGoogleCalendarUrl(calPayload);
      $('icsBtn').onclick = () => {
        downloadIcsFile(calPayload, `dentacare-${draft.date}.ics`);
        showToast({ message: 'Calendar invite (.ics) downloaded.', tone: 'success' });
      };

      $('review').hidden = true;
      $('done').hidden = false;
      setStepperStep(3);
      showToast({
        message: rescheduleSource ? 'Appointment rescheduled!' : 'Appointment requested!',
        tone: 'success',
      });
      await showList();
    } catch (error) {
      $('review').hidden = true;
      form.hidden = false;
      setStepperStep(1);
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
            b.textContent = 'Book with ' + dentistName(d.full_name);
            b.addEventListener('click', async () => {
              dentistsById.set(d.id, d);
              dentistSel.value = d.id;
              await refreshSlots();
            });
            alts.append(b);
          });
        }
        return;
      }
      say(friendlyError(error, 'Your appointment could not be saved. Please try again.'));
      if (code === 'DATE_IN_PAST') await refreshSlots();
    } finally {
      setBusy($('confirmBtn'), false);
    }
  });

  // Accessible cancel confirmation dialog
  const cancelDialog = $('cancelApptDialog');
  let pendingCancelId = null;

  $('cancelApptKeep')?.addEventListener('click', () => {
    pendingCancelId = null;
    cancelDialog?.close();
  });

  $('cancelApptConfirm')?.addEventListener('click', async () => {
    if (!pendingCancelId) return;
    const id = pendingCancelId;
    pendingCancelId = null;
    cancelDialog?.close();
    const { error: cancelError } = await supabase.rpc('cancel_appointment', {
      p_appointment_id: id,
    });
    if (cancelError) {
      showToast({ message: friendlyError(cancelError), tone: 'error' });
      return;
    }
    showToast({ message: 'Appointment cancelled.', tone: 'info' });
    await showList();
  });

  // "Your appointments" sidebar
  await showList();

  async function showList() {
    const list = $('myAppts');
    list.textContent = '';
    const { data: mine, error } = await supabase
      .from('appointments')
      .select('id, starts_at, status, dentist:dentists!appointments_dentist_id_fkey(full_name), service:services(name)')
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
      when.textContent = `${fmtDate(a.starts_at, 'short')}, ${fmtTime(a.starts_at)}`;

      const desc = document.createElement('p');
      desc.className = 'appt-desc';
      desc.textContent = `${a.service?.name ?? 'Visit'} with ${dentistName(a.dentist?.full_name) || 'Dentist'}`;

      const aside = document.createElement('div');
      aside.className = 'appt-aside';
      aside.append(apptStatusChip(a.status));

      if (a.status === 'pending' || a.status === 'confirmed') {
        const links = document.createElement('div');
        links.className = 'appt-links';

        const resched = document.createElement('a');
        resched.className = 'appt-resched';
        resched.href = route(ROUTES.book, { reschedule: a.id });
        resched.textContent = 'Reschedule';

        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'appt-cancel';
        cancel.textContent = 'Cancel';
        cancel.addEventListener('click', () => {
          pendingCancelId = a.id;
          $('cancelApptDesc').textContent = `Cancel ${a.service?.name ?? 'your visit'} on ${fmtDate(a.starts_at, 'short')} at ${fmtTime(a.starts_at)}?`;
          cancelDialog?.showModal();
        });

        links.append(resched, cancel);
        aside.append(links);
      }

      li.append(when, desc, aside);
      list.append(li);
    });
  }
}
