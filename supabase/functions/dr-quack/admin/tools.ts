import { AppError } from '../../_shared/errors.ts';
import type { LlmToolSpec } from '../../_shared/llm.ts';

export const MAX_TOOL_STEPS = 10;

export type RiskTier = 'read' | 'write_low' | 'write_high';

export type QuackToolDefinition = LlmToolSpec & {
  tier: RiskTier;
  targetTable: string;
};

export const DR_QUACK_TOOLS: QuackToolDefinition[] = [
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
    description: 'List pending appointments awaiting confirmation.',
    parameters: { type: 'object', properties: {} },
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
    description: 'Search registered clinic patients by name or email.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' } },
    },
  },
  {
    name: 'get_patient_full_record',
    tier: 'read',
    targetTable: 'profiles',
    description: 'Fetch full patient visits, medical records, and bills.',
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
const QUACK_TOOL_ALIASES: Record<string, string> = {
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

export const DR_QUACK_TOOL_NAMES = [
  ...DR_QUACK_TOOLS.map((t) => t.name),
  ...Object.keys(QUACK_TOOL_ALIASES),
];

export function resolveCanonicalToolName(toolName: string): string {
  return QUACK_TOOL_ALIASES[toolName] ?? toolName;
}

export function getToolDefinition(toolName: string): QuackToolDefinition {
  const canonical = resolveCanonicalToolName(toolName);
  const found = DR_QUACK_TOOLS.find((t) => t.name === canonical);
  if (!found) {
    throw new AppError('UNKNOWN_TOOL', `Tool "${toolName}" is not registered for Dr. Quack.`, 400);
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

export async function executeQuackTool({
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
      return { schedule: data ?? [] };
    }

    case 'list_pending_appointments': {
      let query = userClient
        .from('appointments')
        .select('id, starts_at, status, patient:profiles(full_name), service:services(name), dentist:dentists(full_name)')
        .order('starts_at', { ascending: true })
        .limit(50);
      if (normalizedArgs.status) {
        query = query.eq('status', normalizedArgs.status);
      } else {
        query = query.eq('status', 'pending');
      }
      const { data, error } = await query;
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      return { pendingAppointments: data ?? [] };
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

    case 'search_patients': {
      const { data, error } = await userClient
        .from('profiles')
        .select('id, full_name, username, email, phone, age')
        .eq('role', 'patient')
        .limit(50);
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      const q = String(normalizedArgs.query ?? '').trim().toLowerCase();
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
