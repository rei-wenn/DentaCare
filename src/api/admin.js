import { supabase } from './supabaseClient.js';

const VALID_APPT_STATUSES = ['pending', 'confirmed', 'completed', 'cancelled', 'no_show'];
const VALID_INQUIRY_STATUSES = ['new', 'replied', 'archived'];
const VALID_INVENTORY_ACTIONS = ['stock_in', 'stock_out', 'adjustment'];

function isMissingRpc(error) {
  return !!error && /schema cache|does not exist|Could not find the function|PGRST202/i.test(`${error.message || ''} ${error.code || ''}`);
}

export async function getDashboardStats() {
  const { data, error } = await supabase.rpc('admin_dashboard_stats');
  if (error) throw error;
  return data;
}

export async function getTodaySchedule() {
  const { data, error } = await supabase.rpc('admin_today_schedule');
  if (error) throw error;
  return data;
}

export async function getReports(days = 7) {
  const n = Number(days);
  if (!Number.isInteger(n) || n < 1 || n > 365) {
    throw new Error('days must be an integer between 1 and 365.');
  }
  const { data, error } = await supabase.rpc('admin_reports', { p_days: n });
  if (error) throw error;
  return data;
}

export async function setAppointmentStatus({ appointmentId, status, reason = null, undo = false } = {}) {
  if (!appointmentId) throw new Error('appointmentId is required.');
  if (!VALID_APPT_STATUSES.includes(status)) {
    throw new Error(`Invalid status "${status}". Expected one of: ${VALID_APPT_STATUSES.join(', ')}`);
  }

  const { data, error } = await supabase.rpc('admin_set_appointment_status', {
    p_appointment_id: appointmentId,
    p_status: status,
    p_reason: reason ?? null,
    p_undo: Boolean(undo),
  });

  if (!error) return data;
  if (!isMissingRpc(error)) throw error;

  // Fallback for pre-Plan-04 2-argument signature
  const fallback = await supabase.rpc('admin_set_appointment_status', {
    p_appointment_id: appointmentId,
    p_status: status,
  });
  if (fallback.error) throw fallback.error;
  return fallback.data;
}

export async function bulkConfirmAppointments(appointmentIds) {
  if (!Array.isArray(appointmentIds) || appointmentIds.length === 0) {
    throw new Error('appointmentIds must be a non-empty array.');
  }

  const { data, error } = await supabase.rpc('admin_bulk_confirm_appointments', {
    p_appointment_ids: appointmentIds,
  });

  if (!error) return data;
  if (!isMissingRpc(error)) throw error;

  const outcomes = [];
  for (const id of appointmentIds) {
    try {
      await setAppointmentStatus({ appointmentId: id, status: 'confirmed' });
      outcomes.push({ id, outcome: 'confirmed', error: null });
    } catch (e) {
      outcomes.push({ id, outcome: 'failed', error: e.message });
    }
  }
  return outcomes;
}

export async function adjustInventory({ itemId, delta, action = 'adjustment', notes = null } = {}) {
  if (!itemId) throw new Error('itemId is required.');
  if (!Number.isInteger(delta) || delta === 0) {
    throw new Error('delta must be a non-zero integer.');
  }
  if (!VALID_INVENTORY_ACTIONS.includes(action)) {
    throw new Error(`Invalid inventory action "${action}". Expected: ${VALID_INVENTORY_ACTIONS.join(', ')}`);
  }

  const { data, error } = await supabase.rpc('admin_adjust_inventory', {
    p_item_id: itemId,
    p_delta: delta,
    p_action: action,
    p_notes: notes ?? null,
  });
  if (error) throw error;
  return data;
}

export async function updateInquiryStatus(id, status) {
  if (!id) throw new Error('Inquiry id is required.');
  if (!VALID_INQUIRY_STATUSES.includes(status)) {
    throw new Error(`Invalid inquiry status "${status}". Expected: ${VALID_INQUIRY_STATUSES.join(', ')}`);
  }

  const { data, error } = await supabase
    .from('inquiries')
    .update({ status })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}
