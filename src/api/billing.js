import { supabase } from './supabaseClient';

// Bills & Payments (public.billing + public.payments).
// Board: Billing table; Bill status Unpaid / Partially Paid / Paid /
// Cancelled; Payment history; Payment methods for a prototype:
// Cash, GCash, Debit/Credit Card, Other.
// Patients: read own bills/payments. Admin: full access (enforced by RLS).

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
    .select('*, appointment:appointments(starts_at, dentist:dentists(full_name), service:services(name))')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function getBill(id) {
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
  const { data, error } = await supabase
    .from('billing')
    .insert({
      patient_id: patientId ?? null,
      appointment_id: appointmentId ?? null,
      description,
      total_amount: totalAmount,
      amount_paid: 0,
      balance: totalAmount,
      status: 'unpaid',
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Admin: record a payment; keeps amount_paid / balance / status in sync. */
export async function recordPayment({ billingId, amount, paymentMethod, referenceNumber }) {
  if (paymentMethod && !PAYMENT_METHODS.includes(paymentMethod)) {
    throw new Error(`Invalid payment method "${paymentMethod}". Use: ${PAYMENT_METHODS.join(', ')}`);
  }
  const { data: bill, error: billError } = await supabase
    .from('billing')
    .select('*')
    .eq('id', billingId)
    .single();
  if (billError) throw billError;

  const { data: payment, error: payError } = await supabase
    .from('payments')
    .insert({
      billing_id: billingId,
      amount,
      payment_method: paymentMethod ?? null,
      reference_number: referenceNumber ?? null,
    })
    .select()
    .single();
  if (payError) throw payError;

  const paid = Number(bill.amount_paid ?? 0) + Number(amount);
  const total = Number(bill.total_amount ?? 0);
  const status = paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid';

  const { data: updated, error: updError } = await supabase
    .from('billing')
    .update({ amount_paid: paid, balance: total - paid, status })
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
