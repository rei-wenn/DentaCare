// Scoped Supabase Realtime subscription helpers with clean teardown.
// Used by Patient Portal (live appointment status updates) and Admin Dashboard.
import { supabase } from './supabase.js';

const activeChannels = new Set();
let cleanupWired = false;

function ensureUnloadCleanup() {
  if (cleanupWired || typeof window === 'undefined') return;
  cleanupWired = true;
  window.addEventListener('pagehide', () => unsubscribeAll());
}

// Subscribe to postgres_changes on a single table + optional filter.
// Returns an unsubscribe function that removes the channel cleanly.
export function subscribeTable({
  channelName,
  table,
  schema = 'public',
  event = '*',
  filter,
  onChange,
  onStatus,
}) {
  if (!table || typeof onChange !== 'function') {
    return () => {};
  }
  ensureUnloadCleanup();

  const name = channelName || `dc:${table}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
  const config = { event, schema, table };
  if (filter) config.filter = filter;

  try {
    const channel = supabase
      .channel(name)
      .on('postgres_changes', config, (payload) => {
        try {
          onChange(payload);
        } catch (err) {
          console.warn('[DentaCare Realtime] Handler error:', err);
        }
      })
      .subscribe((status) => {
        onStatus?.(status);
      });

    activeChannels.add(channel);

    return () => {
      if (!activeChannels.has(channel)) return;
      activeChannels.delete(channel);
      try {
        supabase.removeChannel(channel);
      } catch {
        // ignore teardown errors
      }
    };
  } catch (err) {
    console.warn('[DentaCare Realtime] Subscription unavailable:', err);
    return () => {};
  }
}

// Scoped subscription for a signed-in patient's appointments.
export function subscribePatientAppointments(patientId, onChange, onStatus) {
  if (!patientId) return () => {};
  return subscribeTable({
    channelName: `patient-appts-${patientId}`,
    table: 'appointments',
    filter: `patient_id=eq.${patientId}`,
    onChange,
    onStatus,
  });
}

// Scoped subscription for admin staff tables (appointments, inquiries, inventory).
export function subscribeAdminWorkspace(handlers = {}) {
  const unsubs = [];
  if (typeof handlers.onAppointments === 'function') {
    unsubs.push(
      subscribeTable({
        channelName: 'admin-appointments',
        table: 'appointments',
        onChange: handlers.onAppointments,
      })
    );
  }
  if (typeof handlers.onInquiries === 'function') {
    unsubs.push(
      subscribeTable({
        channelName: 'admin-inquiries',
        table: 'inquiries',
        onChange: handlers.onInquiries,
      })
    );
  }
  if (typeof handlers.onInventory === 'function') {
    unsubs.push(
      subscribeTable({
        channelName: 'admin-inventory',
        table: 'inventory',
        onChange: handlers.onInventory,
      })
    );
  }
  if (typeof handlers.onEmailOutbox === 'function') {
    unsubs.push(
      subscribeTable({
        channelName: 'admin-email-outbox',
        table: 'email_outbox',
        onChange: handlers.onEmailOutbox,
      })
    );
  }
  return () => unsubs.forEach((fn) => fn());
}

export function unsubscribeAll() {
  for (const channel of [...activeChannels]) {
    activeChannels.delete(channel);
    try {
      supabase.removeChannel(channel);
    } catch {
      // ignore
    }
  }
}
