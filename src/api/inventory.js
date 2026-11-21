import { supabase } from './supabaseClient.js';

// Medicine and Supplies (public.inventory + public.inventory_logs).
// Board table columns: Item, Category, Current stock, Minimum stock,
// Unit stock, Status. Add item form: Item name, Category, Description,
// Unit, Current quantity, Minimum stock level, Supplier, Expiration date.
// Reads: any signed-in user. Writes/logs: admin only (enforced by RLS).

const FLOW_COLUMNS = ['category', 'description', 'supplier', 'min_stock_level'];

function isMissingColumn(error) {
  return !!error && /column .* does not exist|schema cache|PGRST204/i.test(`${error.message} ${error.code}`);
}

function isMissingRpc(error) {
  return !!error && /schema cache|does not exist|Could not find the function|PGRST202/i.test(`${error.message || ''} ${error.code || ''}`);
}

function stripFlowColumns(payload) {
  const next = { ...payload };
  for (const c of FLOW_COLUMNS) delete next[c];
  return next;
}

// ---------- PART 1: Read stock ----------
export async function listInventory() {
  const { data, error } = await supabase
    .from('inventory')
    .select('*')
    .order('item_name');
  if (error) throw error;
  return data;
}

export async function getInventoryItem(id) {
  if (!id) throw new Error('itemId is required.');
  const { data, error } = await supabase
    .from('inventory')
    .select('*')
    .eq('id', id)
    .single();
  if (error) throw error;
  return data;
}

// ---------- PART 2: Add / edit / delete items (admin) ----------
export async function createInventoryItem({
  itemName, category, description, quantity = 0, unit,
  minStockLevel = 0, supplier, expiryDate,
}) {
  const cleanName = String(itemName ?? '').trim();
  if (!cleanName) throw new Error('Item name is required.');
  const qtyNum = Number(quantity);
  if (!Number.isFinite(qtyNum) || qtyNum < 0) {
    throw new Error('quantity must be a non-negative number.');
  }
  const minNum = Number(minStockLevel);
  if (!Number.isFinite(minNum) || minNum < 0) {
    throw new Error('minStockLevel must be a non-negative number.');
  }

  const payload = {
    item_name: cleanName,
    category: category ?? null,
    description: description ?? null,
    quantity: qtyNum,
    unit: unit ?? null,
    min_stock_level: minNum,
    supplier: supplier ?? null,
    expiry_date: expiryDate ?? null,
  };
  let { data, error } = await supabase.from('inventory').insert(payload).select().single();
  if (isMissingColumn(error)) {
    ({ data, error } = await supabase.from('inventory').insert(stripFlowColumns(payload)).select().single());
  }
  if (error) throw error;
  return data;
}

export async function updateInventoryItem(id, {
  itemName, category, description, unit, minStockLevel, supplier, expiryDate,
}) {
  if (!id) throw new Error('itemId is required.');
  const patch = {};
  if (itemName !== undefined) {
    const clean = String(itemName).trim();
    if (!clean) throw new Error('Item name cannot be empty.');
    patch.item_name = clean;
  }
  if (category !== undefined) patch.category = category;
  if (description !== undefined) patch.description = description;
  if (unit !== undefined) patch.unit = unit;
  if (minStockLevel !== undefined) {
    const minNum = Number(minStockLevel);
    if (!Number.isFinite(minNum) || minNum < 0) throw new Error('minStockLevel must be non-negative.');
    patch.min_stock_level = minNum;
  }
  if (supplier !== undefined) patch.supplier = supplier;
  if (expiryDate !== undefined) patch.expiry_date = expiryDate;
  let { data, error } = await supabase.from('inventory').update(patch).eq('id', id).select().single();
  if (isMissingColumn(error)) {
    ({ data, error } = await supabase.from('inventory').update(stripFlowColumns(patch)).eq('id', id).select().single());
  }
  if (error) throw error;
  return data;
}

export async function deleteInventoryItem(id) {
  if (!id) throw new Error('itemId is required.');
  const { error } = await supabase.from('inventory').delete().eq('id', id);
  if (error) throw error;
}

async function writeLog({ itemId, quantityChanged, action, notes }) {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return;
  const { error } = await supabase.from('inventory_logs').insert({
    item_id: itemId,
    user_id: userId,
    quantity_changed: quantityChanged,
    action,
    notes: notes ?? null,
  });
  if (error) throw error;
}

// ---------- PART 3: Stock in / out / adjust (admin, atomic RPC + log) ----------
export async function stockIn({ itemId, quantityAdded, supplier, expiryDate, notes }) {
  if (!itemId) throw new Error('itemId is required.');
  if (!Number.isFinite(quantityAdded) || quantityAdded <= 0) {
    throw new Error('quantityAdded must be a positive number.');
  }

  const rpcRes = await supabase.rpc('admin_adjust_inventory', {
    p_item_id: itemId,
    p_delta: quantityAdded,
    p_action: 'stock_in',
    p_notes: notes ?? null,
  });

  if (!rpcRes.error) {
    if (supplier !== undefined || expiryDate !== undefined) {
      return updateInventoryItem(itemId, { supplier, expiryDate });
    }
    return rpcRes.data;
  }
  if (!isMissingRpc(rpcRes.error)) throw rpcRes.error;

  const item = await getInventoryItem(itemId);
  const patch = { quantity: item.quantity + quantityAdded };
  if (supplier !== undefined) patch.supplier = supplier;
  if (expiryDate !== undefined) patch.expiry_date = expiryDate;
  let { data, error } = await supabase.from('inventory').update(patch).eq('id', itemId).select().single();
  if (isMissingColumn(error)) {
    ({ data, error } = await supabase.from('inventory')
      .update({ quantity: patch.quantity }).eq('id', itemId).select().single());
  }
  if (error) throw error;
  await writeLog({ itemId, quantityChanged: quantityAdded, action: 'stock_in', notes });
  return data;
}

// Stock out (board: Item, Quantity used, Date, Reason). Reason -> notes.
export async function stockOut({ itemId, quantityUsed, reason, notes }) {
  if (!itemId) throw new Error('itemId is required.');
  if (!Number.isFinite(quantityUsed) || quantityUsed <= 0) {
    throw new Error('quantityUsed must be a positive number.');
  }

  const finalNotes = reason ?? notes ?? null;
  const rpcRes = await supabase.rpc('admin_adjust_inventory', {
    p_item_id: itemId,
    p_delta: -quantityUsed,
    p_action: 'stock_out',
    p_notes: finalNotes,
  });

  if (!rpcRes.error) return rpcRes.data;
  if (!isMissingRpc(rpcRes.error)) throw rpcRes.error;

  const item = await getInventoryItem(itemId);
  if (item.quantity < quantityUsed) {
    throw new Error(`Insufficient stock: only ${item.quantity} available`);
  }
  const { data, error } = await supabase
    .from('inventory')
    .update({ quantity: item.quantity - quantityUsed })
    .eq('id', itemId)
    .select()
    .single();
  if (error) throw error;
  await writeLog({ itemId, quantityChanged: -quantityUsed, action: 'stock_out', notes: finalNotes });
  return data;
}

/** Admin: set absolute quantity + write an audit log row. */
export async function setInventoryQuantity({ itemId, quantity, action = 'adjustment', notes }) {
  if (!itemId) throw new Error('itemId is required.');
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error('quantity must be a non-negative number.');
  }

  const item = await getInventoryItem(itemId);
  const delta = quantity - item.quantity;
  if (delta !== 0) {
    const rpcRes = await supabase.rpc('admin_adjust_inventory', {
      p_item_id: itemId,
      p_delta: delta,
      p_action: action,
      p_notes: notes ?? null,
    });
    if (!rpcRes.error) return rpcRes.data;
    if (!isMissingRpc(rpcRes.error)) throw rpcRes.error;
  }

  const { data, error } = await supabase
    .from('inventory')
    .update({ quantity })
    .eq('id', itemId)
    .select()
    .single();
  if (error) throw error;
  await writeLog({ itemId, quantityChanged: quantity - item.quantity, action, notes });
  return data;
}

// ---------- PART 4: Stock movement log ----------
export async function listInventoryLogs({ itemId } = {}) {
  let q = supabase
    .from('inventory_logs')
    .select('*, item:inventory(item_name)')
    .order('created_at', { ascending: false })
    .limit(200);
  if (itemId) q = q.eq('item_id', itemId);
  const { data, error } = await q;
  if (error) throw error;
  return data;
}

// Stock alerts (board: In stock / Low stock / Out of stock /
// Near expiration / Expired).
const NEAR_EXPIRY_DAYS = 30;

// ---------- PART 5: Stock alerts (in / low / out / near expiry / expired) ----------
export function getItemAlert(item, today = new Date()) {
  if (!item) return 'out_of_stock';
  const day = new Date(today).toISOString().slice(0, 10);
  if (item.expiry_date && item.expiry_date <= day) return 'expired';
  const qty = Number(item.quantity) || 0;
  if (qty <= 0) return 'out_of_stock';
  if (item.expiry_date) {
    const limit = new Date(today);
    limit.setDate(limit.getDate() + NEAR_EXPIRY_DAYS);
    if (item.expiry_date <= limit.toISOString().slice(0, 10)) return 'near_expiration';
  }
  const minStock = Number(item.min_stock_level) || 0;
  if (minStock > 0 && qty <= minStock) return 'low_stock';
  return 'in_stock';
}

export async function getStockAlerts() {
  const items = await listInventory();
  const alerts = items.map((item) => ({ ...item, alert: getItemAlert(item) }));
  const counts = alerts.reduce((acc, i) => {
    acc[i.alert] = (acc[i.alert] ?? 0) + 1;
    return acc;
  }, {});
  return { items: alerts, counts };
}

export async function getLowStockItems() {
  const items = await listInventory();
  return items.filter(
    (i) => i.quantity <= 0 || ((i.min_stock_level ?? 0) > 0 && i.quantity <= i.min_stock_level)
  );
}
