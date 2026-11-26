// Admin Patient Profile & Medical Records module (extracted from admin.js).
// Powers admin/patient.html with 3 tabs: Overview & Visits, Clinical Notes / Medical Records,
// and real Patient Billing Ledger (using billing + payments tables), plus "Book / Add Walk-in".
import { supabase } from '../core/supabase.js';
import { fmtDate, peso, todayInManila, dentistName } from '../core/format.js';
import { ROUTES, route } from '../core/routes.js';
import { showToast } from '../components/toast.js';
import { renderPatientBillingLedger } from './admin-billing.js';

const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids);
  return node;
};

function statusPill(status) {
  const key = String(status || '').toLowerCase().replace(/[\s-]/g, '_');
  const label = key.replace('_', '-');
  return el('span', {
    className: 'status-pill status-pill--' + key,
    textContent: label.charAt(0).toUpperCase() + label.slice(1),
  });
}

async function renderMedicalRecordsTab({ host, patient, store, onRefresh }) {
  host.textContent = '';
  const form = el('form', { className: 'record-add-form', noValidate: true });

  const dentistSel = el('select', {});
  dentistSel.append(el('option', { value: '', textContent: 'Select dentist (optional)' }));
  store.dentists.forEach((d) => dentistSel.append(el('option', { value: d.id, textContent: dentistName(d.full_name) })));

  const diagIn = el('input', { type: 'text', placeholder: 'Diagnosis (e.g. Mild gingivitis, Caries #14)' });
  const treatIn = el('input', { type: 'text', placeholder: 'Treatment performed (e.g. Oral prophylaxis)' });
  const notesIn = el('textarea', { rows: 3, placeholder: 'Clinical findings, anesthesia, follow-up instructions…' });
  const msg = el('p', { className: 'form-msg', role: 'alert' });
  const addBtn = el('button', { type: 'submit', className: 'btn btn-solid', textContent: '+ Add clinical note' });

  form.append(
    el('h3', { textContent: 'Add clinical note' }),
    el('label', { textContent: 'Attending dentist' }, dentistSel),
    el('label', { textContent: 'Diagnosis' }, diagIn),
    el('label', { textContent: 'Treatment' }, treatIn),
    el('label', { textContent: 'Clinical notes' }, notesIn),
    msg,
    addBtn
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const diagnosis = diagIn.value.trim();
    const treatment = treatIn.value.trim();
    if (!diagnosis && !treatment) {
      msg.textContent = 'Enter a diagnosis or treatment performed.';
      return;
    }
    addBtn.disabled = true;
    msg.textContent = '';

    const { error } = await supabase.from('medical_records').insert({
      patient_id: patient.id,
      dentist_id: dentistSel.value || null,
      diagnosis: diagnosis || 'Clinical note',
      treatment: treatment || 'Consultation',
      notes: notesIn.value.trim() || null,
      record_date: todayInManila(),
    });

    addBtn.disabled = false;
    if (error) {
      msg.textContent = error.message || 'Could not save clinical note.';
      return;
    }
    form.reset();
    showToast({ message: 'Clinical note saved.', tone: 'success' });
    await onRefresh?.();
  });

  const listWrap = el('div', { className: 'x-list', style: 'margin-top: 1.25rem;' });
  const { data: records, error } = await supabase
    .from('medical_records')
    .select('id, record_date, diagnosis, treatment, notes, dentist:dentists(full_name)')
    .eq('patient_id', patient.id)
    .order('record_date', { ascending: false });

  if (error) {
    listWrap.append(el('p', { className: 'x-empty', textContent: 'Could not load clinical records.' }));
  } else if (!records?.length) {
    listWrap.append(el('p', { className: 'x-empty', textContent: 'No clinical notes recorded for this patient yet.' }));
  } else {
    records.forEach((r) => {
      listWrap.append(
        el(
          'article',
          { className: 'x-card' },
          el(
            'p',
            { className: 'x-meta' },
            el('strong', { textContent: fmtDate(r.record_date, 'short') }),
            r.dentist?.full_name ? ` · ${dentistName(r.dentist.full_name)}` : ''
          ),
          el('h4', { textContent: `${r.treatment || 'Visit'} — ${r.diagnosis || ''}` }),
          el('p', { textContent: r.notes || 'No extra notes.' })
        )
      );
    });
  }

  host.append(form, listWrap);
}

export async function renderPatientProfilePage({ patient, store, onRefresh, onAddWalkin }) {
  const box = document.getElementById('xProfile');
  if (!box) return;

  const mine = store.appts
    .filter((a) => (a.patient && a.patient === patient.id) || (!a.patient && a.name === patient.name))
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));

  const realBills = store.bills.filter((b) => String(b.patient_id) === String(patient.id));
  const totalBilled = realBills.reduce((s, b) => s + Number(b.total_amount ?? 0), 0);
  const outstanding = realBills.reduce((s, b) => s + Number(b.balance ?? 0), 0);

  const ageIn = el('input', { type: 'number', min: '0', max: '120', value: patient.age ?? '', ariaLabel: 'Age' });
  const saveAgeBtn = el('button', {
    type: 'button',
    className: 'btn btn-ghost',
    textContent: 'Save age',
    onclick: async () => {
      const v = ageIn.value === '' ? null : Number(ageIn.value);
      const { error } = await supabase.from('profiles').update({ age: v }).eq('id', patient.id);
      if (error) {
        showToast({ message: error.message || 'Could not update age.', tone: 'error' });
        return;
      }
      patient.age = v;
      showToast({ message: 'Patient age updated.', tone: 'success' });
      await onRefresh?.();
    },
  });

  const head = el(
    'div',
    { className: 'view-head view-head--split' },
    el('h2', { textContent: patient.name }),
    el(
      'div',
      { className: 'row' },
      el('button', {
        type: 'button',
        className: 'btn btn-solid',
        textContent: '+ Book / Add Walk-in for Patient',
        onclick: () => onAddWalkin?.(patient),
      }),
      el('a', {
        className: 'btn btn-ghost',
        href: route(ROUTES.book),
        textContent: 'Open Booking Calendar',
      })
    )
  );

  const item = (k, ...v) => el('div', {}, el('dt', { textContent: k }), el('dd', {}, ...v));
  const dl = el(
    'dl',
    { className: 'x-dl' },
    item('Email', patient.email || '—'),
    item('Age', ageIn, saveAgeBtn),
    item('Total billed (real)', peso(totalBilled)),
    item('Outstanding balance', peso(outstanding))
  );

  // Tabs: Visits | Clinical Notes | Billing Ledger
  const tabsBar = el('div', { className: 'portal-tabs', role: 'tablist' });
  const panelVisits = el('div', { className: 'portal-panel', role: 'tabpanel' });
  const panelNotes = el('div', { className: 'portal-panel', role: 'tabpanel', hidden: true });
  const panelBills = el('div', { className: 'portal-panel', role: 'tabpanel', hidden: true });

  const tabDefs = [
    ['visits', `Visits (${mine.length})`, panelVisits],
    ['records', 'Clinical Notes / Medical Records', panelNotes],
    ['billing', `Billing Ledger (${realBills.length})`, panelBills],
  ];

  const tabButtons = tabDefs.map(([key, label, panel], idx) => {
    const btn = el('button', {
      type: 'button',
      className: 'portal-tab',
      role: 'tab',
      textContent: label,
    });
    btn.setAttribute('aria-selected', String(idx === 0));
    btn.addEventListener('click', () => {
      tabButtons.forEach((b, i) => b.setAttribute('aria-selected', String(i === idx)));
      tabDefs.forEach(([, , p], i) => {
        p.hidden = i !== idx;
      });
    });
    return btn;
  });
  tabsBar.append(...tabButtons);

  // Panel 1: Visits table
  const rows = mine.map((a) =>
    el(
      'tr',
      {},
      el('td', { textContent: `${a.date ? fmtDate(a.date, 'short') : '—'}${a.time ? ', ' + a.time : ''}` }),
      el('td', { textContent: a.service }),
      el('td', { textContent: a.dentist || '—' }),
      el('td', {}, statusPill(a.status)),
      el('td', { textContent: a.notes || '—' })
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
          el('tr', {}, ...['Date & Time', 'Treatment', 'Dentist', 'Status', 'Notes'].map((h) => el('th', { textContent: h })))
        ),
        el(
          'tbody',
          {},
          ...(rows.length ? rows : [el('tr', {}, el('td', { colSpan: 5, className: 'empty-line', textContent: 'No appointments yet.' }))])
        )
      )
    )
  );

  // Panel 2: Clinical Notes
  await renderMedicalRecordsTab({ host: panelNotes, patient, store, onRefresh });

  // Panel 3: Real Billing Ledger
  renderPatientBillingLedger({ host: panelBills, patientId: patient.id, store, onRefresh });

  box.textContent = '';
  box.append(head, dl, tabsBar, panelVisits, panelNotes, panelBills);
}
