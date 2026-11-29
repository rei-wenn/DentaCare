// Admin Patient Profile & Medical Records module (extracted from admin.js).
// Powers admin/patient.html: the patient's name, contact and four facts (age,
// next visit, billed, balance), the one action (register a walk-in), then three
// tabs: Visits, Clinical notes, and the patient's Bills (billing + payments tables).
import { supabase } from '../core/supabase.js';
import { fmtDate, peso, todayInManila, dentistName } from '../core/format.js';
import { showToast } from '../components/toast.js';
import { renderPatientBillingLedger } from './admin-billing.js';

const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids);
  return node;
};

const PLUS_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>';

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
    el('h3', { textContent: 'Add a clinical note' }),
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
    history = el('p', { className: 'x-empty', textContent: 'No clinical notes recorded for this patient yet.' });
  } else {
    history = el(
      'ol',
      { className: 'note-list' },
      ...records.map((r) =>
        el(
          'li',
          { className: 'note-item' },
          el(
            'p',
            { className: 'note-meta' },
            el('time', { dateTime: r.record_date || '', textContent: fmtDate(r.record_date, 'record') }),
            r.dentist?.full_name ? ` · ${dentistName(r.dentist.full_name)}` : ''
          ),
          el('h4', { className: 'note-title', textContent: [r.treatment, r.diagnosis].filter(Boolean).join(' — ') || 'Visit' }),
          r.notes ? el('p', { className: 'note-body', textContent: r.notes }) : ''
        )
      )
    );
  }
  onCount?.(error ? null : records?.length ?? 0);

  host.replaceChildren(el('div', { className: 'notes-layout' }, form, el('div', { className: 'notes-history' }, history)));
}

// ---------- The record ----------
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

  const today = todayInManila();
  const nextVisit = mine.filter((a) => a.date >= today && !CLOSED_VISITS.includes(a.status)).at(-1);

  const realBills = store.bills.filter((b) => String(b.patient_id) === String(patient.id));
  const totalBilled = realBills.reduce((s, b) => s + Number(b.total_amount ?? 0), 0);
  const outstanding = realBills.reduce((s, b) => s + Number(b.balance ?? 0), 0);

  document.title = `${patient.name} - Patient Profile - DentaCare Clinic`;
  const crumb = document.getElementById('profileCrumb');
  if (crumb) crumb.textContent = patient.name;

  // ----- Who, how to reach them, and the one thing to do -----
  const contact = el('p', { className: 'record-contact' });
  if (patient.email) contact.append(el('a', { href: `mailto:${patient.email}`, textContent: patient.email }));
  if (patient.phone) contact.append(el('a', { href: `tel:${patient.phone.replace(/[^\d+]/g, '')}`, textContent: patient.phone }));
  if (!contact.childElementCount) contact.append(el('span', { textContent: 'No contact details on file' }));

  const walkinBtn = el('button', {
    type: 'button',
    className: 'btn btn-solid',
    title: 'Add this patient to today’s walk-in queue',
    onclick: () => onAddWalkin?.(patient),
  });
  walkinBtn.insertAdjacentHTML('afterbegin', PLUS_ICON);
  walkinBtn.append('Register walk-in');

  const head = el(
    'div',
    { className: 'record-head' },
    el('div', { className: 'record-id' }, el('h1', { className: 'record-name', textContent: patient.name }), contact),
    walkinBtn
  );

  // ----- Facts. Age edits in place and saves on Enter or on leaving the field. -----
  const ageIn = keyed(
    el('input', {
      type: 'text',
      inputMode: 'numeric',
      id: 'recordAge',
      autocomplete: 'off',
      maxLength: 3,
      className: 'record-age',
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

  const fact = (term, ...value) => el('div', { className: 'record-fact' }, el('dt', {}, term), el('dd', {}, ...value));
  const facts = el(
    'dl',
    { className: 'record-facts' },
    fact(el('label', { htmlFor: 'recordAge', textContent: 'Age' }), ageIn),
    fact(
      'Next visit',
      nextVisit
        ? el('span', { className: 'num', textContent: visitWhen(nextVisit) })
        : el('span', { className: 'record-none', textContent: 'None booked' })
    ),
    fact('Total billed', el('span', { className: 'num', textContent: peso(totalBilled) })),
    fact(
      'Balance due',
      el('span', { className: 'num' + (outstanding > 0 ? ' is-due' : ''), textContent: peso(outstanding) })
    )
  );

  // ----- Tabs: Visits | Clinical notes | Bills -----
  const panelVisits = el('div', {});
  const panelNotes = el('div', {});
  const panelBills = el('div', {});
  const tabDefs = [
    { key: 'visits', label: 'Visits', count: mine.length, panel: panelVisits },
    { key: 'notes', label: 'Clinical notes', count: null, panel: panelNotes },
    { key: 'bills', label: 'Bills', count: realBills.length, panel: panelBills },
  ];
  if (!tabDefs.some((t) => t.key === view.tab)) view.tab = 'visits';

  const tabsBar = el('div', { className: 'portal-tabs record-tabs', role: 'tablist', ariaLabel: 'Patient record' });
  const tabs = tabDefs.map((t) => {
    const count = el('span', { className: 'record-tab-count num', ariaHidden: 'true' });
    const tab = keyed(
      el('button', { type: 'button', className: 'portal-tab', role: 'tab', id: `recordTab-${t.key}` }, t.label, count),
      `tab-${t.key}`
    );
    tab.setAttribute('aria-controls', `recordPanel-${t.key}`);
    Object.assign(t.panel, { id: `recordPanel-${t.key}`, className: 'portal-panel record-panel', role: 'tabpanel' });
    t.panel.setAttribute('aria-labelledby', tab.id);
    // The count pill is drawn for the eye; the tab's name says it in words ("Visits, 3").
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

  // Panel 1: Visits, newest first
  const rows = mine.map((a) =>
    el(
      'tr',
      {},
      el('td', { className: 'num', textContent: visitWhen(a) }),
      el('td', { textContent: a.service }),
      el('td', { textContent: a.dentist || '—' }),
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
        { className: 'grid' },
        el(
          'thead',
          {},
          el('tr', {}, ...['Date & time', 'Treatment', 'Dentist', 'Status', 'Notes'].map((h) => el('th', { scope: 'col', textContent: h })))
        ),
        el(
          'tbody',
          {},
          ...(rows.length ? rows : [el('tr', {}, el('td', { colSpan: 5, className: 'empty-line', textContent: 'No visits yet.' }))])
        )
      )
    )
  );

  // Panel 2: Clinical notes (its count fills in once the history loads)
  await renderNotesPanel({ host: panelNotes, patient, store, onCount: tabDefs[1].setCount });

  // Panel 3: Bills
  renderPatientBillingLedger({ host: panelBills, patientId: patient.id, store, onRefresh });

  box.replaceChildren(head, facts, tabsBar, panelVisits, panelNotes, panelBills);
  box.removeAttribute('aria-busy');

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
