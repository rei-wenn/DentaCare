import { AppError } from '../../_shared/errors.ts';
import type { LlmToolSpec } from '../../_shared/llm.ts';
import { manilaLabel } from '../patient/lookups.ts';

export const MAX_TOOL_STEPS = 10;

export type RiskTier = 'read' | 'write_low' | 'write_high';

export type RobiToolDefinition = LlmToolSpec & {
  tier: RiskTier;
  targetTable: string;
};

export const ROBI_TOOLS: RobiToolDefinition[] = [
  // Tier 0: Read-only tools (auto-executed during /plan)
  {
    name: 'get_dashboard_stats',
    tier: 'read',
    targetTable: 'appointments',
    description: 'Fetch today/week clinic KPIs (appointments, pending, revenue, low stock).',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'get_today_schedule',
    tier: 'read',
    targetTable: 'appointments',
    description: 'Fetch today’s clinic schedule in Asia/Manila time.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'list_pending_appointments',
    tier: 'read',
    targetTable: 'appointments',
    description: 'List pending appointments awaiting confirmation (soonest first), with their ids for confirming.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'find_appointments',
    tier: 'read',
    targetTable: 'appointments',
    description:
      'Find appointments in a date range (Asia/Manila), optionally filtered by status, patient name or dentist name. Use for questions like "who is coming tomorrow", "Dr. Cruz\'s schedule on Friday" or "Ana\'s next visit".',
    parameters: {
      type: 'object',
      properties: {
        dateFrom: { type: 'string', description: 'Start date YYYY-MM-DD. Defaults to today.' },
        dateTo: { type: 'string', description: 'End date YYYY-MM-DD (inclusive). Defaults to dateFrom.' },
        status: { type: 'string', description: 'pending, confirmed, completed, cancelled or no_show.' },
        patient: { type: 'string', description: 'Part of the patient or walk-in name.' },
        dentist: { type: 'string', description: 'Part of the dentist name.' },
      },
    },
  },
  {
    name: 'list_inventory',
    tier: 'read',
    targetTable: 'inventory',
    description: 'List inventory items with quantity, minimum level, unit, category and expiry. Optional name/category filter.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Part of the item name or category.' } },
    },
  },
  {
    name: 'check_dentist_slots',
    tier: 'read',
    targetTable: 'appointments',
    description: 'Check open slots for a dentist, date, and service.',
    parameters: {
      type: 'object',
      properties: {
        dentistId: { type: 'string' },
        date: { type: 'string' },
        serviceId: { type: 'string' },
      },
      required: ['dentistId', 'date', 'serviceId'],
    },
  },
  {
    name: 'suggest_alternative_dentists',
    tier: 'read',
    targetTable: 'dentists',
    description: 'Find alternative dentists available at the same slot.',
    parameters: {
      type: 'object',
      properties: {
        dentistId: { type: 'string' },
        startsAt: { type: 'string' },
        serviceId: { type: 'string' },
      },
      required: ['dentistId', 'startsAt', 'serviceId'],
    },
  },
  {
    name: 'search_patients',
    tier: 'read',
    targetTable: 'profiles',
    description: 'Search registered clinic patients by part of their name, username or email. Returns ids for get_patient_full_record.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Part of the name, username or email.' } },
    },
  },
  {
    name: 'get_patient_full_record',
    tier: 'read',
    targetTable: 'profiles',
    description: 'Fetch one patient’s profile, visits, treatment records and bills. Needs the patient id from search_patients.',
    parameters: {
      type: 'object',
      properties: { patientId: { type: 'string' } },
      required: ['patientId'],
    },
  },
  {
    name: 'get_low_stock_items',
    tier: 'read',
    targetTable: 'inventory',
    description: 'List inventory items at or below minimum stock levels.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'get_outstanding_bills',
    tier: 'read',
    targetTable: 'billing',
    description: 'List unpaid and partially paid clinic bills.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'list_new_inquiries',
    tier: 'read',
    targetTable: 'inquiries',
    description: 'List new unread patient inquiries from the Contact page.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'get_revenue_report',
    tier: 'read',
    targetTable: 'payments',
    description: 'Fetch clinic revenue and peak-hour reports over N days.',
    parameters: {
      type: 'object',
      properties: { days: { type: 'number' } },
    },
  },
  {
    name: 'get_inventory_usage',
    tier: 'read',
    targetTable: 'inventory_logs',
    description:
      'Analyze inventory movements, supply consumption velocity, daily burn rate, estimated days until stock-out, and reorder priorities from inventory and inventory_logs over N days (default 90). Use for "which supplies will run out soon?", consumption trends, or stock depletion forecasts.',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Lookback window in days (default 90, max 365).' },
        query: { type: 'string', description: 'Optional filter by item name or category.' },
      },
    },
  },
  {
    name: 'get_clinic_analytics',
    tier: 'read',
    targetTable: 'appointments',
    description:
      'Run a deep, read-only, anonymized cross-module analytics query across appointments, services, dentists, patients, billing, payments, and inquiries over N days (default 180, max 365). Returns monthly series, cancellation/no-show breakdowns by day/hour/service, returning vs non-returning patient counts, payment methods, inquiry themes, and cross-module ratios.',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Lookback window in days (default 180, max 365).' },
        focus: {
          type: 'string',
          enum: ['overview', 'revenue', 'appointments', 'patients', 'services', 'inquiries', 'cross_module'],
          description: 'Optional focus area; defaults to overview.',
        },
      },
    },
  },

  // Tier 1: Internal write tools (require admin approval)
  {
    name: 'adjust_inventory',
    tier: 'write_low',
    targetTable: 'inventory',
    description: 'Adjust stock quantity and write an inventory audit log entry.',
    parameters: {
      type: 'object',
      properties: {
        itemId: { type: 'string' },
        delta: { type: 'number' },
        action: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['itemId', 'delta'],
    },
  },
  {
    name: 'add_inventory_item',
    tier: 'write_low',
    targetTable: 'inventory',
    description: 'Create a new supply/medicine item in inventory.',
    parameters: {
      type: 'object',
      properties: {
        itemName: { type: 'string' },
        category: { type: 'string' },
        unit: { type: 'string' },
        quantity: { type: 'number' },
        minStockLevel: { type: 'number' },
        supplier: { type: 'string' },
        expiryDate: { type: 'string' },
      },
      required: ['itemName'],
    },
  },
  {
    name: 'create_walk_in',
    tier: 'write_low',
    targetTable: 'appointments',
    description: 'Register a clinic walk-in appointment.',
    parameters: {
      type: 'object',
      properties: {
        walkInName: { type: 'string' },
        walkInContact: { type: 'string' },
        dentistId: { type: 'string' },
        serviceId: { type: 'string' },
        startsAt: { type: 'string' },
        priority: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['walkInName', 'dentistId', 'serviceId', 'startsAt'],
    },
  },
  {
    name: 'create_bill',
    tier: 'write_low',
    targetTable: 'billing',
    description: 'Create a new patient bill.',
    parameters: {
      type: 'object',
      properties: {
        patientId: { type: 'string' },
        appointmentId: { type: 'string' },
        description: { type: 'string' },
        totalAmount: { type: 'number' },
      },
      required: ['description', 'totalAmount'],
    },
  },
  {
    name: 'record_payment',
    tier: 'write_low',
    targetTable: 'payments',
    description: 'Record a patient payment against an open bill.',
    parameters: {
      type: 'object',
      properties: {
        billingId: { type: 'string' },
        amount: { type: 'number' },
        paymentMethod: { type: 'string' },
        referenceNumber: { type: 'string' },
      },
      required: ['billingId', 'amount', 'paymentMethod'],
    },
  },
  {
    name: 'add_medical_record',
    tier: 'write_low',
    targetTable: 'medical_records',
    description: 'Add a clinical treatment note for a patient.',
    parameters: {
      type: 'object',
      properties: {
        patientId: { type: 'string' },
        dentistId: { type: 'string' },
        diagnosis: { type: 'string' },
        treatment: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['patientId', 'diagnosis', 'treatment'],
    },
  },
  {
    name: 'mark_inquiry_replied',
    tier: 'write_low',
    targetTable: 'inquiries',
    description: 'Update an inquiry status to replied or archived.',
    parameters: {
      type: 'object',
      properties: {
        inquiryId: { type: 'string' },
        status: { type: 'string' },
      },
      required: ['inquiryId'],
    },
  },

  // Tier 2: Patient-facing write tools (require admin approval)
  {
    name: 'set_appointment_status',
    tier: 'write_high',
    targetTable: 'appointments',
    description: 'Transition an appointment status (e.g., confirm, cancel, complete).',
    parameters: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string' },
        status: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['appointmentId', 'status'],
    },
  },
  {
    name: 'bulk_confirm_appointments',
    tier: 'write_high',
    targetTable: 'appointments',
    description: 'Confirm multiple pending appointments safely in bulk.',
    parameters: {
      type: 'object',
      properties: {
        appointmentIds: { type: 'array', items: { type: 'string' } },
      },
      required: ['appointmentIds'],
    },
  },
  {
    name: 'reschedule_appointment',
    tier: 'write_high',
    targetTable: 'appointments',
    description: 'Reschedule an appointment to a new dentist/time slot.',
    parameters: {
      type: 'object',
      properties: {
        appointmentId: { type: 'string' },
        dentistId: { type: 'string' },
        startsAt: { type: 'string' },
        notes: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['appointmentId', 'dentistId', 'startsAt'],
    },
  },
  {
    name: 'retry_failed_email',
    tier: 'write_high',
    targetTable: 'email_outbox',
    description: 'Requeue a failed email_outbox item for delivery.',
    parameters: {
      type: 'object',
      properties: {
        outboxId: { type: 'string' },
      },
      required: ['outboxId'],
    },
  },
  {
    name: 'draft_and_send_inquiry_reply',
    tier: 'write_high',
    targetTable: 'inquiries',
    description: 'Draft an email reply to a patient inquiry, mark the inquiry as replied, and queue notification.',
    parameters: {
      type: 'object',
      properties: {
        inquiryId: { type: 'string' },
        recipientEmail: { type: 'string' },
        recipientName: { type: 'string' },
        replyBody: { type: 'string' },
      },
      required: ['inquiryId', 'replyBody'],
    },
  },
];

// Plan 06 tool aliases mapped cleanly to canonical tool names above
const ROBI_TOOL_ALIASES: Record<string, string> = {
  get_dashboard_overview: 'get_dashboard_stats',
  query_appointments: 'list_pending_appointments',
  list_unpaid_bills: 'get_outstanding_bills',
  audit_inventory_alerts: 'get_low_stock_items',
  adjust_inventory_stock: 'adjust_inventory',
  create_patient_bill: 'create_bill',
  record_patient_payment: 'record_payment',
  confirm_appointments_bulk: 'bulk_confirm_appointments',
  cancel_appointment_with_reason: 'set_appointment_status',
  mark_appointment_status: 'set_appointment_status',
  retry_failed_emails: 'retry_failed_email',
};

/**
 * The staff dashboard's views (admin/index.html#<key>) and their nav labels.
 * Must match STAFF_VIEWS in frontend/assets/js/components/robi-navigator.js.
 */
export const STAFF_VIEW_LABELS: Readonly<Record<string, string>> = Object.freeze({
  overview: 'Today',
  appointments: 'Appointments',
  patients: 'Patients',
  inquiries: 'Inquiries',
  revenue: 'Revenue',
  bills: 'Bills',
  stock: 'Stock',
  analytics: 'Analytics',
});

/**
 * Switches the dashboard view on the admin's screen. Not a clinic tool: it
 * reads and writes nothing, is never a plan step, and the browser does the switch.
 */
export const OPEN_DASHBOARD_VIEW_TOOL: LlmToolSpec = {
  name: 'open_dashboard_view',
  description:
    'Switch the admin\'s screen to a dashboard view. Use ONLY when they ask to go to, open, show or switch to a view or page ("go to stock", "open the bills page", "take me to inquiries"). Views: overview (Today), appointments, patients, inquiries, revenue, bills, stock, analytics.',
  parameters: {
    type: 'object',
    properties: {
      view: { type: 'string', enum: Object.keys(STAFF_VIEW_LABELS), description: 'The view to show.' },
    },
    required: ['view'],
  },
};

/**
 * What Robi can do on the admin's own screen, from what it shows (the browser
 * does it: frontend/assets/js/components/robi-actions.js, STAFF_PAGE_ACTIONS
 * plus the public website's PAGE_ACTIONS). Like open_dashboard_view it reads
 * and writes no clinic data, so it is never a plan step or an audit entry.
 */
export const STAFF_PAGE_ACTIONS: Readonly<Record<string, string>> = Object.freeze({
  click:
    'press a button or link on the screen (target: its label as the screen shows it, e.g. "Adjust", "Add stock item", "View profile"; within: the row it is on, e.g. "Lidocaine", "Maria Santos")',
  choose: 'pick an option in a filter menu on the screen (target: the option, e.g. "Low stock", "Pending"; within, optional: the menu, e.g. "Status")',
  search: 'type into a search box on the screen (target: the words; within, optional: which box, e.g. "patients", "stock")',
  clear_search: 'empty the search boxes on the screen (target "filters" resets the filter menus, "all" both)',
  sort_by: 'sort the table on the screen by a column (target: the column, e.g. "Patient", "Status")',
  close: 'close the window or form open on top of the screen',
  open_service: "public website only: open a treatment's details (target: the treatment)",
  show_dentists: 'public website only: bring the dentists into view',
  show_services: 'public website only: bring the treatments into view',
  open_faq: 'public website only: open one FAQ question (target: words from it)',
});

const STAFF_PAGE_ACTIONS_NEEDING_TARGET = new Set(['click', 'choose', 'search', 'sort_by', 'open_service', 'open_faq']);

/**
 * Buttons that change the clinic's records by themselves: anything that
 * books, confirms, sends, pays, cancels, deletes, saves or signs out, and
 * more. Kept in step with RISKY_LABEL_RE and STAFF_RISKY_LABEL_RE in
 * robi-actions.js. The admin's browser never presses one straight away:
 * it asks them "Shall I go ahead?" and presses it only on their yes.
 */
const STAFF_RISKY_LABEL_RE =
  /\b(confirm\w*|submit\w*|send\w*|delete\w*|remove\w*|cancel\w*|pay|paying|payment|purchase|buy|checkout|log ?out|logout|sign ?out|signout|save\w*|update\w*|approve\w*|reject\w*|decline\w*|reschedule\w*|resend|reset|book (?:now|it|this|that)|place order|deactivate|unsubscribe|complete\w*|mark\w*|retry\w*|apply\w*|undo|print\w*|add to|record\w*|restore\w*|archive\w*|refund\w*|void\w*|dispense\w*|deduct\w*|receive\w*|check ?in|check ?out|no ?show|discharge\w*|assign\w*|merge\w*|import\w*|upload\w*)\b/i;

const cleanScreenArg = (value: unknown) =>
  String(value ?? '')
    .replace(/[^\p{L}\p{N} &'.:-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);

/** Checks a staff page_action call. The action itself happens in the admin's browser. */
export function staffPageAction(args: Record<string, unknown>): Record<string, unknown> {
  const action = String(args?.action ?? '').trim();
  if (!Object.hasOwn(STAFF_PAGE_ACTIONS, action)) {
    return { ok: false, error: `There is no "${action}" page action. Use one of: ${Object.keys(STAFF_PAGE_ACTIONS).join(', ')}.` };
  }
  const target = cleanScreenArg(args?.target);
  const within = cleanScreenArg(args?.within);
  if (STAFF_PAGE_ACTIONS_NEEDING_TARGET.has(action) && !target) {
    return { ok: false, error: `${action} needs a target: ${STAFF_PAGE_ACTIONS[action]}.` };
  }
  const asksFirst = action === 'click' && STAFF_RISKY_LABEL_RE.test(target);
  return {
    ok: true,
    action,
    ...(target ? { target } : {}),
    ...(within ? { within } : {}),
    note: asksFirst
      ? `"${target}" changes the clinic's records: the admin's screen asks them "Shall I go ahead?" and presses it only on their yes. Do not describe the result.`
      : "The admin's screen is doing this now and will say what happened. Do not describe the result.",
  };
}

/** The screen tool: Robi's hands on the admin's own screen. */
export const STAFF_PAGE_ACTION_TOOL: LlmToolSpec = {
  name: 'page_action',
  description:
    "Do something on the admin's own screen with what it shows (see \"Controls Robi can use\" in the screen scan): press a button, pick a filter option, search, sort, close a window. Use it when they ask you to press, open, show, filter, search or sort something on screen (\"adjust lidocaine\", \"show the low stock items\", \"open Maria's profile\"). For a change described in words (confirming, completing, restocking, recording a payment), use the write tools. Press a button that changes records (Complete, Confirm, Remove, Save…) only when the admin asks for that button by name: their screen asks them first and presses it on their yes.",
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: Object.keys(STAFF_PAGE_ACTIONS),
        description: Object.entries(STAFF_PAGE_ACTIONS)
          .map(([name, what]) => `${name}: ${what}`)
          .join('; '),
      },
      target: { type: 'string', description: 'What it applies to, in the words the screen uses.' },
      within: { type: 'string', description: 'Optional: the row (for click) or the menu / search box (for choose and search).' },
    },
    required: ['action'],
  },
};

const VALID_CHART_TYPES = new Set(['bar', 'line', 'forecast', 'donut', 'table', 'kpi']);

/** Validates and normalizes a chart specification from render_chart. Never mutates data. */
export function validateChartSpec(args: Record<string, unknown>): Record<string, unknown> {
  const type = String(args?.type ?? '').trim().toLowerCase();
  if (!VALID_CHART_TYPES.has(type)) {
    return {
      ok: false,
      error: `Invalid chart type "${type}". Use one of: ${Array.from(VALID_CHART_TYPES).join(', ')}.`,
    };
  }
  const title = String(args?.title ?? '').trim().slice(0, 100);
  if (!title) {
    return { ok: false, error: 'Chart title is required.' };
  }
  const dateRange = String(args?.dateRange ?? '').trim().slice(0, 80);
  const caption = String(args?.caption ?? '').trim().slice(0, 240);
  const unit = String(args?.unit ?? '').trim().slice(0, 24);

  if (type === 'table') {
    const columns = Array.isArray(args?.columns)
      ? args.columns.map((c) => String(c ?? '').trim().slice(0, 40)).filter(Boolean).slice(0, 6)
      : [];
    const rows = Array.isArray(args?.rows)
      ? args.rows
          .filter((r) => Array.isArray(r))
          .slice(0, 12)
          .map((r: unknown[]) => r.slice(0, columns.length || 6).map((cell) => String(cell ?? '').slice(0, 60)))
      : [];
    if (!columns.length || !rows.length) {
      return { ok: false, error: 'Table charts require non-empty columns and rows.' };
    }
    return {
      ok: true,
      visual: { type, title, dateRange, caption, columns, rows },
      note: 'Table queued for rendering in the admin chat bubble. Include your concise written interpretation.',
    };
  }

  if (type === 'kpi') {
    const items = Array.isArray(args?.items)
      ? args.items
          .filter((it) => it && typeof it === 'object')
          .slice(0, 6)
          .map((it: any) => ({
            label: String(it.label ?? '').trim().slice(0, 48),
            value: String(it.value ?? '').trim().slice(0, 32),
            delta: it.delta != null ? String(it.delta).trim().slice(0, 32) : '',
            tone: ['good', 'watch', 'info'].includes(String(it.tone)) ? String(it.tone) : 'info',
          }))
          .filter((it) => it.label && it.value)
      : [];
    if (!items.length) return { ok: false, error: 'KPI summary requires at least one item with label and value.' };
    return {
      ok: true,
      visual: { type, title, dateRange, caption, items },
      note: 'KPI summary queued for rendering in the admin chat bubble.',
    };
  }

  // bar, line, forecast, donut
  const data = Array.isArray(args?.data)
    ? args.data
        .filter((d) => d && typeof d === 'object')
        .slice(0, 14)
        .map((d: any) => ({
          label: String(d.label ?? '').trim().slice(0, 40),
          value: Number.isFinite(Number(d.value)) ? Number(d.value) : 0,
          display: d.display != null ? String(d.display).trim().slice(0, 32) : '',
          forecast: Boolean(d.forecast),
          low: Number.isFinite(Number(d.low)) ? Number(d.low) : null,
          high: Number.isFinite(Number(d.high)) ? Number(d.high) : null,
        }))
        .filter((d) => d.label)
    : [];
  if (!data.length) {
    return { ok: false, error: `${type} chart requires a non-empty data array of { label, value }.` };
  }
  return {
    ok: true,
    visual: { type, title, dateRange, caption, unit, data },
    note: 'Chart queued for rendering in the admin chat bubble. Include your written analysis and cite the same figures.',
  };
}

/** Visual rendering tool: emits structured charts/tables inside the admin chat bubble. */
export const RENDER_CHART_TOOL: LlmToolSpec = {
  name: 'render_chart',
  description:
    'Render an inline analytical visualization in the admin chat bubble using actual retrieved data or clearly labeled forecast data. Types: bar (comparisons), line (trends over time), forecast (historical trend + forecast points with forecast: true and optional low/high), donut (distributions), table (detailed multi-column comparisons), kpi (key metric summary strip). Always include title, dateRange, and caption.',
  parameters: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['bar', 'line', 'forecast', 'donut', 'table', 'kpi'] },
      title: { type: 'string', description: 'Clear chart title.' },
      dateRange: { type: 'string', description: 'Reporting or forecasting period label.' },
      caption: { type: 'string', description: 'Brief explanation or method note.' },
      unit: { type: 'string', description: 'Optional unit such as "PHP", "visits", "%", or "days".' },
      data: {
        type: 'array',
        description: 'For bar, line, forecast, or donut: array of { label, value, display?, forecast?, low?, high? }.',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            value: { type: 'number' },
            display: { type: 'string' },
            forecast: { type: 'boolean' },
            low: { type: 'number' },
            high: { type: 'number' },
          },
          required: ['label', 'value'],
        },
      },
      items: {
        type: 'array',
        description: 'For kpi: array of { label, value, delta?, tone? ("good"|"watch"|"info") }.',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            value: { type: 'string' },
            delta: { type: 'string' },
            tone: { type: 'string' },
          },
          required: ['label', 'value'],
        },
      },
      columns: {
        type: 'array',
        description: 'For table: column headers.',
        items: { type: 'string' },
      },
      rows: {
        type: 'array',
        description: 'For table: rows of string cells.',
        items: { type: 'array', items: { type: 'string' } },
      },
    },
    required: ['type', 'title'],
  },
};

export const ROBI_TOOL_NAMES = [
  ...ROBI_TOOLS.map((t) => t.name),
  ...Object.keys(ROBI_TOOL_ALIASES),
];

export function resolveCanonicalToolName(toolName: string): string {
  return ROBI_TOOL_ALIASES[toolName] ?? toolName;
}

export function getToolDefinition(toolName: string): RobiToolDefinition {
  const canonical = resolveCanonicalToolName(toolName);
  const found = ROBI_TOOLS.find((t) => t.name === canonical);
  if (!found) {
    throw new AppError('UNKNOWN_TOOL', `Tool "${toolName}" is not registered for Robi.`, 400);
  }
  return found;
}

export function getToolRiskTier(toolName: string): RiskTier {
  return getToolDefinition(toolName).tier;
}

export function buildStepPreviewDiff(
  toolName: string,
  args: Record<string, unknown> = {}
): Record<string, unknown> {
  const def = getToolDefinition(toolName);
  return {
    tool: toolName,
    canonicalTool: def.name,
    riskTier: def.tier,
    targetTable: def.targetTable,
    proposedArgs: args,
  };
}

export async function executeRobiTool({
  toolName,
  args = {},
  userClient,
  serviceClient = null,
}: {
  toolName: string;
  args?: Record<string, unknown>;
  userClient: any;
  serviceClient?: any;
}): Promise<Record<string, unknown>> {
  const canonical = resolveCanonicalToolName(toolName);
  getToolDefinition(canonical);

  const normalizedArgs =
    toolName === 'cancel_appointment_with_reason'
      ? { ...args, status: 'cancelled' }
      : args;

  switch (canonical) {
    case 'get_dashboard_stats': {
      const { data, error } = await userClient.rpc('admin_dashboard_stats');
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      return { stats: data };
    }

    case 'get_today_schedule': {
      const { data, error } = await userClient.rpc('admin_today_schedule');
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      return {
        schedule: Array.isArray(data)
          ? data.map((a: any) => ({ ...a, when: manilaLabel(a.starts_at) }))
          : data ?? [],
      };
    }

    case 'list_pending_appointments': {
      let query = userClient
        .from('appointments')
        .select('id, starts_at, status, patient:profiles(full_name), service:services(name), dentist:dentists!appointments_dentist_id_fkey(full_name)')
        .order('starts_at', { ascending: true })
        .limit(50);
      if (normalizedArgs.status) {
        query = query.eq('status', normalizedArgs.status);
      } else {
        query = query.eq('status', 'pending');
      }
      const { data, error } = await query;
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      return {
        pendingAppointments: (data ?? []).map((a: any) => ({ ...a, when: manilaLabel(a.starts_at) })),
      };
    }

    case 'check_dentist_slots': {
      const { data, error } = await userClient.rpc('get_available_slots', {
        p_dentist_id: normalizedArgs.dentistId,
        p_date: normalizedArgs.date,
        p_service_id: normalizedArgs.serviceId,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { slots: data ?? [] };
    }

    case 'suggest_alternative_dentists': {
      const { data, error } = await userClient.rpc('suggest_alternative_dentists', {
        p_dentist_id: normalizedArgs.dentistId,
        p_starts_at: normalizedArgs.startsAt,
        p_service_id: normalizedArgs.serviceId,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { alternatives: data ?? [] };
    }

    case 'find_appointments': {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
      const isDate = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '').slice(0, 10));
      const from = isDate(normalizedArgs.dateFrom) ? String(normalizedArgs.dateFrom).slice(0, 10) : today;
      const to = isDate(normalizedArgs.dateTo) ? String(normalizedArgs.dateTo).slice(0, 10) : from;
      let query = userClient
        .from('appointments')
        .select(
          'id, starts_at, ends_at, status, type, walk_in_name, notes, patient:profiles(id, full_name), service:services(name), dentist:dentists!appointments_dentist_id_fkey(id, full_name)'
        )
        .gte('starts_at', `${from}T00:00:00+08:00`)
        .lte('starts_at', `${to}T23:59:59+08:00`)
        .order('starts_at', { ascending: true })
        .limit(200);
      if (normalizedArgs.status) query = query.eq('status', String(normalizedArgs.status));
      const { data, error } = await query;
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      const patientQ = String(normalizedArgs.patient ?? '').trim().toLowerCase();
      const dentistQ = String(normalizedArgs.dentist ?? '').trim().toLowerCase().replace(/^(dr\.?|dra\.?)\s+/, '');
      const appointments = (data ?? [])
        .filter((a: any) =>
          !patientQ ||
          String(a.patient?.full_name ?? a.walk_in_name ?? '').toLowerCase().includes(patientQ)
        )
        .filter((a: any) => !dentistQ || String(a.dentist?.full_name ?? '').toLowerCase().includes(dentistQ))
        .map((a: any) => ({
          ...a,
          when: manilaLabel(a.starts_at),
          patientName: a.patient?.full_name ?? a.walk_in_name ?? 'Walk-in',
        }));
      return { range: { from, to, timezone: 'Asia/Manila' }, count: appointments.length, appointments };
    }

    case 'list_inventory': {
      const { data, error } = await userClient
        .from('inventory')
        .select('id, item_name, category, quantity, min_stock_level, unit, supplier, expiry_date')
        .order('item_name', { ascending: true });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      const q = String(normalizedArgs.query ?? '').trim().toLowerCase();
      const items = (data ?? []).filter(
        (i: any) =>
          !q ||
          String(i.item_name ?? '').toLowerCase().includes(q) ||
          String(i.category ?? '').toLowerCase().includes(q)
      );
      return { count: items.length, items };
    }

    case 'search_patients': {
      const q = String(normalizedArgs.query ?? '').trim().toLowerCase();
      let patientQuery = userClient
        .from('profiles')
        .select('id, full_name, username, email, phone, age')
        .eq('role', 'patient');
      // Search the whole table, not just the first page of patients.
      const safe = q.replace(/[^a-z0-9@._\-\s]/gi, '').trim();
      if (safe && typeof patientQuery.or === 'function') {
        patientQuery = patientQuery.or(
          `full_name.ilike.%${safe}%,email.ilike.%${safe}%,username.ilike.%${safe}%`
        );
      }
      const { data, error } = await patientQuery.limit(50);
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      const filtered = q
        ? (data ?? []).filter(
            (p: any) =>
              String(p.full_name ?? '').toLowerCase().includes(q) ||
              String(p.email ?? '').toLowerCase().includes(q) ||
              String(p.username ?? '').toLowerCase().includes(q)
          )
        : data ?? [];
      return { patients: filtered };
    }

    case 'get_patient_full_record': {
      const { data, error } = await userClient.rpc('get_patient_details', {
        p_patient_id: normalizedArgs.patientId,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { record: data };
    }

    case 'get_low_stock_items': {
      const { data, error } = await userClient
        .from('inventory')
        .select('id, item_name, quantity, min_stock_level, unit, expiry_date')
        .order('quantity', { ascending: true });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      const low = (data ?? []).filter(
        (i: any) => i.quantity <= 0 || ((i.min_stock_level ?? 0) > 0 && i.quantity <= i.min_stock_level)
      );
      return { items: low };
    }

    case 'get_outstanding_bills': {
      const { data, error } = await userClient
        .from('billing')
        .select('id, description, total_amount, balance, status, patient:profiles(full_name)')
        .in('status', ['unpaid', 'partial'])
        .order('created_at', { ascending: false });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      return { bills: data ?? [] };
    }

    case 'list_new_inquiries': {
      const { data, error } = await userClient
        .from('inquiries')
        .select('id, name, email, message, created_at, status')
        .eq('status', 'new')
        .order('created_at', { ascending: false });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      return { inquiries: data ?? [] };
    }

    case 'get_revenue_report': {
      const { data, error } = await userClient.rpc('admin_reports', {
        p_days: Number(normalizedArgs.days ?? 30),
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { report: data };
    }

    case 'get_inventory_usage': {
      const days = Math.min(365, Math.max(7, Number(normalizedArgs.days ?? 90) || 90));
      const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();
      const q = String(normalizedArgs.query ?? '').trim().toLowerCase();

      const [invRes, logsRes] = await Promise.all([
        userClient
          .from('inventory')
          .select('id, item_name, category, quantity, min_stock_level, unit, supplier, expiry_date')
          .order('item_name', { ascending: true }),
        userClient
          .from('inventory_logs')
          .select('id, item_id, action, change_amount, old_quantity, new_quantity, created_at')
          .gte('created_at', sinceIso)
          .order('created_at', { ascending: false })
          .limit(1000),
      ]);

      if (invRes.error) throw new AppError('TOOL_EXECUTION_FAILED', invRes.error.message, 500);
      const logsAvailable = !logsRes.error;
      const logs: any[] = logsAvailable && Array.isArray(logsRes.data) ? logsRes.data : [];

      const usageByItem = new Map<string, { consumed: number; restocked: number; events: number }>();
      for (const l of logs) {
        const cur = usageByItem.get(l.item_id) ?? { consumed: 0, restocked: 0, events: 0 };
        const amt = Number(l.change_amount ?? 0);
        if (amt < 0 || String(l.action ?? '').toLowerCase().includes('out')) {
          cur.consumed += Math.abs(amt);
        } else if (amt > 0) {
          cur.restocked += amt;
        }
        cur.events += 1;
        usageByItem.set(l.item_id, cur);
      }

      const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
      const items = (invRes.data ?? [])
        .filter(
          (i: any) =>
            !q ||
            String(i.item_name ?? '').toLowerCase().includes(q) ||
            String(i.category ?? '').toLowerCase().includes(q)
        )
        .map((i: any) => {
          const u = usageByItem.get(i.id) ?? { consumed: 0, restocked: 0, events: 0 };
          const qty = Number(i.quantity ?? 0);
          const min = Number(i.min_stock_level ?? 0);
          const dailyBurn = u.consumed > 0 ? Number((u.consumed / days).toFixed(3)) : 0;
          const estDaysLeft = dailyBurn > 0 ? Math.round(qty / dailyBurn) : null;
          const status =
            qty <= 0 ? 'out_of_stock' : min > 0 && qty <= min ? 'low_stock' : 'in_stock';
          const expired = Boolean(i.expiry_date && i.expiry_date <= todayIso);
          return {
            item_name: i.item_name,
            category: i.category ?? '',
            unit: i.unit ?? 'pcs',
            quantity: qty,
            min_stock_level: min,
            status,
            expired,
            expiry_date: i.expiry_date ?? null,
            consumed_in_period: u.consumed,
            restocked_in_period: u.restocked,
            movement_events: u.events,
            daily_burn_rate: dailyBurn,
            estimated_days_until_stockout: estDaysLeft,
          };
        })
        .sort((a: any, b: any) => {
          const aScore = a.quantity <= 0 ? -1 : (a.estimated_days_until_stockout ?? 9999);
          const bScore = b.quantity <= 0 ? -1 : (b.estimated_days_until_stockout ?? 9999);
          return aScore - bScore || a.quantity - b.quantity;
        });

      const atRiskSoon = items.filter(
        (i: any) =>
          i.status !== 'in_stock' ||
          (i.estimated_days_until_stockout != null && i.estimated_days_until_stockout <= 30)
      );

      return {
        period_days: days,
        logs_available: logsAvailable,
        total_movement_events: logs.length,
        total_items: items.length,
        at_risk_count: atRiskSoon.length,
        at_risk_items: atRiskSoon.slice(0, 15),
        top_consumed: [...items]
          .filter((i: any) => i.consumed_in_period > 0)
          .sort((a: any, b: any) => b.consumed_in_period - a.consumed_in_period)
          .slice(0, 10),
        data_reliability: logsAvailable
          ? logs.length > 0
            ? `Based on ${logs.length} stock movement log(s) over the last ${days} days.`
            : `No stock movement logs were recorded in the last ${days} days; depletion estimates fall back to current quantity vs minimum threshold.`
          : 'Stock movement history could not be read; showing current stock levels vs minimum thresholds only.',
      };
    }

    case 'get_clinic_analytics': {
      const days = Math.min(365, Math.max(14, Number(normalizedArgs.days ?? 180) || 180));
      const focus = String(normalizedArgs.focus ?? 'overview');
      const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();
      const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });

      const [apptsRes, billsRes, paymentsRes, patientsRes, inqRes] = await Promise.all([
        userClient
          .from('appointments')
          .select(
            'id, patient_id, starts_at, created_at, status, type, service:services(name, price), dentist:dentists!appointments_dentist_id_fkey(full_name)'
          )
          .gte('starts_at', sinceIso)
          .order('starts_at', { ascending: true })
          .limit(1000),
        userClient
          .from('billing')
          .select('id, appointment_id, total_amount, amount_paid, balance, status, created_at')
          .gte('created_at', sinceIso)
          .limit(1000),
        userClient
          .from('payments')
          .select('id, billing_id, amount, payment_method, created_at')
          .gte('created_at', sinceIso)
          .limit(1000),
        userClient
          .from('profiles')
          .select('id, age, created_at')
          .eq('role', 'patient')
          .limit(1000),
        userClient
          .from('inquiries')
          .select('id, status, subject, message, created_at')
          .gte('created_at', sinceIso)
          .limit(500),
      ]);

      const appts: any[] = !apptsRes.error && Array.isArray(apptsRes.data) ? apptsRes.data : [];
      const bills: any[] = !billsRes.error && Array.isArray(billsRes.data) ? billsRes.data : [];
      const payments: any[] = !paymentsRes.error && Array.isArray(paymentsRes.data) ? paymentsRes.data : [];
      const patients: any[] = !patientsRes.error && Array.isArray(patientsRes.data) ? patientsRes.data : [];
      const inquiries: any[] = !inqRes.error && Array.isArray(inqRes.data) ? inqRes.data : [];

      const toManilaDate = (v: unknown) => {
        const d = new Date(String(v ?? ''));
        return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
      };
      const toManilaHour = (v: unknown) => {
        const d = new Date(String(v ?? ''));
        return Number.isNaN(d.getTime())
          ? null
          : Number(d.toLocaleString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', hour12: false })) % 24;
      };
      const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

      // Appointments & cross-module breakdowns (anonymized — no patient PII)
      const statusCounts: Record<string, number> = { completed: 0, confirmed: 0, pending: 0, cancelled: 0, no_show: 0 };
      const monthlyVisits = new Map<string, { visits: number; completed: number; cancelled: number; no_show: number }>();
      const byService = new Map<string, { requests: number; completed: number; cancelled: number; no_show: number; est_value: number }>();
      const byWeekday = new Map<string, { total: number; cancelled: number; no_show: number }>();
      const byHour = new Map<number, { total: number; cancelled: number; no_show: number }>();
      const patientCompletedCounts = new Map<string, number>();
      let unclosedPast = 0;

      for (const a of appts) {
        const st = String(a.status ?? 'pending').toLowerCase();
        statusCounts[st] = (statusCounts[st] ?? 0) + 1;
        const iso = toManilaDate(a.starts_at);
        const mk = iso.slice(0, 7);
        if (mk) {
          const m = monthlyVisits.get(mk) ?? { visits: 0, completed: 0, cancelled: 0, no_show: 0 };
          if (st !== 'cancelled') m.visits += 1;
          if (st === 'completed') m.completed += 1;
          if (st === 'cancelled') m.cancelled += 1;
          if (st === 'no_show') m.no_show += 1;
          monthlyVisits.set(mk, m);
        }
        const svcName = String(a.service?.name ?? 'Dental Visit');
        const svcPrice = Number(a.service?.price ?? 0);
        const sv = byService.get(svcName) ?? { requests: 0, completed: 0, cancelled: 0, no_show: 0, est_value: 0 };
        if (st !== 'cancelled') {
          sv.requests += 1;
          sv.est_value += svcPrice;
        }
        if (st === 'completed') sv.completed += 1;
        if (st === 'cancelled') sv.cancelled += 1;
        if (st === 'no_show') sv.no_show += 1;
        byService.set(svcName, sv);

        if (iso) {
          const wd = DAY_NAMES[new Date(`${iso}T12:00:00Z`).getUTCDay()];
          const wdRow = byWeekday.get(wd) ?? { total: 0, cancelled: 0, no_show: 0 };
          wdRow.total += 1;
          if (st === 'cancelled') wdRow.cancelled += 1;
          if (st === 'no_show') wdRow.no_show += 1;
          byWeekday.set(wd, wdRow);
          if (iso < todayIso && (st === 'pending' || st === 'confirmed')) unclosedPast += 1;
        }

        const hr = toManilaHour(a.starts_at);
        if (hr != null) {
          const hRow = byHour.get(hr) ?? { total: 0, cancelled: 0, no_show: 0 };
          hRow.total += 1;
          if (st === 'cancelled') hRow.cancelled += 1;
          if (st === 'no_show') hRow.no_show += 1;
          byHour.set(hr, hRow);
        }

        if (a.patient_id && st === 'completed') {
          patientCompletedCounts.set(a.patient_id, (patientCompletedCounts.get(a.patient_id) ?? 0) + 1);
        }
      }

      // Financial summary
      const cancelledBillIds = new Set(bills.filter((b) => String(b.status).toLowerCase() === 'cancelled').map((b) => b.id));
      const liveBills = bills.filter((b) => String(b.status).toLowerCase() !== 'cancelled');
      const livePayments = payments.filter((p) => Number(p.amount ?? 0) > 0 && !cancelledBillIds.has(p.billing_id));
      const grossBilled = liveBills.reduce((s, b) => s + Number(b.total_amount ?? 0), 0);
      const collected = livePayments.reduce((s, p) => s + Number(p.amount ?? 0), 0);
      const openBills = liveBills.filter((b) => ['unpaid', 'partial'].includes(String(b.status).toLowerCase()));
      const outstanding = openBills.reduce((s, b) => s + Math.max(0, Number(b.balance ?? 0)), 0);

      const monthlyRevenue = new Map<string, number>();
      const paymentMethods = new Map<string, number>();
      for (const p of livePayments) {
        const mk = toManilaDate(p.created_at).slice(0, 7);
        if (mk) monthlyRevenue.set(mk, (monthlyRevenue.get(mk) ?? 0) + Number(p.amount ?? 0));
        const method = String(p.payment_method ?? 'Other');
        paymentMethods.set(method, (paymentMethods.get(method) ?? 0) + Number(p.amount ?? 0));
      }

      // Patient retention (anonymized)
      const treatedPatients = patientCompletedCounts.size;
      const returningPatients = [...patientCompletedCounts.values()].filter((c) => c >= 2).length;
      const oneTimePatients = treatedPatients - returningPatients;

      // Cross-module: completed appointments vs billing
      const billedApptIds = new Set(liveBills.map((b) => b.appointment_id).filter(Boolean));
      const completedAppts = appts.filter((a) => String(a.status).toLowerCase() === 'completed');
      const completedWithoutBill = completedAppts.filter((a) => !billedApptIds.has(a.id)).length;

      // Inquiry themes (keyword grouping, anonymized)
      const themeRules: Array<[string, RegExp]> = [
        ['Pricing & Fees', /\b(price|cost|how much|fee|rate|payment|installment|promo)\b/i],
        ['Scheduling & Hours', /\b(book|schedule|slot|available|open|hours|appointment|resched)\b/i],
        ['Braces & Orthodontics', /\b(braces|ortho|retainer|aligner|adjustment)\b/i],
        ['Cleaning & Check-up', /\b(clean|prophylaxis|check-?up|consult)\b/i],
        ['Pain & Emergency', /\b(pain|ache|toothache|swollen|emergency|extract|wisdom)\b/i],
      ];
      const themeCounts: Record<string, number> = {};
      for (const iq of inquiries) {
        const txt = `${iq.subject ?? ''} ${iq.message ?? ''}`;
        for (const [label, re] of themeRules) {
          if (re.test(txt)) themeCounts[label] = (themeCounts[label] ?? 0) + 1;
        }
      }

      const monthKeys = [...new Set([...monthlyVisits.keys(), ...monthlyRevenue.keys()])].sort();

      return {
        focus,
        period_days: days,
        as_of: todayIso,
        timezone: 'Asia/Manila',
        appointments: {
          total_bookings: appts.length,
          status_counts: statusCounts,
          completion_rate_pct: appts.length ? Math.round((statusCounts.completed / appts.length) * 100) : 0,
          cancellation_rate_pct: appts.length ? Math.round((statusCounts.cancelled / appts.length) * 100) : 0,
          no_show_rate_pct:
            statusCounts.completed + statusCounts.no_show
              ? Math.round((statusCounts.no_show / (statusCounts.completed + statusCounts.no_show)) * 100)
              : 0,
          unclosed_past_appointments: unclosedPast,
          by_weekday: [...byWeekday.entries()].map(([day, v]) => ({ day, ...v })),
          by_hour: [...byHour.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([hour, v]) => ({ hour: `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`, ...v })),
        },
        services: [...byService.entries()]
          .map(([name, v]) => ({ name, ...v }))
          .sort((a, b) => b.requests - a.requests || b.est_value - a.est_value),
        financials: {
          gross_billed: grossBilled,
          collected_revenue: collected,
          collection_rate_pct: grossBilled > 0 ? Math.round((collected / grossBilled) * 100) : 0,
          open_bills_count: openBills.length,
          outstanding_balance: outstanding,
          collected_per_completed_visit: statusCounts.completed ? Math.round(collected / statusCounts.completed) : 0,
          payment_methods: [...paymentMethods.entries()]
            .map(([method, amount]) => ({ method, amount }))
            .sort((a, b) => b.amount - a.amount),
        },
        patients: {
          total_registered: patients.length,
          treated_in_period: treatedPatients,
          returning_patients: returningPatients,
          non_returning_one_time_patients: oneTimePatients,
          returning_rate_pct: treatedPatients ? Math.round((returningPatients / treatedPatients) * 100) : 0,
        },
        inquiries: {
          total_in_period: inquiries.length,
          unread: inquiries.filter((q) => String(q.status).toLowerCase() === 'new').length,
          replied: inquiries.filter((q) => String(q.status).toLowerCase() === 'replied').length,
          common_themes: themeCounts,
        },
        cross_module: {
          monthly_series: monthKeys.map((month) => ({
            month,
            visits: monthlyVisits.get(month)?.visits ?? 0,
            completed: monthlyVisits.get(month)?.completed ?? 0,
            cancelled: monthlyVisits.get(month)?.cancelled ?? 0,
            no_show: monthlyVisits.get(month)?.no_show ?? 0,
            collected_revenue: monthlyRevenue.get(month) ?? 0,
          })),
          completed_appointments_without_linked_bill: completedWithoutBill,
        },
        data_reliability: {
          appointments_capped: appts.length >= 1000,
          unclosed_past_appointments: unclosedPast,
          note: 'Aggregated and anonymized for analytics; all timestamps normalized to Asia/Manila.',
        },
      };
    }

    case 'adjust_inventory': {
      const { data, error } = await userClient.rpc('admin_adjust_inventory', {
        p_item_id: normalizedArgs.itemId,
        p_delta: Number(normalizedArgs.delta),
        p_action: normalizedArgs.action ?? 'adjustment',
        p_notes: normalizedArgs.notes ?? null,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { item: data };
    }

    case 'add_inventory_item': {
      const { data, error } = await userClient
        .from('inventory')
        .insert({
          item_name: normalizedArgs.itemName,
          category: normalizedArgs.category ?? null,
          unit: normalizedArgs.unit ?? 'pcs',
          quantity: Math.max(0, Number(normalizedArgs.quantity ?? 0)),
          min_stock_level: Math.max(0, Number(normalizedArgs.minStockLevel ?? 0)),
          supplier: normalizedArgs.supplier ?? null,
          expiry_date: normalizedArgs.expiryDate ?? null,
        })
        .select()
        .single();
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { item: data };
    }

    case 'create_walk_in': {
      const { data, error } = await userClient.rpc('admin_create_walk_in', {
        p_walk_in_name: normalizedArgs.walkInName,
        p_walk_in_contact: normalizedArgs.walkInContact ?? null,
        p_dentist_id: normalizedArgs.dentistId,
        p_service_id: normalizedArgs.serviceId,
        p_starts_at: normalizedArgs.startsAt,
        p_priority: normalizedArgs.priority ?? 'normal',
        p_notes: normalizedArgs.notes ?? null,
        p_patient_id: normalizedArgs.patientId ?? null,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { appointment: data };
    }

    case 'create_bill': {
      const { data, error } = await userClient.rpc('admin_create_bill', {
        p_patient_id: normalizedArgs.patientId ?? null,
        p_appointment_id: normalizedArgs.appointmentId ?? null,
        p_description: normalizedArgs.description,
        p_total_amount: Number(normalizedArgs.totalAmount),
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { bill: data };
    }

    case 'record_payment': {
      const { data, error } = await userClient.rpc('admin_record_payment', {
        p_billing_id: normalizedArgs.billingId,
        p_amount: Number(normalizedArgs.amount),
        p_payment_method: normalizedArgs.paymentMethod ?? 'Cash',
        p_reference_number: normalizedArgs.referenceNumber ?? null,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { paymentResult: data };
    }

    case 'add_medical_record': {
      const manilaToday = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
      const { data, error } = await userClient
        .from('medical_records')
        .insert({
          patient_id: normalizedArgs.patientId,
          dentist_id: normalizedArgs.dentistId ?? null,
          diagnosis: normalizedArgs.diagnosis,
          treatment: normalizedArgs.treatment,
          notes: normalizedArgs.notes ?? null,
          record_date: manilaToday,
        })
        .select()
        .single();
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { medicalRecord: data };
    }

    case 'mark_inquiry_replied': {
      const status = String(normalizedArgs.status ?? 'replied');
      const { data, error } = await userClient
        .from('inquiries')
        .update({ status })
        .eq('id', normalizedArgs.inquiryId)
        .select()
        .single();
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { inquiry: data };
    }

    case 'set_appointment_status': {
      const { data, error } = await userClient.rpc('admin_set_appointment_status', {
        p_appointment_id: normalizedArgs.appointmentId,
        p_status: normalizedArgs.status,
        p_reason: normalizedArgs.reason ?? null,
        p_undo: false,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { appointment: data };
    }

    case 'bulk_confirm_appointments': {
      const { data, error } = await userClient.rpc('admin_bulk_confirm_appointments', {
        p_appointment_ids: normalizedArgs.appointmentIds,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { outcomes: data ?? [] };
    }

    case 'reschedule_appointment': {
      const { data, error } = await userClient.rpc('admin_reschedule_appointment', {
        p_appointment_id: normalizedArgs.appointmentId,
        p_dentist_id: normalizedArgs.dentistId,
        p_starts_at: normalizedArgs.startsAt,
        p_notes: normalizedArgs.notes ?? null,
        p_reason: normalizedArgs.reason ?? null,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { appointment: data };
    }

    case 'retry_failed_email': {
      const { data, error } = await userClient
        .from('email_outbox')
        .update({
          status: 'queued',
          attempts: 0,
          last_error: null,
          scheduled_for: new Date().toISOString(),
        })
        .eq('id', normalizedArgs.outboxId)
        .select()
        .single();
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { outbox: data };
    }

    case 'draft_and_send_inquiry_reply': {
      const inquiryId = String(normalizedArgs.inquiryId ?? '').trim();
      const replyBody = String(normalizedArgs.replyBody ?? '').trim();
      if (!inquiryId || !replyBody) {
        throw new AppError('VALIDATION_ERROR', 'inquiryId and replyBody are required.', 400);
      }

      const { data, error } = await userClient
        .from('inquiries')
        .update({ status: 'replied' })
        .eq('id', inquiryId)
        .select()
        .single();
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);

      const recipientEmail = String(normalizedArgs.recipientEmail ?? data?.email ?? '').trim();
      const recipientName = String(normalizedArgs.recipientName ?? data?.name ?? '').trim();
      let emailQueued = false;

      const outboxClient = serviceClient ?? userClient;
      if (recipientEmail && typeof outboxClient?.from === 'function') {
        try {
          const outRes = await outboxClient.from('email_outbox').insert({
            recipient_email: recipientEmail,
            recipient_name: recipientName || 'Patient',
            template_key: 'inquiry_reply',
            event_version: `inquiry_reply:${inquiryId}`,
            payload: { inquiryId, replyBody, recipient_name: recipientName || 'Patient' },
            status: 'queued',
            scheduled_for: new Date().toISOString(),
          });
          emailQueued = !outRes?.error;
        } catch {
          // email_outbox direct inserts are restricted to service_role under RLS; staff audit trail still records the reply
        }
      }

      return {
        inquiry: data,
        draftedReply: {
          inquiryId,
          recipientEmail: recipientEmail || null,
          recipientName: recipientName || null,
          replyBody,
          emailQueued,
        },
      };
    }
  }

  throw new AppError('UNKNOWN_TOOL', `Unsupported tool "${toolName}".`, 400);
}
