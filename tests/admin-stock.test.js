import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stockLevel, filterStock } from '../frontend/assets/js/pages/admin-stock-filter.js';

const TODAY = '2026-11-26';
// Rows as admin.js maps them from inventory: qty = quantity, min = min_stock_level.
const ITEMS = [
  { name: 'Nitrile Gloves (M)', category: 'PPE', supplier: 'MedSupply PH', qty: 120, min: 20, expiry_date: '' },
  { name: 'Cotton Rolls', category: 'Consumables', supplier: 'DentPro', qty: 8, min: 10, expiry_date: '' },
  { name: 'Face Masks', category: 'PPE', supplier: 'MedSupply PH', qty: 10, min: 10, expiry_date: '' },
  { name: 'Lidocaine 2%', category: 'Anesthetics', supplier: 'PharmaCo', qty: 0, min: 5, expiry_date: '' },
  { name: 'Saliva Ejectors', category: 'Consumables', supplier: 'DentPro', qty: 0, min: 0, expiry_date: '' },
  { name: 'Composite Resin', category: 'Restorative', supplier: 'DentPro', qty: 3, min: 0, expiry_date: '' },
  { name: 'Fluoride Varnish', category: 'Preventive', supplier: 'PharmaCo', qty: 40, min: 5, expiry_date: '2026-12-10' },
  { name: 'Old Etchant', category: 'Restorative', supplier: 'PharmaCo', qty: 2, min: 1, expiry_date: '2026-11-01' },
];
const names = (rows) => rows.map((r) => r.name);

test('Stock level comes from quantity and min_stock_level only', () => {
  assert.equal(stockLevel({ qty: 120, min: 20 }), 'ok');
  assert.equal(stockLevel({ qty: 10, min: 10 }), 'low', 'at the minimum counts as low');
  assert.equal(stockLevel({ qty: 8, min: 10 }), 'low');
  assert.equal(stockLevel({ qty: 0, min: 5 }), 'out');
  assert.equal(stockLevel({ qty: 0, min: 0 }), 'out', 'nothing left is out of stock even with no minimum');
  assert.equal(stockLevel({ qty: 3, min: 0 }), 'ok', 'no minimum set means never low');
});

test('Show filter: all, low, out of stock, expiring', () => {
  assert.equal(filterStock(ITEMS, {}, TODAY).length, ITEMS.length);
  assert.deepEqual(names(filterStock(ITEMS, { show: 'low' }, TODAY)), ['Cotton Rolls', 'Face Masks']);
  assert.deepEqual(names(filterStock(ITEMS, { show: 'out' }, TODAY)), ['Lidocaine 2%', 'Saliva Ejectors']);
  assert.deepEqual(names(filterStock(ITEMS, { show: 'expiring' }, TODAY)), ['Fluoride Varnish', 'Old Etchant']);
});

test('Search matches item, category or supplier, any case, and combines with the filter', () => {
  assert.deepEqual(names(filterStock(ITEMS, { query: 'gloves' }, TODAY)), ['Nitrile Gloves (M)']);
  assert.deepEqual(names(filterStock(ITEMS, { query: '  ppe ' }, TODAY)), ['Nitrile Gloves (M)', 'Face Masks']);
  assert.deepEqual(names(filterStock(ITEMS, { query: 'dentpro', show: 'out' }, TODAY)), ['Saliva Ejectors']);
  assert.deepEqual(filterStock(ITEMS, { query: 'xyz' }, TODAY), []);
});

test('Stock tab has a search box, status filter pills, sort control and a results note', () => {
  const html = fs.readFileSync(path.resolve('frontend/admin/index.html'), 'utf8');
  const stock = html.slice(html.indexOf('id="view-stock"'), html.indexOf('id="view-inquiries"'));
  assert.match(stock, /<input type="search" id="stockSearch"/);
  assert.match(stock, /id="stockStatusPills"/);
  for (const label of ['All', 'Low stock', 'Out of stock', 'Expiring', 'In stock']) {
    assert.ok(stock.includes(`<span>${label}</span>`), label);
  }
  assert.match(stock, /<select id="stockSort">/);
  assert.match(stock, /id="stockTotals" aria-live="polite"/);

  const adminJs = fs.readFileSync(path.resolve('frontend/assets/js/pages/admin.js'), 'utf8');
  assert.ok(adminJs.includes("$('stockSearch')?.addEventListener('input'"));
  assert.ok(adminJs.includes("#stockStatusPills .appt-status-pill"));
  assert.ok(adminJs.includes("$('stockSort')?.addEventListener('change'"));
});

test('Movement log lines read in plain words, whichever action names the database uses', async () => {
  const { movementLabel, movementLine, movementLogError } = await import('../frontend/assets/js/pages/admin-stock-filter.js');
  assert.equal(movementLabel('restock'), 'Stock in');
  assert.equal(movementLabel('stock_in'), 'Stock in');
  assert.equal(movementLabel('usage'), 'Used');
  assert.equal(movementLabel('stock_out'), 'Used');
  assert.equal(movementLabel('adjustment'), 'Count adjusted');
  assert.equal(movementLabel('something_new'), 'something new');
  assert.equal(
    movementLine({ action: 'restock', change_amount: 20, old_quantity: 9, new_quantity: 29, notes: 'Supplier delivery' }, 'Nov 26'),
    'Nov 26 · Stock in +20 (9 → 29) — Supplier delivery'
  );
  assert.equal(movementLine({ action: 'usage', change_amount: -3 }, 'Nov 25'), 'Nov 25 · Used -3');
  assert.match(movementLogError({ code: '42501', message: 'permission denied for table inventory_logs' }), /20261134000000_inventory_logs_staff_access\.sql/);
  assert.equal(movementLogError({ code: 'XX000', message: 'boom' }), 'Movement log unavailable: boom.');
});

test('The access fix gives admins the log and accepts every movement name the dashboard sends', () => {
  const sql = fs.readFileSync(path.resolve('supabase/migrations/20261134000000_inventory_logs_staff_access.sql'), 'utf8');
  assert.match(sql, /grant select, insert on public\.inventory_logs to authenticated;/);
  assert.match(sql, /using \(public\.is_admin\(\)\)\s*with check \(public\.is_admin\(\)\);/);
  const drawer = fs.readFileSync(path.resolve('frontend/assets/js/pages/admin-stock.js'), 'utf8');
  const sent = [...drawer.matchAll(/\['(\w+)', '[^']+'\]/g)].map((m) => m[1]);
  assert.deepEqual(sent, ['stock_in', 'stock_out', 'waste', 'adjustment']);
  for (const action of sent) assert.ok(sql.includes(`add value if not exists '${action}';`), action);
});
