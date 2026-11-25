import { supabase } from './supabaseClient.js';

function isMissingRpc(error) {
  return !!error && /schema cache|does not exist|Could not find the function|PGRST202/i.test(`${error.message || ''} ${error.code || ''}`);
}

// Bills & Payments (public.billing + public.payments).
// Board: Billing table; Bill status Unpaid / Partially Paid / Paid /
// Cancelled; Payment history; Payment methods:
// Cash, GCash, Debit/Credit Card, Other.

// ---------- PART 1: Status labels, payment methods, status input ----------
export const PAYMENT_METHODS = ['Cash', 'GCash', 'Debit/Credit Card', 'Other'];

export const BILL_STATUS_LABELS = {
  unpaid: 'Unpaid',
  partial: 'Partially Paid',
  partially_paid: 'Partially Paid',
  paid: 'Paid',
  cancelled: 'Cancelled',
};

// Accepts DB values or board labels ("Partially Paid", "partially_paid").
export function normalizeBillStatus(input) {
  if (!input) return undefined;
  const k = String(input).toLowerCase().replace(/[\s_]+/g, '');
  if (k === 'unpaid') return 'unpaid';
  if (k === 'partial' || k === 'partiallypaid') return 'partial';
  if (k === 'paid') return 'paid';
  if (k === 'cancelled' || k === 'canceled') return 'cancelled';
  throw new Error(`Invalid bill status "${input}". Use: Unpaid, Partially Paid, Paid, Cancelled`);
}

export const billStatusLabel = (status) => BILL_STATUS_LABELS[status] ?? status;

// ---------- PART 2: My bills (patient) ----------
export async function getMyBills() {
  const { data, error } = await supabase
    .from('billing')
    .select('*, appointment:appointments(starts_at, dentist:dentists!appointments_dentist_id_fkey(full_name), service:services(name))')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function getBill(id) {
  if (!id) throw new Error('Bill id is required.');
  const { data, error } = await supabase
    .from('billing')
    .select('*, payments(*)')
    .eq('id', id)
    .single();
  if (error) throw error;
  return data;
}

// --- admin ---

// ---------- PART 3: Admin bill lists (all / outstanding) ----------
export async function listAllBills({ status } = {}) {
  let q = supabase
    .from('billing')
    .select('*, patient:profiles(full_name, email)')
    .order('created_at', { ascending: false });
  const dbStatus = normalizeBillStatus(status);
  if (dbStatus) q = q.eq('status', dbStatus);
  const { data, error } = await q;
  if (error) throw error;
  return data;
}

// Board: Number/value of outstanding bills.
export async function getOutstandingBills() {
  const { data, error } = await supabase
    .from('billing')
    .select('*, patient:profiles(full_name, email)')
    .in('status', ['unpaid', 'partial'])
    .order('created_at', { ascending: false });
  if (error) throw error;
  const total = data.reduce((sum, b) => sum + Number(b.balance ?? 0), 0);
  return { bills: data, count: data.length, total };
}

// ---------- PART 4: Create bill + record payment (admin) ----------
export async function createBill({ patientId, appointmentId, description, totalAmount }) {
  const cleanDesc = String(description ?? '').trim();
  if (!cleanDesc) throw new Error('description is required.');
  const amountNum = Number(totalAmount);
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    throw new Error('totalAmount must be a positive number.');
  }

  const rpcRes = await supabase.rpc('admin_create_bill', {
    p_patient_id: patientId ?? null,
    p_appointment_id: appointmentId ?? null,
    p_description: cleanDesc,
    p_total_amount: amountNum,
  });

  if (!rpcRes.error) return rpcRes.data;
  if (!isMissingRpc(rpcRes.error)) throw rpcRes.error;

  const { data, error } = await supabase
    .from('billing')
    .insert({
      patient_id: patientId ?? null,
      appointment_id: appointmentId ?? null,
      description: cleanDesc,
      total_amount: amountNum,
      amount_paid: 0,
      balance: amountNum,
      status: 'unpaid',
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Admin: record a payment atomically via admin_record_payment RPC (with fallback). */
export async function recordPayment({ billingId, amount, paymentMethod, referenceNumber }) {
  if (!billingId) throw new Error('billingId is required.');
  const amountNum = Number(amount);
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    throw new Error('amount must be a positive number.');
  }
  if (paymentMethod && !PAYMENT_METHODS.includes(paymentMethod)) {
    throw new Error(`Invalid payment method "${paymentMethod}". Use: ${PAYMENT_METHODS.join(', ')}`);
  }

  const rpcRes = await supabase.rpc('admin_record_payment', {
    p_billing_id: billingId,
    p_amount: amountNum,
    p_payment_method: paymentMethod ?? 'Cash',
    p_reference_number: referenceNumber ?? null,
  });

  if (!rpcRes.error) return rpcRes.data;
  if (!isMissingRpc(rpcRes.error)) throw rpcRes.error;

  const { data: bill, error: billError } = await supabase
    .from('billing')
    .select('*')
    .eq('id', billingId)
    .single();
  if (billError) throw billError;

  if (bill.status === 'cancelled') {
    throw new Error('Cannot record payment against a cancelled bill.');
  }
  const currentBalance = Number(bill.balance ?? 0);
  if (amountNum > currentBalance) {
    throw new Error(`Payment amount (${amountNum}) exceeds remaining balance (${currentBalance}).`);
  }

  const { data: payment, error: payError } = await supabase
    .from('payments')
    .insert({
      billing_id: billingId,
      amount: amountNum,
      payment_method: paymentMethod ?? null,
      reference_number: referenceNumber ?? null,
    })
    .select()
    .single();
  if (payError) throw payError;

  const paid = Number(bill.amount_paid ?? 0) + amountNum;
  const total = Number(bill.total_amount ?? 0);
  const status = paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid';

  const { data: updated, error: updError } = await supabase
    .from('billing')
    .update({ amount_paid: paid, balance: Math.max(0, total - paid), status })
    .eq('id', billingId)
    .select()
    .single();
  if (updError) throw updError;

  return { payment, bill: updated };
}

// ---------- PART 5: Payment history + today's revenue ----------
export async function listPayments({ billingId } = {}) {
  let q = supabase
    .from('payments')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);
  if (billingId) q = q.eq('billing_id', billingId);
  const { data, error } = await q;
  if (error) throw error;
  return data;
}

// Board: Payment history (per patient, newest first).
export async function getPatientPaymentHistory(patientId) {
  const { data: bills, error: billsError } = await supabase
    .from('billing')
    .select('id')
    .eq('patient_id', patientId);
  if (billsError) throw billsError;
  if (!bills.length) return [];
  const { data, error } = await supabase
    .from('payments')
    .select('*, billing:billing(description, patient_id)')
    .in('billing_id', bills.map((b) => b.id))
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

// Board: Payments received today / Today's revenue (admin).
export async function getTodaysRevenue(date = new Date()) {
  const manila = new Date(date).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const next = new Date(`${manila}T12:00:00+08:00`);
  next.setDate(next.getDate() + 1);
  const nextDay = next.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const { data, error } = await supabase
    .from('payments')
    .select('amount')
    .gte('created_at', `${manila}T00:00:00+08:00`)
    .lt('created_at', `${nextDay}T00:00:00+08:00`);
  if (error) throw error;
  const total = data.reduce((sum, p) => sum + Number(p.amount ?? 0), 0);
  return { payments: data.length, revenue: total };
}
