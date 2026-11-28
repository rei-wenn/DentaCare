// Admin Stock & Inventory Movement module (extracted from admin.js).
// Supports Add/Edit slide-over drawer (expiry_date, category, supplier),
// atomic quantity adjustments with reason/action (stock_in, stock_out, waste, adjustment),
// expandable Stock Movement Log (inventory_logs), and accessible confirmation dialogs.
import { supabase } from '../core/supabase.js';
import { fmtDate, todayInManila } from '../core/format.js';
import { createDrawer } from '../components/drawer.js';
import { showToast } from '../components/toast.js';
import { itemAlertState, filterStock, movementLabel, movementLine, movementLogError } from './admin-stock-filter.js';

export { itemAlertState, stockLevel, filterStock } from './admin-stock-filter.js';

const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids);
  return node;
};

let itemDrawer = null;
let adjustDrawer = null;

function ensureStockDrawers() {
  if (!itemDrawer) {
    itemDrawer = createDrawer({
      id: 'stockItemDrawer',
      title: 'Add Stock Item',
      subtitle: 'Track supplies, minimum levels, supplier, and expiry dates.',
      width: '28rem',
    });
  }
  if (!adjustDrawer) {
    adjustDrawer = createDrawer({
      id: 'stockAdjustDrawer',
      title: 'Adjust Stock Quantity',
      subtitle: 'Every adjustment logs a movement reason for audit visibility.',
      width: '26rem',
    });
  }
}

const EMPTY_FILTER_TEXT = {
  low: 'No items are low on stock.',
  out: 'No items are out of stock.',
  expiring: 'No items are expired or expiring in the next 30 days.',
};

export function openStockItemDrawer({ item = null, onSaved }) {
  ensureStockDrawers();
  const isEdit = Boolean(item);

  const form = el('form', { noValidate: true });
  const nameIn = el('input', { type: 'text', value: item?.name ?? '', placeholder: 'e.g. Nitrile Gloves (M)' });
  const categoryIn = el('input', { type: 'text', value: item?.category ?? '', placeholder: 'PPE, Consumables, Restorative…' });
  const supplierIn = el('input', { type: 'text', value: item?.supplier ?? '', placeholder: 'Supplier name' });
  const unitIn = el('input', { type: 'text', value: item?.unit ?? 'pcs', placeholder: 'box, pcs, bottle' });
  const qtyIn = el('input', { type: 'number', min: '0', value: String(item?.qty ?? 0) });
  const minIn = el('input', { type: 'number', min: '0', value: String(item?.min ?? 5) });
  const expiryIn = el('input', { type: 'date', value: item?.expiry_date ?? '' });
  const msg = el('p', { className: 'form-msg', role: 'alert' });

  form.append(
    el('label', { textContent: 'Item name' }, nameIn),
    el('label', { textContent: 'Category' }, categoryIn),
    el('label', { textContent: 'Supplier' }, supplierIn),
    el('label', { textContent: 'Unit' }, unitIn),
    el('label', { textContent: 'Current quantity' }, qtyIn),
    el('label', { textContent: 'Minimum stock level' }, minIn),
    el('label', { textContent: 'Expiry date (optional)' }, expiryIn),
    msg
  );

  const cancel = el('button', {
    type: 'button',
    className: 'btn btn-ghost',
    textContent: 'Cancel',
    onclick: () => itemDrawer.close(),
  });
  const save = el('button', {
    type: 'button',
    className: 'btn btn-solid',
    textContent: isEdit ? 'Save changes' : 'Add item',
  });

  save.addEventListener('click', async () => {
    const name = nameIn.value.trim();
    if (!name) return (msg.textContent = 'Item name is required.');
    save.disabled = true;
    msg.textContent = '';

    const payload = {
      item_name: name,
      category: categoryIn.value.trim() || null,
      supplier: supplierIn.value.trim() || null,
      unit: unitIn.value.trim() || 'pcs',
      quantity: Math.max(0, Number(qtyIn.value) || 0),
      min_stock_level: Math.max(0, Number(minIn.value) || 0),
      expiry_date: expiryIn.value || null,
    };

    const res = isEdit
      ? await supabase.from('inventory').update(payload).eq('id', item.id)
      : await supabase.from('inventory').insert(payload);

    save.disabled = false;
    if (res.error) {
      msg.textContent = res.error.message || 'Could not save stock item.';
      return;
    }
    itemDrawer.close();
    showToast({ message: isEdit ? `Updated ${name}.` : `Added ${name} to stock.`, tone: 'success' });
    await onSaved?.();
  });

  itemDrawer.open({
    title: isEdit ? `Edit ${item.name}` : 'Add Stock Item',
    content: form,
    footer: [cancel, save],
  });
}

export function openStockAdjustDrawer({ item, onSaved }) {
  ensureStockDrawers();
  const form = el('form', { noValidate: true });
  const summary = el('p', { className: 'note', textContent: `Current stock: ${item.qty} ${item.unit}` });

  const actionSel = el('select', {});
  [
    ['stock_in', 'Stock in (restock)'],
    ['stock_out', 'Stock out (used in clinic)'],
    ['waste', 'Waste / expired'],
    ['adjustment', 'Manual count adjustment'],
  ].forEach(([val, label]) => actionSel.append(el('option', { value: val, textContent: label })));

  const deltaIn = el('input', { type: 'number', min: '1', value: '1' });
  const reasonIn = el('input', { type: 'text', placeholder: 'Notes / batch reason (optional)' });
  const msg = el('p', { className: 'form-msg', role: 'alert' });

  form.append(
    summary,
    el('label', { textContent: 'Movement type' }, actionSel),
    el('label', { textContent: 'Quantity' }, deltaIn),
    el('label', { textContent: 'Reason / note' }, reasonIn),
    msg
  );

  const cancel = el('button', {
    type: 'button',
    className: 'btn btn-ghost',
    textContent: 'Cancel',
    onclick: () => adjustDrawer.close(),
  });
  const apply = el('button', {
    type: 'button',
    className: 'btn btn-solid',
    textContent: 'Apply movement',
  });

  apply.addEventListener('click', async () => {
    const qtyVal = Math.max(0, Number(deltaIn.value) || 0);
    if (qtyVal <= 0 && actionSel.value !== 'adjustment') {
      msg.textContent = 'Enter a quantity greater than 0.';
      return;
    }
    const action = actionSel.value;
    const change = action === 'stock_out' || action === 'waste' ? -qtyVal : qtyVal;
    const nextQty = action === 'adjustment' ? qtyVal : Math.max(0, item.qty + change);
    const effectiveDelta = action === 'adjustment' ? nextQty - item.qty : change;
    if (effectiveDelta === 0) {
      msg.textContent = 'New quantity matches the current stock.';
      return;
    }

    const notes = reasonIn.value.trim() || null;
    apply.disabled = true;
    msg.textContent = '';

    // Call atomic admin_adjust_inventory RPC first; fall back cleanly on pre-migration schema cache miss.
    const rpcRes = await supabase.rpc('admin_adjust_inventory', {
      p_item_id: item.id,
      p_delta: effectiveDelta,
      p_action: action,
      p_notes: notes,
    });

    if (rpcRes.error) {
      const missing = /schema cache|does not exist|Could not find the function|PGRST202/i.test(
        rpcRes.error.message || ''
      );
      if (!missing) {
        apply.disabled = false;
        msg.textContent = rpcRes.error.message || 'Could not adjust stock.';
        return;
      }

      const { error: updErr } = await supabase.from('inventory').update({ quantity: nextQty }).eq('id', item.id);
      if (updErr) {
        apply.disabled = false;
        msg.textContent = updErr.message || 'Could not update stock.';
        return;
      }
      await supabase.from('inventory_logs').insert({
        item_id: item.id,
        action,
        change_amount: effectiveDelta,
        old_quantity: item.qty,
        new_quantity: nextQty,
        notes,
      });
    }

    apply.disabled = false;
    adjustDrawer.close();
    showToast({ message: `${item.name} updated (${movementLabel(action).toLowerCase()}).`, tone: 'success' });
    await onSaved?.();
  });

  adjustDrawer.open({
    title: `Adjust: ${item.name}`,
    content: form,
    footer: [cancel, apply],
  });
}

async function toggleMovementLogRow(item, anchorRow) {
  const existing = anchorRow.nextElementSibling;
  if (existing?.classList.contains('stock-log-row')) {
    existing.remove();
    return;
  }

  const cell = el('td', { colSpan: 8, textContent: 'Loading stock movement history…' });
  const logRow = el('tr', { className: 'stock-log-row' }, cell);
  anchorRow.after(logRow);

  const { data, error } = await supabase
    .from('inventory_logs')
    .select('created_at, action, change_amount, old_quantity, new_quantity, notes')
    .eq('item_id', item.id)
    .order('created_at', { ascending: false })
    .limit(10);

  cell.textContent = '';
  if (error) {
    console.error('[admin] stock movement log query failed:', error);
    cell.textContent = movementLogError(error);
    return;
  }
  if (!data?.length) {
    cell.textContent = 'No stock movements logged yet.';
    return;
  }

  const ul = el('ul', { className: 'movement-log-list' });
  data.forEach((entry) => ul.append(el('li', { textContent: movementLine(entry, fmtDate(entry.created_at, 'short')) })));
  cell.append(ul);
}

export function renderStockView({ store, onRefresh, onConfirmDelete }) {
  const body = document.getElementById('stockBody');
  if (!body) return;
  body.textContent = '';
  const totalsEl = document.getElementById('stockTotals');
  if (totalsEl) totalsEl.textContent = '';

  if (!store.stock.length) {
    body.append(
      el('tr', {}, el('td', { colSpan: 8, className: 'empty-line', textContent: 'No stock items yet. Use Add stock item to create the first one.' }))
    );
    return;
  }

  const todayStr = todayInManila();
  const query = (document.getElementById('stockSearch')?.value || '').trim();
  const show = document.getElementById('stockFilter')?.value || '';
  const rows = filterStock(store.stock, { query, show }, todayStr);

  if (totalsEl && (query || show)) {
    totalsEl.textContent = `Showing ${rows.length} of ${store.stock.length} item${store.stock.length === 1 ? '' : 's'}`;
  }
  if (!rows.length) {
    const text = query ? `No items match “${query}”${show ? ' with this filter' : ''}.` : EMPTY_FILTER_TEXT[show] || 'No items to show.';
    body.append(el('tr', {}, el('td', { colSpan: 8, className: 'empty-line', textContent: text })));
    return;
  }

  rows.forEach((item) => {
    const alert = itemAlertState(item, todayStr);
    const pillClass =
      alert === 'expired' || alert === 'out of stock'
        ? 'cancelled'
        : alert === 'low stock' || alert === 'near expiration'
        ? 'pending'
        : 'completed';
    const pillLabel = alert ? alert.charAt(0).toUpperCase() + alert.slice(1) : 'In stock';

    const tr = el('tr');
    const actions = el(
      'div',
      { className: 'row-actions' },
      el('button', {
        type: 'button',
        className: 'row-action row-action--primary',
        textContent: 'Adjust',
        onclick: () => openStockAdjustDrawer({ item, onSaved: onRefresh }),
      }),
      el('button', {
        type: 'button',
        className: 'row-action row-action--muted',
        textContent: 'Edit',
        onclick: () => openStockItemDrawer({ item, onSaved: onRefresh }),
      }),
      el('button', {
        type: 'button',
        className: 'row-action row-action--muted',
        textContent: 'Log',
        onclick: () => toggleMovementLogRow(item, tr),
      }),
      el('button', {
        type: 'button',
        className: 'row-action row-action--danger',
        textContent: 'Remove',
        onclick: () =>
          onConfirmDelete({
            title: `Remove ${item.name}?`,
            message: 'This permanently deletes the stock item from inventory.',
            confirmLabel: 'Remove item',
            onConfirm: async () => {
              const { error } = await supabase.from('inventory').delete().eq('id', item.id);
              if (error) {
                showToast({ message: error.message || 'Could not remove item.', tone: 'error' });
                return;
              }
              showToast({ message: `${item.name} removed.`, tone: 'info' });
              await onRefresh?.();
            },
          }),
      })
    );

    const statusPill = el('span', { className: `status-pill status-pill--${pillClass}`, textContent: pillLabel });

    tr.append(
      el('td', { textContent: item.name }),
      el('td', { textContent: item.category || '—' }),
      el('td', { textContent: item.supplier || '—' }),
      el('td', { textContent: `${item.qty} ${item.unit}` }),
      el('td', { textContent: String(item.min) }),
      el('td', { textContent: item.expiry_date ? fmtDate(item.expiry_date, 'short') : '—' }),
      el('td', {}, statusPill),
      el('td', {}, actions)
    );
    body.append(tr);
  });
}
