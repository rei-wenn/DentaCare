// Stock tab logic with no imports (tested in tests/admin-stock.test.js): the status
// pill for an item, its stock level, and the search + "Show" filter.
export function itemAlertState(item, todayStr) {
  if (item.expiry_date && item.expiry_date <= todayStr) return 'expired';
  if (item.qty <= 0) return 'out of stock';
  if (item.expiry_date) {
    const limit = new Date();
    limit.setDate(limit.getDate() + 30);
    if (item.expiry_date <= limit.toISOString().slice(0, 10)) return 'near expiration';
  }
  if ((item.min ?? 0) > 0 && item.qty <= item.min) return 'low stock';
  return null;
}

/**
 * Stock level from inventory.quantity and inventory.min_stock_level alone:
 * 'out' at 0 or below, 'low' above 0 but at or below the minimum (when one is set),
 * else 'ok'.
 */
export function stockLevel(item) {
  const qty = Number(item.qty ?? 0);
  const min = Number(item.min ?? 0);
  if (qty <= 0) return 'out';
  if (min > 0 && qty <= min) return 'low';
  return 'ok';
}

/**
 * The Stock tab's search and "Show" filter. The dashboard already loads every
 * inventory row (quantity and min_stock_level included), and PostgREST cannot compare
 * two columns, so filtering happens here on those rows rather than in a new query.
 * show: '' (all items) | 'low' | 'out' | 'expiring' (expired or within 30 days).
 */
export function filterStock(items, { query = '', show = '' } = {}, todayStr) {
  const q = String(query).trim().toLowerCase();
  return (items || []).filter((item) => {
    if (q && ![item.name, item.category, item.supplier].some((v) => String(v || '').toLowerCase().includes(q))) return false;
    if (show === 'low' || show === 'out') return stockLevel(item) === show;
    if (show === 'expiring') return ['expired', 'near expiration'].includes(itemAlertState(item, todayStr));
    return true;
  });
}

// Movement names in plain words. Databases may hold either wording (restock / usage
// or stock_in / stock_out); both read the same in the log.
const MOVEMENT_LABELS = {
  restock: 'Stock in',
  stock_in: 'Stock in',
  usage: 'Used',
  stock_out: 'Used',
  waste: 'Waste',
  expired: 'Expired',
  adjustment: 'Count adjusted',
};

export function movementLabel(action) {
  return MOVEMENT_LABELS[action] || String(action || 'Movement').replace(/_/g, ' ');
}

/** One log line: "Nov 26 · Stock in +20 (9 → 29) — Supplier delivery". */
export function movementLine(entry, dateLabel) {
  const change = Number(entry.change_amount ?? entry.quantity_changed ?? 0);
  const sign = change > 0 ? `+${change}` : String(change);
  const counts =
    Number.isFinite(entry.old_quantity) && Number.isFinite(entry.new_quantity) ? ` (${entry.old_quantity} → ${entry.new_quantity})` : '';
  return `${dateLabel} · ${movementLabel(entry.action)} ${sign}${counts}${entry.notes ? ` — ${entry.notes}` : ''}`;
}

/** What the Log row says when inventory_logs cannot be read. */
export function movementLogError(error) {
  if (error?.code === '42501') {
    return 'Movement log unavailable: the database does not let staff read it yet. Run the inventory log access fix (supabase/migrations/20261134000000_inventory_logs_staff_access.sql) in the Supabase SQL Editor.';
  }
  return `Movement log unavailable: ${error?.message || 'unknown error'}.`;
}
