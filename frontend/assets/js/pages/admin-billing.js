// Admin Bills & Payments module (extracted from admin.js).
// Supports "+ Create Bill" drawer, "Record Payment" drawer (Cash / GCash / Card / Bank Transfer),
// status filtering, printable receipt dialog, and patient billing ledger tab.
import { supabase } from '../core/supabase.js';
import { fmtDate, peso } from '../core/format.js';
import { createDrawer } from '../components/drawer.js';
import { showToast } from '../components/toast.js';

const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids);
  return node;
};

const BILL_STATUS_TONE = {
  paid: 'completed',
  partial: 'pending',
  unpaid: 'cancelled',
  cancelled: 'no_show',
};

function billStatusPill(status) {
  const key = String(status || 'unpaid').toLowerCase();
  const pill = document.createElement('span');
  pill.className = 'status-pill status-pill--' + (BILL_STATUS_TONE[key] || 'pending');
  pill.textContent = key.charAt(0).toUpperCase() + key.slice(1);
  return pill;
}

let createBillDrawer = null;
let recordPaymentDrawer = null;

function ensureDrawers() {
  if (!createBillDrawer) {
    createBillDrawer = createDrawer({
      id: 'createBillDrawer',
      title: 'Create New Bill',
      subtitle: 'Link a charge to a registered patient (and optionally an appointment).',
      width: '28rem',
    });
  }
  if (!recordPaymentDrawer) {
    recordPaymentDrawer = createDrawer({
      id: 'recordPaymentDrawer',
      title: 'Record Payment',
      subtitle: 'Log Cash, GCash, Card, or Bank Transfer with optional reference number.',
      width: '26rem',
    });
  }
}

export function openCreateBillDrawer({ store, presetPatientId = '', onSaved }) {
  ensureDrawers();

  const form = el('form', { id: 'createBillForm', noValidate: true });

  const patientSel = el('select', { id: 'cbPatient', required: true });
  patientSel.append(el('option', { value: '', textContent: 'Select patient' }));
  store.patients.forEach((p) => {
    const opt = el('option', { value: p.id, textContent: `${p.name}${p.email ? ` (${p.email})` : ''}` });
    if (String(p.id) === String(presetPatientId)) opt.selected = true;
    patientSel.append(opt);
  });

  const descInput = el('input', {
    type: 'text',
    id: 'cbDesc',
    placeholder: 'e.g. Check-up and Cleaning',
    required: true,
  });
  const amountInput = el('input', {
    type: 'number',
    id: 'cbAmount',
    min: '1',
    step: '0.01',
    placeholder: '800',
    required: true,
  });
  const msg = el('p', { className: 'form-msg', role: 'alert' });

  form.append(
    el('label', { textContent: 'Patient' }, patientSel),
    el('label', { textContent: 'Treatment / Description' }, descInput),
    el('label', { textContent: 'Total Amount (PHP ₱)' }, amountInput),
    msg
  );

  const cancelBtn = el('button', {
    type: 'button',
    className: 'btn btn-ghost',
    textContent: 'Cancel',
    onclick: () => createBillDrawer.close(),
  });
  const saveBtn = el('button', {
    type: 'button',
    className: 'btn btn-solid',
    textContent: 'Create bill',
  });

  saveBtn.addEventListener('click', async () => {
    const patientId = patientSel.value;
    const description = descInput.value.trim();
    const total = Number(amountInput.value);
    if (!patientId) return (msg.textContent = 'Please select a patient.');
    if (!description) return (msg.textContent = 'Please enter a bill description.');
    if (!Number.isFinite(total) || total <= 0) return (msg.textContent = 'Enter a valid amount greater than 0.');

    saveBtn.disabled = true;
    msg.textContent = '';

    let error = null;
    const rpcRes = await supabase.rpc('admin_create_bill', {
      p_patient_id: patientId,
      p_appointment_id: null,
      p_description: description,
      p_total_amount: total,
    });
    error = rpcRes.error;

    if (error && /schema cache|does not exist|Could not find the function|PGRST202/i.test(error.message || '')) {
      const ins = await supabase.from('billing').insert({
        patient_id: patientId,
        description,
        total_amount: total,
        amount_paid: 0,
        balance: total,
        status: 'unpaid',
      });
      error = ins.error;
    }

    saveBtn.disabled = false;
    if (error) {
      msg.textContent = error.message || 'Could not create bill.';
      return;
    }
    createBillDrawer.close();
    showToast({ message: `Bill created (${peso(total)}).`, tone: 'success' });
    await onSaved?.();
  });

  createBillDrawer.open({ content: form, footer: [cancelBtn, saveBtn] });
}

export function openRecordPaymentDrawer({ bill, onSaved }) {
  ensureDrawers();

  const form = el('form', { id: 'recordPaymentForm', noValidate: true });
  const summary = el(
    'p',
    { className: 'note' },
    `${bill.patientName} · ${bill.description} · Remaining balance: ${peso(bill.balance)}`
  );

  const amountInput = el('input', {
    type: 'number',
    min: '1',
    max: String(bill.balance || 999999),
    step: '0.01',
    value: String(bill.balance ?? ''),
  });
  const methodSel = el('select', {});
  [
    ['cash', 'Cash'],
    ['gcash', 'GCash'],
    ['card', 'Credit / Debit Card'],
    ['bank_transfer', 'Bank Transfer'],
  ].forEach(([val, label]) => methodSel.append(el('option', { value: val, textContent: label })));

  const refInput = el('input', {
    type: 'text',
    placeholder: 'Optional receipt / GCash reference #',
  });
  const msg = el('p', { className: 'form-msg', role: 'alert' });

  form.append(
    summary,
    el('label', { textContent: 'Payment amount (PHP ₱)' }, amountInput),
    el('label', { textContent: 'Payment method' }, methodSel),
    el('label', { textContent: 'Reference number (optional)' }, refInput),
    msg
  );

  const cancelBtn = el('button', {
    type: 'button',
    className: 'btn btn-ghost',
    textContent: 'Cancel',
    onclick: () => recordPaymentDrawer.close(),
  });
  const submitBtn = el('button', {
    type: 'button',
    className: 'btn btn-solid',
    textContent: 'Record payment',
  });

  submitBtn.addEventListener('click', async () => {
    const paid = Number(amountInput.value);
    if (!Number.isFinite(paid) || paid <= 0) {
      msg.textContent = 'Enter a payment amount greater than 0.';
      return;
    }
    submitBtn.disabled = true;
    msg.textContent = '';

    const refNumber = refInput.value.trim() || null;
    const rpcRes = await supabase.rpc('admin_record_payment', {
      p_billing_id: bill.id,
      p_amount: paid,
      p_payment_method: methodSel.value,
      p_reference_number: refNumber,
    });

    if (rpcRes.error) {
      const missing = /schema cache|does not exist|Could not find the function|PGRST202/i.test(
        rpcRes.error.message || ''
      );
      if (!missing) {
        submitBtn.disabled = false;
        msg.textContent = rpcRes.error.message || 'Could not record payment.';
        return;
      }

      const { error: payErr } = await supabase.from('payments').insert({
        billing_id: bill.id,
        amount: paid,
        payment_method: methodSel.value,
        reference_number: refNumber,
      });

      if (payErr) {
        submitBtn.disabled = false;
        msg.textContent = payErr.message || 'Could not record payment.';
        return;
      }

      const newPaid = Number(bill.amount_paid ?? 0) + paid;
      const newBalance = Math.max(0, Number(bill.total_amount ?? 0) - newPaid);
      const newStatus = newBalance <= 0 ? 'paid' : 'partial';

      await supabase
        .from('billing')
        .update({ amount_paid: newPaid, balance: newBalance, status: newStatus })
        .eq('id', bill.id);
    }

    submitBtn.disabled = false;
    recordPaymentDrawer.close();
    showToast({ message: `Payment of ${peso(paid)} recorded.`, tone: 'success' });
    await onSaved?.();
  });

  recordPaymentDrawer.open({ content: form, footer: [cancelBtn, submitBtn] });
}

function showPrintableReceipt(bill) {
  let dialog = document.getElementById('receiptPrintDialog');
  if (!dialog) {
    dialog = el('dialog', { id: 'receiptPrintDialog', className: 'confirm-dialog' });
    document.body.append(dialog);
  }
  dialog.textContent = '';

  const dl = el('dl', { className: 'summary' });
  [
    ['Clinic', 'DentaCare Clinic'],
    ['Patient', bill.patientName],
    ['Date', fmtDate(bill.created_at, 'short')],
    ['Treatment', bill.description],
    ['Total', peso(bill.total_amount)],
    ['Amount paid', peso(bill.amount_paid)],
    ['Remaining balance', peso(bill.balance)],
    ['Status', String(bill.status || '').toUpperCase()],
  ].forEach(([k, v]) => {
    dl.append(el('dt', { textContent: k }), el('dd', { textContent: v }));
  });

  const actions = el(
    'div',
    { className: 'confirm-dialog__actions' },
    el('button', {
      type: 'button',
      className: 'btn btn-ghost',
      textContent: 'Close',
      onclick: () => dialog.close(),
    }),
    el('button', {
      type: 'button',
      className: 'btn btn-solid',
      textContent: 'Print receipt',
      onclick: () => window.print(),
    })
  );

  dialog.append(el('h3', { textContent: 'Payment Receipt' }), dl, actions);
  dialog.showModal();
}

export function renderBillsView({ store, onRefresh }) {
  const body = document.getElementById('billBody');
  const totalsEl = document.getElementById('billTotals');
  const filterSel = document.getElementById('billFilterStatus');
  if (!body) return;

  const filter = filterSel?.value || '';
  const rows = store.bills.filter((b) => !filter || b.status === filter);

  const outstanding = rows
    .filter((b) => b.status === 'unpaid' || b.status === 'partial')
    .reduce((s, b) => s + Number(b.balance ?? 0), 0);

  if (totalsEl) {
    totalsEl.textContent = rows.length
      ? `${rows.length} bill${rows.length === 1 ? '' : 's'} shown · Outstanding balance: ${peso(outstanding)}.`
      : 'No bills match this filter.';
  }

  body.textContent = '';
  if (!rows.length) {
    body.append(
      el('tr', {}, el('td', { colSpan: 6, className: 'empty-line', textContent: 'No bills found.' }))
    );
    return;
  }

  rows.forEach((b) => {
    const actions = el('div', { className: 'row-actions' });
    if (b.status === 'unpaid' || b.status === 'partial') {
      actions.append(
        el('button', {
          type: 'button',
          className: 'row-action row-action--primary',
          textContent: 'Record payment',
          onclick: () => openRecordPaymentDrawer({ bill: b, onSaved: onRefresh }),
        })
      );
    }
    actions.append(
      el('button', {
        type: 'button',
        className: 'row-action row-action--muted',
        textContent: 'Receipt',
        onclick: () => showPrintableReceipt(b),
      })
    );

    body.append(
      el(
        'tr',
        {},
        el('td', { textContent: b.patientName }),
        el('td', { textContent: b.description }),
        el('td', { textContent: peso(b.total_amount) }),
        el('td', { textContent: peso(b.balance) }),
        el('td', {}, billStatusPill(b.status)),
        el('td', {}, actions)
      )
    );
  });
}

export function renderPatientBillingLedger({ host, patientId, store, onRefresh }) {
  if (!host) return;
  host.textContent = '';

  const bills = store.bills.filter((b) => String(b.patient_id) === String(patientId));
  const total = bills.reduce((s, b) => s + Number(b.total_amount ?? 0), 0);
  const paid = bills.reduce((s, b) => s + Number(b.amount_paid ?? 0), 0);
  const balance = bills.reduce((s, b) => s + Number(b.balance ?? 0), 0);

  const headRow = el(
    'div',
    { className: 'view-head' },
    el('p', {
      className: 'note',
      textContent: `Total billed: ${peso(total)} · Paid: ${peso(paid)} · Balance: ${peso(balance)}`,
    }),
    el('button', {
      type: 'button',
      className: 'btn btn-solid',
      textContent: '+ Create Bill',
      onclick: () => openCreateBillDrawer({ store, presetPatientId: patientId, onSaved: onRefresh }),
    })
  );

  host.append(headRow);

  if (!bills.length) {
    host.append(el('p', { className: 'x-empty', textContent: 'No billing records for this patient yet.' }));
    return;
  }

  const tbody = el('tbody');
  bills.forEach((b) => {
    const actions = el('div', { className: 'row-actions' });
    if (b.status === 'unpaid' || b.status === 'partial') {
      actions.append(
        el('button', {
          type: 'button',
          className: 'row-action row-action--primary',
          textContent: 'Record payment',
          onclick: () => openRecordPaymentDrawer({ bill: b, onSaved: onRefresh }),
        })
      );
    }
    actions.append(
      el('button', {
        type: 'button',
        className: 'row-action row-action--muted',
        textContent: 'Receipt',
        onclick: () => showPrintableReceipt(b),
      })
    );

    tbody.append(
      el(
        'tr',
        {},
        el('td', { textContent: fmtDate(b.created_at, 'short') }),
        el('td', { textContent: b.description }),
        el('td', { textContent: peso(b.total_amount) }),
        el('td', { textContent: peso(b.amount_paid) }),
        el('td', { textContent: peso(b.balance) }),
        el('td', {}, billStatusPill(b.status)),
        el('td', {}, actions)
      )
    );
  });

  const table = el(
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
          ...['Date', 'Description', 'Total', 'Paid', 'Balance', 'Status', 'Actions'].map((h) =>
            el('th', { textContent: h })
          )
        )
      ),
      tbody
    )
  );
  host.append(table);
}
