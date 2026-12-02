// Admin Bills & Payments module (extracted from admin.js).
// Supports "+ Create Bill" drawer, "Record Payment" drawer (Cash / GCash / Card / Bank Transfer),
// status filtering, printable receipt dialog, and patient billing ledger tab.
import { supabase } from '../core/supabase.js';
import { fmtDate, peso } from '../core/format.js';
import { CLINIC_PHONE, CLINIC_EMAIL } from '../core/clinic-contact.js';
import { createDrawer } from '../components/drawer.js';
import { showToast } from '../components/toast.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const CLINIC_ADDRESS = 'Alangilan, Batangas, Philippines';

function svgEl(tag, attrs = {}, ...kids) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  node.append(...kids);
  return node;
}

function receiptToothMark() {
  return svgEl(
    'svg',
    { width: 26, height: 26, viewBox: '0 0 32 32', class: 'receipt-logo', 'aria-hidden': 'true' },
    svgEl('path', {
      d: 'M16 5c-2-2-6-2.5-8.5 0C5 7.5 5.5 11 6.5 14c1 3 1.5 5 2 8 .4 2.5 1.4 5 3 5s2-3 2.5-5c.3-1.2 1-2 2-2s1.7.8 2 2c.5 2 1 5 2.5 5s2.6-2.5 3-5c.5-3 1-5 2-8 1-3 1.5-6.5-1-9-2.5-2.5-6.5-2-8.5 0z',
      fill: 'currentColor',
    })
  );
}

function receiptPrintIcon() {
  return svgEl(
    'svg',
    {
      width: 15,
      height: 15,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svgEl('path', { d: 'M6 9V2h12v7' }),
    svgEl('path', { d: 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2' }),
    svgEl('rect', { x: 6, y: 14, width: 12, height: 8 })
  );
}

function receiptCloseIcon() {
  return svgEl(
    'svg',
    {
      width: 16,
      height: 16,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svgEl('path', { d: 'M18 6 6 18' }),
    svgEl('path', { d: 'm6 6 12 12' })
  );
}

function receiptCodeOf(bill) {
  const raw = String(bill?.id || '').replace(/[^a-zA-Z0-9]/g, '');
  if (!raw) return 'OR-000000';
  if (/^\d+$/.test(raw)) return `OR-${raw.padStart(6, '0')}`;
  return `OR-${raw.slice(0, 8).toUpperCase()}`;
}

function fmtReceiptDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fmtDate(iso, 'record');
  const datePart = fmtDate(iso, 'record');
  const timePart = d.toLocaleTimeString('en-PH', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Manila',
  });
  return `${datePart} · ${timePart}`;
}

function receiptBarcodeSvg(code) {
  const bars = [];
  let x = 2;
  // Start guard bars
  bars.push(svgEl('rect', { x, y: 0, width: 2, height: 34 }));
  x += 4;
  bars.push(svgEl('rect', { x, y: 0, width: 1, height: 34 }));
  x += 3;

  const text = String(code || 'OR000000');
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const w1 = (c & 1) ? 2.2 : 1.1;
    const g1 = (c & 2) ? 2.0 : 1.2;
    const w2 = (c & 4) ? 2.6 : 1.2;
    const g2 = (c & 8) ? 2.2 : 1.3;
    const w3 = (c & 16) ? 1.8 : 1.0;
    bars.push(svgEl('rect', { x, y: 0, width: w1, height: 30 }));
    x += w1 + g1;
    bars.push(svgEl('rect', { x, y: 0, width: w2, height: 30 }));
    x += w2 + g2;
    bars.push(svgEl('rect', { x, y: 0, width: w3, height: 30 }));
    x += w3 + 1.8;
  }

  // End guard bars
  bars.push(svgEl('rect', { x, y: 0, width: 1, height: 34 }));
  x += 3;
  bars.push(svgEl('rect', { x, y: 0, width: 2, height: 34 }));
  x += 4;

  return svgEl(
    'svg',
    {
      class: 'receipt-barcode',
      viewBox: `0 0 ${Math.ceil(x)} 34`,
      preserveAspectRatio: 'xMidYMid meet',
      'aria-hidden': 'true',
    },
    ...bars
  );
}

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

const METHOD_LABEL = {
  cash: 'Cash',
  gcash: 'GCash',
  card: 'Card',
  bank_transfer: 'Bank Transfer',
};

function initialsOf(name) {
  const parts = String(name || 'P').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return (parts[0]?.slice(0, 2) || 'P').toUpperCase();
}

function buildBillKpi({ label, value, sub, tone = '' }) {
  const head = el('div', { className: 'stat-head' }, el('span', { className: 'lbl', textContent: label }));
  const numCls = tone === 'due' ? 'num bill-kpi-due' : 'num';
  const stat = el('div', { className: 'stat' }, head, el('span', { className: numCls, textContent: value }));
  if (sub) {
    stat.append(el('div', { className: 'stat-meta' }, el('span', { className: 'stat-sub', textContent: sub })));
  }
  return stat;
}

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
      width: '32rem',
    });
  }
  if (!recordPaymentDrawer) {
    recordPaymentDrawer = createDrawer({
      id: 'recordPaymentDrawer',
      title: 'Record Payment',
      subtitle: 'Log Cash, GCash, Card, or Bank Transfer with optional reference number.',
      width: '30rem',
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
    el(
      'div',
      { className: 'modal-form-grid' },
      el('label', { textContent: 'Payment amount (PHP ₱)' }, amountInput),
      el('label', { textContent: 'Payment method' }, methodSel)
    ),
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

function showPrintableReceipt(bill, store = null) {
  let dialog = document.getElementById('receiptPrintDialog');
  if (!dialog) {
    dialog = el('dialog', { id: 'receiptPrintDialog', className: 'receipt-dialog' });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });
    document.body.append(dialog);
  }
  dialog.className = 'receipt-dialog';
  dialog.textContent = '';

  const statusKey = String(bill.status || 'unpaid').toLowerCase();
  const receiptCode = receiptCodeOf(bill);
  const patient = store?.patients?.find((p) => String(p.id) === String(bill.patient_id)) || null;
  const billPayments = (store?.payments || [])
    .filter((p) => String(p.billing_id) === String(bill.id))
    .slice()
    .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));

  const methodsUsed = [
    ...new Set(
      billPayments
        .map((p) => METHOD_LABEL[p.payment_method] || p.payment_method)
        .filter(Boolean)
    ),
  ];

  const docTitleText =
    statusKey === 'cancelled'
      ? 'Voided Receipt'
      : statusKey === 'unpaid'
        ? 'Billing Statement'
        : 'Official Payment Receipt';

  const stampLabel = {
    paid: 'Paid in Full',
    partial: 'Partial Payment',
    unpaid: 'Unpaid',
    cancelled: 'Voided',
  }[statusKey] || statusKey.toUpperCase();

  // Top utility bar (screen only)
  const closeTopBtn = el(
    'button',
    {
      type: 'button',
      className: 'receipt-dialog__close',
      ariaLabel: 'Close receipt',
      onclick: () => dialog.close(),
    },
    receiptCloseIcon()
  );
  const topBar = el(
    'div',
    { className: 'receipt-dialog__bar' },
    el('span', { className: 'receipt-dialog__bar-title', textContent: 'Receipt preview' }),
    closeTopBtn
  );

  // Clinic letterhead
  const head = el(
    'header',
    { className: 'receipt-head' },
    el('div', { className: 'receipt-brand' }, receiptToothMark(), el('h3', { className: 'receipt-clinic-name', textContent: 'DentaCare Clinic' })),
    el('p', { className: 'receipt-clinic-line', textContent: CLINIC_ADDRESS }),
    el('p', { className: 'receipt-clinic-line', textContent: `${CLINIC_PHONE} · ${CLINIC_EMAIL}` })
  );

  // Metadata rows
  const metaRows = [
    ['Receipt No.', receiptCode, true],
    ['Date Issued', fmtReceiptDateTime(bill.created_at), false],
    ['Patient', bill.patientName || patient?.name || 'Patient', false],
  ];
  if (patient?.phone) {
    metaRows.push(['Contact', patient.phone, true]);
  }
  if (methodsUsed.length) {
    metaRows.push(['Payment Method', methodsUsed.join(', '), false]);
  }

  const metaDl = el('dl', { className: 'receipt-meta' });
  metaRows.forEach(([label, val, isMono]) => {
    metaDl.append(
      el(
        'div',
        { className: 'receipt-meta-row' },
        el('dt', { textContent: label }),
        el('dd', { className: isMono ? 'receipt-mono' : '', textContent: val })
      )
    );
  });

  // Itemized service block
  const itemsBlock = el(
    'section',
    { className: 'receipt-items', ariaLabel: 'Billed items' },
    el(
      'div',
      { className: 'receipt-section-head' },
      el('span', { textContent: 'Treatment / Description' }),
      el('span', { textContent: 'Amount' })
    ),
    el(
      'div',
      { className: 'receipt-line' },
      el('div', {}, el('span', { className: 'receipt-line-main', textContent: bill.description || 'Dental treatment' })),
      el('span', { className: 'receipt-line-amt', textContent: peso(bill.total_amount) })
    )
  );

  // Individual payments logged against this bill
  const paidAmt = Number(bill.amount_paid ?? 0);
  const balAmt = Number(bill.balance ?? 0);
  if (billPayments.length || paidAmt > 0) {
    const paySection = el(
      'div',
      { className: 'receipt-payments' },
      el(
        'div',
        { className: 'receipt-section-head' },
        el('span', { textContent: 'Payments Received' }),
        el('span', { textContent: 'Applied' })
      )
    );

    if (billPayments.length) {
      billPayments.forEach((p) => {
        const mLabel = METHOD_LABEL[p.payment_method] || p.payment_method || 'Payment';
        const subParts = [];
        if (p.created_at) subParts.push(fmtDate(p.created_at, 'short'));
        if (p.reference_number) subParts.push(`Ref: ${p.reference_number}`);
        const left = el('div', {}, el('span', { className: 'receipt-line-main', textContent: mLabel }));
        if (subParts.length) {
          left.append(el('span', { className: 'receipt-line-sub receipt-mono', textContent: subParts.join(' · ') }));
        }
        paySection.append(
          el(
            'div',
            { className: 'receipt-line' },
            left,
            el('span', { className: 'receipt-line-amt receipt-line-amt--credit', textContent: `−${peso(p.amount)}` })
          )
        );
      });
    } else {
      paySection.append(
        el(
          'div',
          { className: 'receipt-line' },
          el('div', {}, el('span', { className: 'receipt-line-main', textContent: 'Payment received' })),
          el('span', { className: 'receipt-line-amt receipt-line-amt--credit', textContent: `−${peso(paidAmt)}` })
        )
      );
    }

    itemsBlock.append(paySection);
  }

  // Totals summary
  const grandRowClass =
    statusKey === 'paid'
      ? 'receipt-total-row receipt-total-row--grand receipt-total-row--settled'
      : statusKey === 'cancelled'
        ? 'receipt-total-row receipt-total-row--grand'
        : 'receipt-total-row receipt-total-row--grand receipt-total-row--due';

  const grandLabel =
    statusKey === 'paid'
      ? 'Balance Due'
      : statusKey === 'cancelled'
        ? 'Receipt Status'
        : 'Balance Due';
  const grandValue =
    statusKey === 'cancelled'
      ? 'Voided'
      : peso(balAmt);

  const totalsBlock = el(
    'section',
    { className: 'receipt-totals', ariaLabel: 'Payment summary' },
    el('div', { className: 'receipt-total-row' }, el('span', { textContent: 'Total Billed' }), el('strong', { textContent: peso(bill.total_amount) })),
    el('div', { className: 'receipt-total-row' }, el('span', { textContent: 'Total Paid' }), el('strong', { textContent: peso(paidAmt) })),
    el('div', { className: grandRowClass }, el('span', { textContent: grandLabel }), el('strong', { textContent: grandValue }))
  );

  // Rubber status stamp
  const stampWrap = el(
    'div',
    { className: 'receipt-stamp-wrap' },
    el('span', {
      className: `receipt-stamp receipt-stamp--${statusKey in BILL_STATUS_TONE ? statusKey : 'unpaid'}`,
      textContent: stampLabel,
    })
  );

  // Barcode & official footer
  const footer = el(
    'footer',
    { className: 'receipt-footer' },
    receiptBarcodeSvg(receiptCode),
    el('span', { className: 'receipt-barcode-code receipt-mono', textContent: receiptCode }),
    el('p', { className: 'receipt-thanks', textContent: 'Thank you for trusting DentaCare Clinic.' }),
    el('p', { className: 'receipt-note', textContent: 'Please keep this receipt for your records.' })
  );

  const paper = el(
    'article',
    { className: 'receipt-paper', ariaLabel: `${docTitleText} ${receiptCode}` },
    head,
    el('hr', { className: 'receipt-rule' }),
    el('p', {
      className: statusKey === 'cancelled' ? 'receipt-doc-title receipt-doc-title--void' : 'receipt-doc-title',
      textContent: docTitleText,
    }),
    metaDl,
    el('hr', { className: 'receipt-rule' }),
    itemsBlock,
    el('hr', { className: 'receipt-rule' }),
    totalsBlock,
    stampWrap,
    el('hr', { className: 'receipt-rule' }),
    footer
  );

  const actions = el(
    'div',
    { className: 'receipt-dialog__actions' },
    el('button', {
      type: 'button',
      className: 'btn btn-ghost',
      textContent: 'Close',
      onclick: () => dialog.close(),
    }),
    el(
      'button',
      {
        type: 'button',
        className: 'btn btn-solid',
        onclick: () => window.print(),
      },
      receiptPrintIcon(),
      el('span', { textContent: 'Print receipt' })
    )
  );

  dialog.append(topBar, el('div', { className: 'receipt-stage' }, paper), actions);
  dialog.showModal();
}

export function renderBillsView({
  store,
  statusFilter = '',
  search = '',
  sort = 'newest',
  page = 1,
  pageSize = 20,
  onRefresh,
}) {
  const body = document.getElementById('billBody');
  const totalsEl = document.getElementById('billTotals');
  const summaryNote = document.getElementById('billSummaryNote');
  const kpiHost = document.getElementById('billKpis');
  if (!body) return { totalPages: 1, filteredCount: 0 };

  const all = store.bills || [];

  // Index latest payment method per bill for subtle context in the table
  const payMethodByBill = new Map();
  for (const p of store.payments || []) {
    if (p.billing_id && !payMethodByBill.has(p.billing_id)) {
      payMethodByBill.set(p.billing_id, p.payment_method);
    }
  }

  // Counts & KPI aggregates across all clinic bills
  const counts = { all: all.length, unpaid: 0, partial: 0, paid: 0, cancelled: 0 };
  let totalOutstanding = 0;
  let totalCollected = 0;
  let totalBilledActive = 0;

  for (const b of all) {
    const st = String(b.status || 'unpaid').toLowerCase();
    if (st in counts) counts[st] += 1;
    if (st !== 'cancelled') {
      totalBilledActive += Number(b.total_amount ?? 0);
      totalCollected += Number(b.amount_paid ?? 0);
    }
    if (st === 'unpaid' || st === 'partial') {
      totalOutstanding += Number(b.balance ?? 0);
    }
  }

  const openCount = counts.unpaid + counts.partial;
  const collectionRate = totalBilledActive > 0 ? Math.round((totalCollected / totalBilledActive) * 100) : 0;

  if (summaryNote) {
    summaryNote.textContent = !all.length
      ? ''
      : openCount > 0
        ? `${openCount} open bill${openCount === 1 ? '' : 's'} · ${peso(totalOutstanding)} outstanding`
        : 'All clinic bills settled';
  }

  if (kpiHost) {
    kpiHost.textContent = '';
    kpiHost.append(
      buildBillKpi({
        label: 'Outstanding balance',
        value: peso(totalOutstanding),
        sub: openCount > 0 ? `${openCount} open bill${openCount === 1 ? '' : 's'}` : 'All balances settled',
        tone: totalOutstanding > 0 ? 'due' : '',
      }),
      buildBillKpi({
        label: 'Open bills',
        value: String(openCount),
        sub: `${counts.unpaid} unpaid · ${counts.partial} partial`,
      }),
      buildBillKpi({
        label: 'Total collected',
        value: peso(totalCollected),
        sub: totalBilledActive > 0 ? `${collectionRate}% of ${peso(totalBilledActive)}` : 'No active charges',
      }),
      buildBillKpi({
        label: 'Settled bills',
        value: String(counts.paid),
        sub: `of ${all.length} total bill${all.length === 1 ? '' : 's'}`,
      })
    );
  }

  const setCount = (id, n) => {
    const node = document.getElementById(id);
    if (node) node.textContent = String(n);
  };
  setCount('billCountAll', counts.all);
  setCount('billCountUnpaid', counts.unpaid);
  setCount('billCountPartial', counts.partial);
  setCount('billCountPaid', counts.paid);
  setCount('billCountCancelled', counts.cancelled);

  document.querySelectorAll('#billStatusPills .appt-status-pill').forEach((pill) => {
    pill.setAttribute('aria-pressed', String((pill.dataset.status ?? '') === statusFilter));
  });

  const q = String(search || '').trim().toLowerCase();
  const filtered = all.filter((b) => {
    if (statusFilter && b.status !== statusFilter) return false;
    if (q) {
      const method = METHOD_LABEL[payMethodByBill.get(b.id)] || '';
      const hay = `${b.patientName} ${b.description} ${b.status} ${method}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sort === 'balance') {
      return Number(b.balance ?? 0) - Number(a.balance ?? 0) || String(b.created_at || '').localeCompare(String(a.created_at || ''));
    }
    if (sort === 'total') {
      return Number(b.total_amount ?? 0) - Number(a.total_amount ?? 0) || String(b.created_at || '').localeCompare(String(a.created_at || ''));
    }
    if (sort === 'patient') {
      return String(a.patientName || '').localeCompare(String(b.patientName || ''));
    }
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });

  const filteredOutstanding = filtered
    .filter((b) => b.status === 'unpaid' || b.status === 'partial')
    .reduce((s, b) => s + Number(b.balance ?? 0), 0);

  if (totalsEl) {
    totalsEl.textContent = filtered.length
      ? `${filtered.length} bill${filtered.length === 1 ? '' : 's'} · ${peso(filteredOutstanding)} due`
      : 'No matching bills';
  }

  const safeSize = Math.max(1, Number(pageSize) || 20);
  const totalPages = Math.max(1, Math.ceil(filtered.length / safeSize));
  const currentPage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const startIdx = (currentPage - 1) * safeSize;
  const visible = filtered.slice(startIdx, startIdx + safeSize);

  const pageInfo = document.getElementById('billPageInfo');
  const pagerControls = document.getElementById('billPagerControls');
  const pageNum = document.getElementById('billPageNum');
  const prevBtn = document.getElementById('billPrevPage');
  const nextBtn = document.getElementById('billNextPage');

  if (pageInfo) {
    pageInfo.textContent = filtered.length
      ? `Showing ${startIdx + 1}–${startIdx + visible.length} of ${filtered.length} bill${filtered.length === 1 ? '' : 's'}`
      : '0 bills';
  }
  if (pagerControls) pagerControls.hidden = filtered.length === 0;
  if (pageNum) pageNum.textContent = `Page ${currentPage} of ${totalPages}`;
  if (prevBtn) prevBtn.disabled = currentPage <= 1;
  if (nextBtn) nextBtn.disabled = currentPage >= totalPages;

  body.textContent = '';
  if (!visible.length) {
    const emptyMsg = q || statusFilter ? 'No bills match the current filter.' : 'No bills recorded yet.';
    body.append(el('tr', {}, el('td', { colSpan: 6, className: 'empty-line', textContent: emptyMsg })));
    return { totalPages, filteredCount: 0 };
  }

  visible.forEach((b) => {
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
        onclick: () => showPrintableReceipt(b, store),
      })
    );

    const nameNode = b.patient_id
      ? el('a', {
          className: 'pat-name-link',
          href: `admin/patient.html?id=${encodeURIComponent(b.patient_id)}`,
          textContent: b.patientName,
        })
      : el('span', { className: 'cell-main', textContent: b.patientName });

    const patientCell = el(
      'div',
      { className: 'pat-cell' },
      el('span', { className: 'desk-initials pat-avatar', textContent: initialsOf(b.patientName), ariaHidden: 'true' }),
      el(
        'div',
        { className: 'pat-cell-info' },
        nameNode,
        el('span', { className: 'pat-sub num', textContent: b.created_at ? fmtDate(b.created_at, 'short') : '—' })
      )
    );

    const methodKey = payMethodByBill.get(b.id);
    const methodLabel = methodKey ? METHOD_LABEL[methodKey] || methodKey : '';
    const descParts = [el('span', { className: 'cell-main', textContent: b.description || 'Dental treatment' })];
    if (methodLabel) {
      descParts.push(el('span', { className: 'rev-method-chip bill-method-chip', textContent: methodLabel }));
    }

    const paidAmt = Number(b.amount_paid ?? 0);
    const balAmt = Number(b.balance ?? 0);
    const totalCell = el('td', {}, el('span', { className: 'cell-main num', textContent: peso(b.total_amount) }));
    if (paidAmt > 0 && balAmt > 0 && b.status !== 'cancelled') {
      totalCell.append(el('span', { className: 'cell-sub num', textContent: `Paid ${peso(paidAmt)}` }));
    }

    let balanceNode;
    if (b.status === 'cancelled') {
      balanceNode = el('span', { className: 'pat-balance pat-balance--clear', textContent: '—' });
    } else if (balAmt > 0) {
      balanceNode = el('span', { className: 'pat-balance pat-balance--due num', textContent: peso(balAmt) });
    } else {
      balanceNode = el('span', { className: 'pat-balance pat-balance--clear', textContent: 'Settled' });
    }

    body.append(
      el(
        'tr',
        {},
        el('td', {}, patientCell),
        el('td', {}, ...descParts),
        totalCell,
        el('td', {}, balanceNode),
        el('td', {}, billStatusPill(b.status)),
        el('td', {}, actions)
      )
    );
  });

  return { totalPages, filteredCount: filtered.length };
}

export function renderPatientBillingLedger({ host, patientId, store, onRefresh }) {
  if (!host) return;
  host.textContent = '';

  const bills = store.bills.filter((b) => String(b.patient_id) === String(patientId));

  // Billed and balance already head the record; this tab only adds the bill itself.
  host.append(
    el(
      'div',
      { className: 'record-toolbar' },
      el('button', {
        type: 'button',
        className: 'btn btn-ghost',
        textContent: 'Create bill',
        onclick: () => openCreateBillDrawer({ store, presetPatientId: patientId, onSaved: onRefresh }),
      })
    )
  );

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
        onclick: () => showPrintableReceipt(b, store),
      })
    );

    tbody.append(
      el(
        'tr',
        {},
        el('td', { className: 'num', textContent: fmtDate(b.created_at, 'record') }),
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
