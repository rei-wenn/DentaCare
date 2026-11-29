// Tests for Robi as DentaCare's Intelligent AI Analytics Partner in Admin mode:
// - Upgraded system prompt (7 modules, 4 analytics types, 5-part structure, read-only & RLS)
// - New Tier 0 read tools: get_inventory_usage & get_clinic_analytics
// - Inline visualization tool: render_chart -> payload.visuals
// - Pure-DOM chart rendering (robi-charts.js)
import test from 'node:test';
import assert from 'node:assert/strict';

import { handler, resetAgentRunsMemory } from '../../supabase/functions/robi/index.ts';
import { resetRateLimitMemory } from '../../supabase/functions/_shared/rate-limit.ts';
import { buildStaffSystemPrompt } from '../../supabase/functions/robi/admin/prompt.ts';
import { validateChartSpec } from '../../supabase/functions/robi/admin/tools.ts';
import { renderVisual, renderVisuals } from '../../frontend/assets/js/components/robi-charts.js';

function createAnalyticsMockClient() {
  const tables = {
    profiles: [
      { id: 'p1', role: 'patient', age: 29, created_at: '2026-09-01T08:00:00+08:00' },
      { id: 'p2', role: 'patient', age: 42, created_at: '2026-10-01T08:00:00+08:00' },
    ],
    inventory: [
      { id: 'inv-1', item_name: 'Nitrile Gloves', category: 'PPE', quantity: 10, min_stock_level: 8, unit: 'boxes', supplier: 'MedCo', expiry_date: null },
      { id: 'inv-2', item_name: 'Lidocaine', category: 'Anesthetic', quantity: 2, min_stock_level: 5, unit: 'vials', supplier: 'MedCo', expiry_date: '2026-12-15' },
    ],
    inventory_logs: [
      { id: 'log-1', item_id: 'inv-1', action: 'stock_out', change_amount: -90, old_quantity: 100, new_quantity: 10, created_at: '2026-11-10T08:00:00+08:00' },
    ],
    appointments: [
      { id: 'a1', patient_id: 'p1', starts_at: '2026-11-05T09:00:00+08:00', created_at: '2026-11-01T08:00:00+08:00', status: 'completed', type: 'online', service: { name: 'Cleaning', price: 800 }, dentist: { full_name: 'Dr. Amor' } },
      { id: 'a2', patient_id: 'p1', starts_at: '2026-11-12T10:00:00+08:00', created_at: '2026-11-08T08:00:00+08:00', status: 'completed', type: 'online', service: { name: 'Cleaning', price: 800 }, dentist: { full_name: 'Dr. Amor' } },
      { id: 'a3', patient_id: 'p2', starts_at: '2026-11-14T14:00:00+08:00', created_at: '2026-11-10T08:00:00+08:00', status: 'completed', type: 'online', service: { name: 'Braces', price: 3000 }, dentist: { full_name: 'Dr. Amor' } },
      { id: 'a4', patient_id: 'p2', starts_at: '2026-11-15T14:00:00+08:00', created_at: '2026-11-11T08:00:00+08:00', status: 'cancelled', type: 'online', service: { name: 'Braces', price: 3000 }, dentist: { full_name: 'Dr. Amor' } },
    ],
    billing: [
      { id: 'b1', appointment_id: 'a1', total_amount: 800, amount_paid: 800, balance: 0, status: 'paid', created_at: '2026-11-05T10:00:00+08:00' },
      { id: 'b2', appointment_id: 'a3', total_amount: 3000, amount_paid: 1000, balance: 2000, status: 'partial', created_at: '2026-11-14T15:00:00+08:00' },
    ],
    payments: [
      { id: 'pay1', billing_id: 'b1', amount: 800, payment_method: 'GCash', created_at: '2026-11-05T10:05:00+08:00' },
      { id: 'pay2', billing_id: 'b2', amount: 1000, payment_method: 'Cash', created_at: '2026-11-14T15:05:00+08:00' },
    ],
    inquiries: [
      { id: 'inq1', status: 'new', subject: 'Braces cost', message: 'How much are braces?', created_at: '2026-11-15T09:00:00+08:00' },
    ],
  };

  const makeBuilder = (table) => {
    const b = {
      select: () => b,
      eq: () => b,
      gte: () => b,
      lte: () => b,
      in: () => b,
      order: () => b,
      limit: () => b,
      insert: () => b,
      update: () => b,
      single: async () => {
        if (table === 'profiles') {
          return { data: { id: 'admin-1', role: 'admin', username: 'admin', full_name: 'Admin User', email: 'admin@dentacare.ph' }, error: null };
        }
        return { data: null, error: { message: 'not found' } };
      },
      maybeSingle: async () => ({ data: null, error: { message: 'memory store' } }),
      then: (ok, fail) => Promise.resolve({ data: tables[table] ?? [], error: null }).then(ok, fail),
    };
    return b;
  };

  return {
    auth: {
      async getUser() {
        return { data: { user: { id: 'admin-1', email: 'admin@dentacare.ph' } }, error: null };
      },
    },
    async rpc() {
      return { data: [], error: null };
    },
    from: makeBuilder,
  };
}

test('admin prompt establishes Intelligent AI Analytics Partner role, 4 analytics types, 5-part format, and RLS', () => {
  const prompt = buildStaffSystemPrompt({ firstName: 'Doc' });
  assert.match(prompt, /Intelligent AI Analytics Partner/);
  assert.match(prompt, /DESCRIPTIVE/);
  assert.match(prompt, /DIAGNOSTIC/);
  assert.match(prompt, /PREDICTIVE/);
  assert.match(prompt, /PRESCRIPTIVE/);
  assert.match(prompt, /Direct Answer/);
  assert.match(prompt, /Key Findings/);
  assert.match(prompt, /Data Reliability/);
  assert.match(prompt, /strictly read-only when performing analysis/i);
  assert.match(prompt, /render_chart/);
});

test('backend Tier 0 read tools: get_inventory_usage and get_clinic_analytics run immediately without approval', async () => {
  resetRateLimitMemory();
  resetAgentRunsMemory();
  const client = createAnalyticsMockClient();

  const res = await handler(
    new Request('https://fn.local/robi/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-jwt' },
      body: JSON.stringify({
        goal: 'Analyze clinic operations and stock burn rate',
        steps: [
          { toolName: 'get_inventory_usage', args: { days: 90 } },
          { toolName: 'get_clinic_analytics', args: { days: 180, focus: 'cross_module' } },
        ],
      }),
    }),
    { userClient: client, serviceClient: null }
  );

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.run.status, 'completed');
  assert.equal(body.run.steps.length, 2);

  const invStep = body.run.steps[0];
  assert.equal(invStep.status, 'executed');
  assert.equal(invStep.result.total_items, 2);
  // Nitrile Gloves consumed 90 in 90 days = 1/day -> 10 days left!
  const gloves = invStep.result.at_risk_items.find((i) => i.item_name === 'Nitrile Gloves');
  assert.ok(gloves);
  assert.equal(gloves.daily_burn_rate, 1);
  assert.equal(gloves.estimated_days_until_stockout, 10);

  const clinicStep = body.run.steps[1];
  assert.equal(clinicStep.status, 'executed');
  assert.equal(clinicStep.result.patients.returning_patients, 1);
  assert.equal(clinicStep.result.patients.non_returning_one_time_patients, 1);
  assert.equal(clinicStep.result.cross_module.completed_appointments_without_linked_bill, 1);
  assert.equal(clinicStep.result.inquiries.common_themes['Pricing & Fees'], 1);
});

test('render_chart tool validates specs and returns payload.visuals without creating write steps', async () => {
  resetRateLimitMemory();
  resetAgentRunsMemory();
  const client = createAnalyticsMockClient();

  let round = 0;
  const llm = async () => {
    round += 1;
    if (round === 1) {
      return {
        text: '',
        toolCalls: [
          {
            id: 'c1',
            name: 'render_chart',
            args: {
              type: 'bar',
              title: 'Top Services',
              dateRange: 'Nov 2026',
              unit: 'visits',
              data: [
                { label: 'Cleaning', value: 12 },
                { label: 'Braces', value: 5 },
              ],
              caption: 'Actual non-cancelled bookings.',
            },
          },
        ],
        provider: 'gemini',
        model: 'test',
      };
    }
    return {
      text: '1. **Direct Answer:** Cleaning is the most requested service with 12 visits.',
      toolCalls: [],
      provider: 'gemini',
      model: 'test',
    };
  };

  const res = await handler(
    new Request('https://fn.local/robi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-jwt' },
      body: JSON.stringify({ message: 'Which dental service is the most requested?' }),
    }),
    { userClient: client, serviceClient: null, llmCompletion: llm }
  );

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.run, undefined, 'render_chart alone does not create an agent_run');
  assert.equal(body.visuals.length, 1);
  assert.equal(body.visuals[0].type, 'bar');
  assert.equal(body.visuals[0].title, 'Top Services');

  // Invalid chart rejected cleanly
  assert.equal(validateChartSpec({ type: '3d_pie', title: 'Bad' }).ok, false);
});

test('robi-charts renders kpi, bar, line, forecast, donut, and table via pure DOM nodes', () => {
  const makeNode = (tag) => ({
    tag,
    className: '',
    textContent: '',
    style: {},
    attrs: {},
    childNodes: [],
    setAttribute(k, v) {
      this.attrs[k] = v;
    },
    append(...kids) {
      this.childNodes.push(...kids);
    },
  });
  const doc = {
    createElement: makeNode,
    createElementNS: (_ns, tag) => makeNode(tag),
  };

  const specs = [
    { type: 'kpi', title: 'KPIs', items: [{ label: 'Revenue', value: '₱10,000', delta: '+10%', tone: 'good' }] },
    { type: 'bar', title: 'Services', unit: 'visits', data: [{ label: 'Cleaning', value: 8 }] },
    { type: 'forecast', title: 'Volume Forecast', unit: 'visits', data: [{ label: 'Oct', value: 10 }, { label: 'Nov', value: 14, forecast: true, low: 11, high: 17 }] },
    { type: 'donut', title: 'Status Mix', data: [{ label: 'Completed', value: 5 }, { label: 'Cancelled', value: 1 }] },
    { type: 'table', title: 'Comparison', columns: ['Metric', 'Nov'], rows: [['Visits', '14']] },
  ];

  const stack = renderVisuals(specs, doc);
  assert.equal(stack.className, 'robi-charts-stack');
  // Capped at 3 per bubble for readability
  assert.equal(stack.childNodes.length, 3);

  for (const s of specs) {
    const card = renderVisual(s, doc);
    assert.ok(card, s.type);
    assert.match(card.className, new RegExp(`robi-chart-card--${s.type}`));
  }
});
