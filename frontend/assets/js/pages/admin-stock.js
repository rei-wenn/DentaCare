// Admin Stock & Inventory Movement module (extracted from admin.js).
// Supports Add/Edit slide-over drawer (expiry_date, category, supplier),
// atomic quantity adjustments with reason/action (stock_in, stock_out, waste, adjustment),
// expandable Stock Movement Log (inventory_logs), and accessible confirmation dialogs.
import { supabase } from '../core/supabase.js';
import { fmtDate, todayInManila } from '../core/format.js';
import { createDrawer } from '../components/drawer.js';
import { showToast } from '../components/toast.js';
import { itemAlertState, stockLevel, filterStock, movementLabel, movementLine, movementLogError } from './admin-stock-filter.js';

export { itemAlertState, stockLevel, filterStock } from './admin-stock-filter.js';

const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...kids);
  return node;
};

function buildStockKpi({ label, value, sub, tone = '' }) {
  const head = el('div', { className: 'stat-head' }, el('span', { className: 'lbl', textContent: label }));
  const numCls = tone === 'due' ? 'num stock-kpi-due' : tone === 'danger' ? 'num stock-kpi-danger' : 'num';
  const stat = el('div', { className: 'stat' }, head, el('span', { className: numCls, textContent: String(value) }));
  if (sub) {
    stat.append(el('div', { className: 'stat-meta' }, el('span', { className: 'stat-sub', textContent: sub })));
  }
  return stat;
}

const ALERT_RANK = {
  expired: 0,
  'out of stock': 1,
  'near expiration': 2,
  'low stock': 3,
};

let itemDrawer = null;
let adjustDrawer = null;
let logDrawer = null;

function ensureStockDrawers() {
  if (!itemDrawer) {
    itemDrawer = createDrawer({
      id: 'stockItemDrawer',
      title: 'Add Stock Item',
      subtitle: 'Track supplies, minimum levels, supplier, and expiry dates.',
      width: '34rem',
    });
  }
  if (!adjustDrawer) {
    adjustDrawer = createDrawer({
      id: 'stockAdjustDrawer',
      title: 'Adjust Stock Quantity',
      subtitle: 'Every adjustment logs a movement reason for audit visibility.',
      width: '30rem',
    });
  }
  if (!logDrawer) {
    logDrawer = createDrawer({
      id: 'stockLogDrawer',
      title: 'Movement History',
      subtitle: 'Recent stock adjustments and clinic usage.',
      width: '40rem',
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
    el(
      'div',
      { className: 'modal-form-grid' },
      el('label', { textContent: 'Category' }, categoryIn),
      el('label', { textContent: 'Supplier' }, supplierIn)
    ),
    el(
      'div',
      { className: 'modal-form-grid modal-form-grid--3' },
      el('label', { textContent: 'Current quantity' }, qtyIn),
      el('label', { textContent: 'Minimum level' }, minIn),
      el('label', { textContent: 'Unit' }, unitIn)
    ),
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
    el(
      'div',
      { className: 'modal-form-grid' },
      el('label', { textContent: 'Movement type' }, actionSel),
      el('label', { textContent: 'Quantity' }, deltaIn)
    ),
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

function svgIcon(paths, size = 14) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

function movementTone(action, delta) {
  const a = String(action || '').toLowerCase();
  if (a === 'waste' || a === 'expired') return 'danger';
  if (a === 'stock_in' || a === 'restock' || delta > 0) return 'in';
  if (a === 'adjustment') return 'adjust';
  return 'out';
}

async function openStockLogModal(item, onRefresh) {
  ensureStockDrawers();

  const countBadge = el('span', { className: 'stock-log-count num', textContent: 'Loading…' });
  const head = el(
    'div',
    { className: 'stock-log-head' },
    el(
      'div',
      { className: 'stock-log-title' },
      svgIcon(['M12 8v4l2.5 1.5', 'M3.05 11a9 9 0 1 1 .5 4m-.5 5v-5h5'], 15),
      el('span', { textContent: 'Movement history' }),
      countBadge
    )
  );

  const bodyHost = el(
    'div',
    { className: 'stock-log-body' },
    el(
      'div',
      { className: 'stock-log-skeleton' },
      el('span', { className: 'skeleton skeleton--row' }),
      el('span', { className: 'skeleton skeleton--row' }),
      el('span', { className: 'skeleton skeleton--row' })
    )
  );

  const panel = el('div', { className: 'stock-log-panel' }, head, bodyHost);

  const subtitleParts = [`${item.qty} ${item.unit} in stock`, `min ${item.min}`];
  if (item.category) subtitleParts.push(item.category);
  if (item.supplier) subtitleParts.push(item.supplier);

  const closeBtn = el('button', {
    type: 'button',
    className: 'btn btn-ghost',
    textContent: 'Close',
    onclick: () => logDrawer.close(),
  });
  const adjustBtn = el('button', {
    type: 'button',
    className: 'btn btn-solid',
    textContent: 'Adjust stock',
    onclick: () => {
      logDrawer.close();
      openStockAdjustDrawer({ item, onSaved: onRefresh });
    },
  });

  logDrawer.open({
    title: item.name,
    subtitle: subtitleParts.join(' · '),
    content: panel,
    footer: [closeBtn, adjustBtn],
  });

  const { data, error } = await supabase
    .from('inventory_logs')
    .select('created_at, action, change_amount, old_quantity, new_quantity, notes')
    .eq('item_id', item.id)
    .order('created_at', { ascending: false })
    .limit(20);

  bodyHost.textContent = '';
  if (error) {
    console.error('[admin] stock movement log query failed:', error);
    countBadge.textContent = 'Unavailable';
    bodyHost.append(el('p', { className: 'stock-log-state stock-log-state--error', textContent: movementLogError(error) }));
    return;
  }
  if (!data?.length) {
    countBadge.textContent = '0 entries';
    bodyHost.append(el('p', { className: 'stock-log-state', textContent: 'No stock movements logged yet.' }));
    return;
  }

  countBadge.textContent = data.length === 1 ? '1 entry' : `${data.length} recent`;
  const ul = el('ul', { className: 'movement-log-list' });
  data.forEach((entry) => {
    const delta = Number(entry.change_amount ?? 0);
    const tone = movementTone(entry.action, delta);
    const signed = delta > 0 ? `+${delta}` : String(delta);
    const hasQtySpan = entry.old_quantity != null && entry.new_quantity != null;

    const li = el(
      'li',
      { className: 'movement-log-item' },
      el('span', { className: 'mlog-date num', textContent: fmtDate(entry.created_at, 'short') }),
      el('span', { className: `mlog-badge mlog-badge--${tone}`, textContent: movementLabel(entry.action) }),
      el(
        'span',
        { className: 'mlog-qty num' },
        el('strong', { className: `mlog-delta mlog-delta--${tone}`, textContent: signed }),
        hasQtySpan
          ? el('span', { className: 'mlog-range', textContent: `${entry.old_quantity} → ${entry.new_quantity}` })
          : ''
      ),
      el('span', { className: 'mlog-note', textContent: entry.notes || '—', title: entry.notes || '' })
    );
    ul.append(li);
  });
  bodyHost.append(ul);
}

export function renderStockView({
  store,
  statusFilter = '',
  search = '',
  sort = 'alerts',
  page = 1,
  pageSize = 20,
  onRefresh,
  onConfirmDelete,
}) {
  const body = document.getElementById('stockBody');
  const totalsEl = document.getElementById('stockTotals');
  const summaryNote = document.getElementById('stockSummaryNote');
  const kpiHost = document.getElementById('stockKpis');
  if (!body) return { totalPages: 1, filteredCount: 0 };

  const all = store.stock || [];
  const todayStr = todayInManila();

  // Clinic-wide inventory aggregates for KPIs and pill counts
  let lowCount = 0;
  let outCount = 0;
  let expiringCount = 0;
  let okCount = 0;
  let alertTotal = 0;
  const categories = new Set();

  for (const item of all) {
    if (item.category) categories.add(item.category);
    const lvl = stockLevel(item);
    const alert = itemAlertState(item, todayStr);
    if (lvl === 'out') outCount += 1;
    else if (lvl === 'low') lowCount += 1;
    if (alert === 'expired' || alert === 'near expiration') expiringCount += 1;
    if (alert) alertTotal += 1;
    else okCount += 1;
  }

  if (summaryNote) {
    summaryNote.textContent = !all.length
      ? 'No items tracked yet'
      : alertTotal > 0
        ? `${all.length} item${all.length === 1 ? '' : 's'} tracked · ${alertTotal} need${alertTotal === 1 ? 's' : ''} attention`
        : `${all.length} item${all.length === 1 ? '' : 's'} tracked · All stocked`;
  }

  if (kpiHost) {
    kpiHost.textContent = '';
    kpiHost.append(
      buildStockKpi({
        label: 'Total items',
        value: all.length,
        sub: categories.size ? `${categories.size} ${categories.size === 1 ? 'category' : 'categories'}` : 'Inventory catalog',
      }),
      buildStockKpi({
        label: 'Low stock',
        value: lowCount,
        sub: lowCount > 0 ? 'At or below minimum' : 'All above minimum',
        tone: lowCount > 0 ? 'due' : '',
      }),
      buildStockKpi({
        label: 'Out of stock',
        value: outCount,
        sub: outCount > 0 ? 'Needs immediate restock' : 'None empty',
        tone: outCount > 0 ? 'danger' : '',
      }),
      buildStockKpi({
        label: 'Expiring / expired',
        value: expiringCount,
        sub: expiringCount > 0 ? 'Within 30 days or past' : 'All fresh',
        tone: expiringCount > 0 ? 'due' : '',
      })
    );
  }

  document.querySelectorAll('#stockStatusPills .appt-status-pill').forEach((btn) => {
    btn.setAttribute('aria-pressed', String((btn.dataset.filter ?? '') === statusFilter));
  });

  const query = String(search || '').trim();
  let rows;
  if (statusFilter === 'ok') {
    rows = filterStock(all, { query, show: '' }, todayStr).filter((item) => !itemAlertState(item, todayStr));
  } else {
    rows = filterStock(all, { query, show: statusFilter }, todayStr);
  }

  // Sort
  rows = rows.slice().sort((a, b) => {
    if (sort === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
    if (sort === 'lowest') {
      const ratioA = a.min > 0 ? a.qty / a.min : a.qty;
      const ratioB = b.min > 0 ? b.qty / b.min : b.qty;
      return ratioA - ratioB || String(a.name || '').localeCompare(String(b.name || ''));
    }
    if (sort === 'expiry') {
      const expA = a.expiry_date || '9999-12-31';
      const expB = b.expiry_date || '9999-12-31';
      return expA.localeCompare(expB) || String(a.name || '').localeCompare(String(b.name || ''));
    }
    // Default: needs attention first
    const rankA = ALERT_RANK[itemAlertState(a, todayStr)] ?? 9;
    const rankB = ALERT_RANK[itemAlertState(b, todayStr)] ?? 9;
    return rankA - rankB || String(a.name || '').localeCompare(String(b.name || ''));
  });

  if (totalsEl) {
    totalsEl.textContent =
      query || statusFilter
        ? `Showing ${rows.length} of ${all.length} item${all.length === 1 ? '' : 's'}`
        : `${all.length} item${all.length === 1 ? '' : 's'}`;
  }

  const safeSize = Math.max(1, Number(pageSize) || 20);
  const totalPages = Math.max(1, Math.ceil(rows.length / safeSize));
  const currentPage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const startIdx = (currentPage - 1) * safeSize;
  const visible = rows.slice(startIdx, startIdx + safeSize);

  const pageInfo = document.getElementById('stockPageInfo');
  const pagerControls = document.getElementById('stockPagerControls');
  const pageNum = document.getElementById('stockPageNum');
  const prevBtn = document.getElementById('stockPrevPage');
  const nextBtn = document.getElementById('stockNextPage');

  if (pageInfo) {
    pageInfo.textContent = rows.length
      ? `Showing ${startIdx + 1}–${startIdx + visible.length} of ${rows.length} item${rows.length === 1 ? '' : 's'}`
      : '0 items';
  }
  if (pagerControls) pagerControls.hidden = rows.length === 0;
  if (pageNum) pageNum.textContent = `Page ${currentPage} of ${totalPages}`;
  if (prevBtn) prevBtn.disabled = currentPage <= 1;
  if (nextBtn) nextBtn.disabled = currentPage >= totalPages;

  body.textContent = '';
  if (!all.length) {
    body.append(
      el('tr', {}, el('td', { colSpan: 5, className: 'empty-line', textContent: 'No stock items yet. Use Add stock item to create the first one.' }))
    );
    return { totalPages: 1, filteredCount: 0 };
  }
  if (!visible.length) {
    const emptyMsg = query
      ? `No items match “${query}”${statusFilter ? ' with this filter' : ''}.`
      : statusFilter === 'ok'
        ? 'No items are currently fully stocked.'
        : EMPTY_FILTER_TEXT[statusFilter] || 'No items to show.';
    body.append(el('tr', {}, el('td', { colSpan: 5, className: 'empty-line', textContent: emptyMsg })));
    return { totalPages, filteredCount: 0 };
  }

  visible.forEach((item) => {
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
        onclick: () => openStockLogModal(item, onRefresh),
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

    // Column 1: Item name + category chip + supplier
    const metaRow = el('div', { className: 'stock-item-meta' });
    if (item.category) {
      metaRow.append(el('span', { className: 'rev-method-chip', textContent: item.category }));
    }
    if (item.supplier) {
      metaRow.append(el('span', { className: 'cell-sub', textContent: item.supplier }));
    }
    const itemCell = el('td', {}, el('span', { className: 'cell-main', textContent: item.name }));
    if (metaRow.childNodes.length) itemCell.append(metaRow);

    // Column 2: Stock level (qty + min + visual shelf gauge)
    const fill = Math.max(0, Math.min(1, item.min > 0 ? item.qty / (item.min * 2) : item.qty > 0 ? 1 : 0));
    const gauge = el('span', { className: `stock-gauge stock-gauge--${pillClass}`, ariaHidden: 'true' }, el('i'));
    gauge.firstChild.style.width = (fill * 100).toFixed(0) + '%';
    const levelCell = el(
      'td',
      {},
      el(
        'div',
        { className: 'stock-level-cell' },
        el(
          'div',
          { className: 'stock-level-nums' },
          el('span', { className: 'cell-main num', textContent: `${item.qty} ${item.unit}` }),
          el('span', { className: 'stock-level-min num', textContent: `min ${item.min}` })
        ),
        gauge
      )
    );

    // Column 3: Expiry with contextual tone
    const expiryCls =
      alert === 'expired'
        ? 'num stock-expiry--danger'
        : alert === 'near expiration'
          ? 'num stock-expiry--warn'
          : 'num';
    const expiryCell = el('td', {
      className: expiryCls,
      textContent: item.expiry_date ? fmtDate(item.expiry_date, 'short') : '—',
    });

    const statusPill = el('span', { className: `status-pill status-pill--${pillClass}`, textContent: pillLabel });

    tr.append(itemCell, levelCell, expiryCell, el('td', {}, statusPill), el('td', {}, actions));
    body.append(tr);
  });

  return { totalPages, filteredCount: rows.length };
}
