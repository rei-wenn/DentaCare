// Admin Patient Profile & Medical Records module (extracted from admin.js).
// Powers admin/patient.html: clinical chart header (avatar, status badges,
// contact chips, walk-in & billing actions), 4-part clinical snapshot strip
// (inline age, next visit, visit history, billing balance), and gooey-pill
// tabs for Visits, Clinical notes, and Bills.
import { supabase } from '../core/supabase.js';
import { fmtDate, peso, todayInManila, dentistName } from '../core/format.js';
import { showToast } from '../components/toast.js';
import { initGooeyPill } from '../components/admin-motion.js';
import { initials } from './admin-desk.js';
import { renderPatientBillingLedger, openCreateBillDrawer } from './admin-billing.js';

const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids);
  return node;
};

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgIcon(paths, cls = 'record-icon') {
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

const iconPlus = () => svgIcon(['M12 5v14', 'M5 12h14'], 'btn-icon');
const iconReceipt = () => svgIcon(['M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z', 'M8 7h8', 'M8 11h8', 'M8 15h5'], 'btn-icon');
const iconMail = () => svgIcon(['M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z', 'm22 8-10 6L2 8']);
const iconPhone = () => svgIcon(['M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92Z']);
const iconCalendar = () => svgIcon(['M8 2v4', 'M16 2v4', 'M3 10h18', 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z']);

// A visit that is over, or will not happen, is not a "next visit".
const CLOSED_VISITS = ['completed', 'cancelled', 'no_show'];

// Survives a redraw (a realtime refresh, a bill saved): the open tab and a
// clinical note half written. Reset when another patient's record opens.
const view = { patientId: null, tab: 'visits', draft: {} };

function statusPill(status) {
  const key = String(status || '').toLowerCase().replace(/[\s-]/g, '_');
  const label = key.replace('_', '-');
  return el('span', {
    className: 'status-pill status-pill--' + key,
    textContent: label.charAt(0).toUpperCase() + label.slice(1),
  });
}

// Tag a control so a redraw can hand focus (and a half-typed value) back to it.
function keyed(node, key) {
  node.dataset.key = key;
  return node;
}

function visitWhen(a) {
  const day = a.date ? fmtDate(a.date, 'record') : '—';
  return a.time ? `${day} · ${a.time}` : day;
}

// ---------- Clinical notes: the history, and a form to add one ----------
async function renderNotesPanel({ host, patient, store, onCount }) {
  const draft = view.draft;
  const field = (node, key) => {
    keyed(node, key);
    node.name = key;
    if (draft[key] != null) node.value = draft[key];
    node.addEventListener('input', () => (draft[key] = node.value));
    return node;
  };

  const dentistSel = el('select', {});
  dentistSel.append(el('option', { value: '', textContent: 'Select dentist (optional)' }));
  store.dentists.forEach((d) => dentistSel.append(el('option', { value: d.id, textContent: dentistName(d.full_name) })));
  field(dentistSel, 'note-dentist');
  dentistSel.addEventListener('change', () => (draft['note-dentist'] = dentistSel.value));

  const diagIn = field(el('input', { type: 'text', placeholder: 'e.g. Mild gingivitis, caries #14' }), 'note-diagnosis');
  const treatIn = field(el('input', { type: 'text', placeholder: 'e.g. Oral prophylaxis' }), 'note-treatment');
  const notesIn = field(el('textarea', { rows: 4, placeholder: 'Findings, anesthesia, follow-up instructions' }), 'note-notes');
  const msg = el('p', { className: 'form-msg', role: 'alert' });
  const saveBtn = el('button', { type: 'submit', className: 'btn btn-solid', textContent: 'Save note' });

  const form = el(
    'form',
    { className: 'record-add-form', noValidate: true },
    el('h3', { textContent: 'Add clinical note' }),
    el('label', { textContent: 'Attending dentist' }, dentistSel),
    el('label', { textContent: 'Diagnosis' }, diagIn),
    el('label', { textContent: 'Treatment' }, treatIn),
    el('label', { textContent: 'Clinical notes' }, notesIn),
    msg,
    saveBtn
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const diagnosis = diagIn.value.trim();
    const treatment = treatIn.value.trim();
    if (!diagnosis && !treatment) {
      msg.textContent = 'Enter a diagnosis or the treatment performed.';
      diagIn.focus();
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    msg.textContent = '';

    const { error } = await supabase.from('medical_records').insert({
      patient_id: patient.id,
      dentist_id: dentistSel.value || null,
      diagnosis: diagnosis || 'Clinical note',
      treatment: treatment || 'Consultation',
      notes: notesIn.value.trim() || null,
      record_date: todayInManila(),
    });

    if (error) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save note';
      msg.textContent = error.message || 'Could not save the clinical note. Try again.';
      return;
    }
    view.draft = {};
    showToast({ message: 'Clinical note saved.', tone: 'success' });
    // Only this tab changed: reload its history, keep everything else in place.
    await renderNotesPanel({ host, patient, store, onCount });
    host.querySelector('[data-key="note-diagnosis"]')?.focus();
  });

  const { data: records, error } = await supabase
    .from('medical_records')
    .select('id, record_date, diagnosis, treatment, notes, dentist:dentists(full_name)')
    .eq('patient_id', patient.id)
    .order('record_date', { ascending: false });

  let history;
  if (error) {
    history = el('p', { className: 'x-empty', textContent: 'Could not load clinical notes. Refresh the page to try again.' });
  } else if (!records?.length) {
    history = el(
      'div',
      { className: 'record-empty' },
      el('p', { className: 'record-empty-title', textContent: 'No clinical notes yet' }),
      el('p', { className: 'record-empty-sub', textContent: 'Record diagnoses, procedures, and follow-up instructions using the form.' })
    );
  } else {
    history = el(
      'ol',
      { className: 'note-list' },
      ...records.map((r) => {
        const meta = el(
          'div',
          { className: 'note-meta' },
          el('time', { className: 'note-date num', dateTime: r.record_date || '', textContent: fmtDate(r.record_date, 'record') })
        );
        if (r.dentist?.full_name) {
          meta.append(el('span', { className: 'note-dentist', textContent: dentistName(r.dentist.full_name) }));
        }
        return el(
          'li',
          { className: 'note-item' },
          meta,
          el('h4', { className: 'note-title', textContent: [r.treatment, r.diagnosis].filter(Boolean).join(' — ') || 'Visit' }),
          r.notes ? el('p', { className: 'note-body', textContent: r.notes }) : ''
        );
      })
    );
  }
  onCount?.(error ? null : records?.length ?? 0);

  host.replaceChildren(el('div', { className: 'notes-layout' }, form, el('div', { className: 'notes-history' }, history)));
}

// ---------- The patient record ----------
export async function renderPatientProfilePage({ patient, store, onRefresh, onAddWalkin }) {
  const box = document.getElementById('xProfile');
  if (!box) return;

  if (view.patientId !== patient.id) {
    view.patientId = patient.id;
    view.tab = 'visits';
    view.draft = {};
  }

  // A refresh redraws the record under the person: remember where they were.
  const active = box.contains(document.activeElement) ? document.activeElement : null;
  const resume = active?.dataset.key
    ? {
        key: active.dataset.key,
        value: 'value' in active && active.tagName !== 'BUTTON' ? active.value : null,
        start: typeof active.selectionStart === 'number' ? active.selectionStart : null,
        end: typeof active.selectionEnd === 'number' ? active.selectionEnd : null,
      }
    : null;

  const mine = store.appts
    .filter((a) => (a.patient && a.patient === patient.id) || (!a.patient && a.name === patient.name))
    .sort((a, b) => String(b.starts_at || '').localeCompare(String(a.starts_at || '')));

  const nonCancelled = mine.filter((a) => a.status !== 'cancelled');
  const today = todayInManila();
  const nextVisit = mine.filter((a) => a.date >= today && !CLOSED_VISITS.includes(a.status)).at(-1) || null;
  const lastVisit = nonCancelled.find((a) => a.date < today || a.status === 'completed') || nonCancelled[0] || null;
  const earliestDate = nonCancelled.length ? nonCancelled[nonCancelled.length - 1].date : patient.created_at;

  const realBills = store.bills.filter((b) => String(b.patient_id) === String(patient.id));
  const totalBilled = realBills.reduce((s, b) => s + Number(b.total_amount ?? 0), 0);
  const outstanding = realBills.reduce((s, b) => s + Number(b.balance ?? 0), 0);

  document.title = `${patient.name} - Patient Profile - DentaCare Clinic`;
  const crumb = document.getElementById('profileCrumb');
  if (crumb) crumb.textContent = patient.name;

  // ----- Header: avatar, name + status badges, contact chips, and primary actions -----
  const badges = [];
  if (nextVisit) {
    badges.push(el('span', { className: 'record-badge record-badge--teal', textContent: 'Upcoming visit' }));
  }
  if (outstanding > 0) {
    badges.push(el('span', { className: 'record-badge record-badge--due', textContent: 'Balance due' }));
  }
  if (!nonCancelled.length && outstanding <= 0) {
    badges.push(el('span', { className: 'record-badge record-badge--muted', textContent: 'New patient' }));
  }

  const titleRow = el(
    'div',
    { className: 'record-title-row' },
    el('h1', { className: 'record-name', textContent: patient.name }),
    ...badges
  );

  const contact = el('div', { className: 'record-contact' });
  if (patient.phone) {
    contact.append(
      el(
        'a',
        { className: 'record-contact-chip', href: `tel:${patient.phone.replace(/[^\d+]/g, '')}` },
        iconPhone(),
        el('span', { className: 'num', textContent: patient.phone })
      )
    );
  }
  if (patient.email) {
    contact.append(
      el(
        'a',
        { className: 'record-contact-chip', href: `mailto:${patient.email}` },
        iconMail(),
        el('span', { textContent: patient.email })
      )
    );
  }
  if (!patient.phone && !patient.email) {
    contact.append(el('span', { className: 'record-contact-empty', textContent: 'No contact details on file' }));
  }
  if (earliestDate) {
    contact.append(
      el(
        'span',
        { className: 'record-contact-meta' },
        iconCalendar(),
        el('span', { textContent: `Patient since ${fmtDate(earliestDate, 'record')}` })
      )
    );
  }

  const identity = el(
    'div',
    { className: 'record-identity' },
    el('span', { className: 'record-avatar', textContent: initials(patient.name), ariaHidden: 'true' }),
    el('div', { className: 'record-id' }, titleRow, contact)
  );

  const billBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-ghost',
      title: 'Create a new bill for this patient',
      onclick: () => openCreateBillDrawer({ store, presetPatientId: patient.id, onSaved: onRefresh }),
    },
    iconReceipt(),
    'Create bill'
  );

  const walkinBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-solid',
      title: 'Add this patient to today’s walk-in queue',
      onclick: () => onAddWalkin?.(patient),
    },
    iconPlus(),
    'Register walk-in'
  );

  const head = el(
    'div',
    { className: 'record-head' },
    identity,
    el('div', { className: 'record-actions' }, billBtn, walkinBtn)
  );

  // ----- Clinical snapshot strip: Age (inline edit), Next visit, Visits, Balance -----
  const ageIn = keyed(
    el('input', {
      type: 'text',
      inputMode: 'numeric',
      id: 'recordAge',
      autocomplete: 'off',
      maxLength: 3,
      className: 'record-age',
      placeholder: '—',
      value: patient.age ?? '',
      title: 'Press Enter or leave the field to save',
    }),
    'age'
  );
  const restoreAge = () => (ageIn.value = patient.age ?? '');
  ageIn.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      ageIn.blur();
    } else if (event.key === 'Escape') {
      restoreAge();
      ageIn.blur();
    }
  });
  ageIn.addEventListener('change', async () => {
    const raw = ageIn.value.trim();
    const age = raw === '' ? null : Number(raw);
    if (raw !== '' && (!/^\d{1,3}$/.test(raw) || age > 120)) {
      showToast({ message: 'Enter an age from 0 to 120.', tone: 'error' });
      restoreAge();
      return;
    }
    if (age === (patient.age ?? null)) return;
    ageIn.setAttribute('aria-busy', 'true');
    const { error } = await supabase.from('profiles').update({ age }).eq('id', patient.id);
    ageIn.removeAttribute('aria-busy');
    if (error) {
      showToast({ message: error.message || 'Could not save the age. Try again.', tone: 'error' });
      restoreAge();
      return;
    }
    patient.age = age;
    showToast({ message: 'Age saved.', tone: 'success' });
  });

  const fact = (term, primary, sub = null) =>
    el(
      'div',
      { className: 'record-fact' },
      el('dt', {}, term),
      el('dd', {}, primary),
      sub ? el('dd', { className: 'record-fact-sub' }, sub) : ''
    );

  const facts = el(
    'dl',
    { className: 'record-facts' },
    fact(
      el('label', { htmlFor: 'recordAge', textContent: 'Age' }),
      el('span', { className: 'record-age-wrap' }, ageIn, el('span', { className: 'record-age-unit', textContent: 'yrs' })),
      el('span', { textContent: 'Click to edit' })
    ),
    fact(
      'Next visit',
      nextVisit
        ? el('span', { className: 'num', textContent: visitWhen(nextVisit) })
        : el('span', { className: 'record-none', textContent: 'None scheduled' }),
      nextVisit ? el('span', { textContent: `${nextVisit.service} · ${nextVisit.dentist}` }) : null
    ),
    fact(
      'Visit history',
      el('span', { className: 'num', textContent: `${nonCancelled.length} visit${nonCancelled.length === 1 ? '' : 's'}` }),
      lastVisit ? el('span', { className: 'num', textContent: `Last: ${fmtDate(lastVisit.date, 'record')}` }) : el('span', { textContent: 'No visits yet' })
    ),
    fact(
      'Balance due',
      outstanding > 0
        ? el('span', { className: 'num is-due', textContent: peso(outstanding) })
        : el('span', { className: 'is-settled', textContent: 'Settled' }),
      el('span', { className: 'num', textContent: `Total billed: ${peso(totalBilled)}` })
    )
  );

  // ----- Sliding gooey-pill tabs: Visits | Clinical notes | Bills -----
  const panelVisits = el('div', {});
  const panelNotes = el('div', {});
  const panelBills = el('div', {});
  const tabDefs = [
    { key: 'visits', label: 'Visits', count: mine.length, panel: panelVisits },
    { key: 'notes', label: 'Clinical notes', count: null, panel: panelNotes },
    { key: 'bills', label: 'Bills', count: realBills.length, panel: panelBills },
  ];
  if (!tabDefs.some((t) => t.key === view.tab)) view.tab = 'visits';

  const tabsBar = el('div', { className: 'record-tabs', role: 'tablist', ariaLabel: 'Patient record' });
  const tabs = tabDefs.map((t) => {
    const count = el('span', { className: 'record-tab-count num', ariaHidden: 'true' });
    const tab = keyed(
      el('button', { type: 'button', className: 'record-tab', role: 'tab', id: `recordTab-${t.key}` }, el('span', { textContent: t.label }), count),
      `tab-${t.key}`
    );
    tab.setAttribute('aria-controls', `recordPanel-${t.key}`);
    Object.assign(t.panel, { id: `recordPanel-${t.key}`, className: 'record-panel', role: 'tabpanel' });
    t.panel.setAttribute('aria-labelledby', tab.id);
    t.setCount = (n) => {
      count.textContent = n == null ? '' : String(n);
      if (n == null) tab.removeAttribute('aria-label');
      else tab.setAttribute('aria-label', `${t.label}, ${n}`);
    };
    t.setCount(t.count);
    return tab;
  });

  const select = (key, focus = false) => {
    view.tab = key;
    tabDefs.forEach((t, i) => {
      const on = t.key === key;
      tabs[i].setAttribute('aria-selected', String(on));
      tabs[i].tabIndex = on ? 0 : -1;
      t.panel.hidden = !on;
      if (on && focus) tabs[i].focus();
    });
  };
  tabs.forEach((tab, i) => tab.addEventListener('click', () => select(tabDefs[i].key)));
  tabsBar.addEventListener('keydown', (event) => {
    const at = tabs.indexOf(document.activeElement);
    if (at < 0) return;
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    select(tabDefs[(to + tabs.length) % tabs.length].key, true);
  });
  tabsBar.append(...tabs);
  select(view.tab);

  // Panel 1: Visits (upcoming callout + structured visits table)
  if (nextVisit) {
    panelVisits.append(
      el(
        'div',
        { className: 'record-next-banner' },
        el(
          'div',
          { className: 'record-next-main' },
          el('span', { className: 'record-next-label', textContent: 'Upcoming appointment' }),
          el('strong', { className: 'record-next-when num', textContent: visitWhen(nextVisit) }),
          el('span', { className: 'record-next-detail', textContent: `${nextVisit.service} · ${nextVisit.dentist}` })
        ),
        statusPill(nextVisit.status)
      )
    );
  }

  if (!mine.length) {
    panelVisits.append(
      el(
        'div',
        { className: 'record-empty' },
        el('p', { className: 'record-empty-title', textContent: 'No visits recorded yet' }),
        el('p', { className: 'record-empty-sub', textContent: 'Use Register walk-in above to schedule a visit for this patient.' })
      )
    );
  } else {
    const rows = mine.map((a) =>
      el(
        'tr',
        {},
        el(
          'td',
          {},
          el(
            'div',
            { className: 'record-cell-stack' },
            el('span', { className: 'record-cell-primary num', textContent: a.date ? fmtDate(a.date, 'record') : '—' }),
            a.time ? el('span', { className: 'record-cell-sub num', textContent: a.time }) : ''
          )
        ),
        el(
          'td',
          {},
          el(
            'div',
            { className: 'record-cell-stack' },
            el('span', { className: 'record-cell-primary', textContent: a.service }),
            el('span', { className: 'record-cell-sub', textContent: a.dentist || '—' })
          )
        ),
        el('td', {}, statusPill(a.status)),
        el('td', { className: 'record-visit-notes', textContent: a.notes || '—' })
      )
    );
    panelVisits.append(
      el(
        'div',
        { className: 'table-wrap' },
        el(
          'table',
          { className: 'grid table-record-visits' },
          el(
            'thead',
            {},
            el('tr', {}, ...['Date & time', 'Treatment & dentist', 'Status', 'Notes'].map((h) => el('th', { scope: 'col', textContent: h })))
          ),
          el('tbody', {}, ...rows)
        )
      )
    );
  }

  // Panel 2: Clinical notes (its count fills in once the history loads)
  await renderNotesPanel({ host: panelNotes, patient, store, onCount: tabDefs[1].setCount });

  // Panel 3: Bills
  renderPatientBillingLedger({ host: panelBills, patientId: patient.id, store, onRefresh });

  box.replaceChildren(head, facts, tabsBar, panelVisits, panelNotes, panelBills);
  box.removeAttribute('aria-busy');

  // Mount sliding gooey-pill animation on the profile tabs once in the DOM
  initGooeyPill(tabsBar, { item: '.record-tab', active: '[aria-selected="true"]', attr: 'aria-selected' });

  if (resume) {
    const back = box.querySelector(`[data-key="${resume.key}"]`);
    if (back) {
      if (resume.value != null && back.value !== resume.value) back.value = resume.value;
      back.focus({ preventScroll: true });
      if (resume.start != null && typeof back.setSelectionRange === 'function') {
        try {
          back.setSelectionRange(resume.start, resume.end);
        } catch {
          // not a text field
        }
      }
    }
  }
}
