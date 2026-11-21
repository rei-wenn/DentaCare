import { AppError } from '../_shared/errors.ts';
import type { LlmToolSpec } from '../_shared/llm.ts';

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
];

export const DR_QUACK_TOOL_NAMES = DR_QUACK_TOOLS.map((t) => t.name);

export function getToolDefinition(toolName: string): QuackToolDefinition {
  const found = DR_QUACK_TOOLS.find((t) => t.name === toolName);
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
    riskTier: def.tier,
    targetTable: def.targetTable,
    proposedArgs: args,
  };
}

export async function executeQuackTool({
  toolName,
  args = {},
  userClient,
}: {
  toolName: string;
  args?: Record<string, unknown>;
  userClient: any;
}): Promise<Record<string, unknown>> {
  getToolDefinition(toolName);

  switch (toolName) {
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
      const { data, error } = await userClient
        .from('appointments')
        .select('id, starts_at, status, patient:profiles(full_name), service:services(name), dentist:dentists(full_name)')
        .eq('status', 'pending')
        .order('starts_at', { ascending: true })
        .limit(50);
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
      return { pendingAppointments: data ?? [] };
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

    case 'adjust_inventory': {
      const { data, error } = await userClient.rpc('admin_adjust_inventory', {
        p_item_id: args.itemId,
        p_delta: Number(args.delta),
        p_action: args.action ?? 'adjustment',
        p_notes: args.notes ?? null,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { item: data };
    }

    case 'create_walk_in': {
      const { data, error } = await userClient.rpc('admin_create_walk_in', {
        p_walk_in_name: args.walkInName,
        p_walk_in_contact: args.walkInContact ?? null,
        p_dentist_id: args.dentistId,
        p_service_id: args.serviceId,
        p_starts_at: args.startsAt,
        p_priority: args.priority ?? 'normal',
        p_notes: args.notes ?? null,
        p_patient_id: args.patientId ?? null,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { appointment: data };
    }

    case 'create_bill': {
      const { data, error } = await userClient.rpc('admin_create_bill', {
        p_patient_id: args.patientId ?? null,
        p_appointment_id: args.appointmentId ?? null,
        p_description: args.description,
        p_total_amount: Number(args.totalAmount),
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { bill: data };
    }

    case 'record_payment': {
      const { data, error } = await userClient.rpc('admin_record_payment', {
        p_billing_id: args.billingId,
        p_amount: Number(args.amount),
        p_payment_method: args.paymentMethod ?? 'Cash',
        p_reference_number: args.referenceNumber ?? null,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { paymentResult: data };
    }

    case 'mark_inquiry_replied': {
      const status = String(args.status ?? 'replied');
      const { data, error } = await userClient
        .from('inquiries')
        .update({ status })
        .eq('id', args.inquiryId)
        .select()
        .single();
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { inquiry: data };
    }

    case 'set_appointment_status': {
      const { data, error } = await userClient.rpc('admin_set_appointment_status', {
        p_appointment_id: args.appointmentId,
        p_status: args.status,
        p_reason: args.reason ?? null,
        p_undo: false,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { appointment: data };
    }

    case 'bulk_confirm_appointments': {
      const { data, error } = await userClient.rpc('admin_bulk_confirm_appointments', {
        p_appointment_ids: args.appointmentIds,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { outcomes: data ?? [] };
    }

    case 'reschedule_appointment': {
      const { data, error } = await userClient.rpc('admin_reschedule_appointment', {
        p_appointment_id: args.appointmentId,
        p_dentist_id: args.dentistId,
        p_starts_at: args.startsAt,
        p_notes: args.notes ?? null,
        p_reason: args.reason ?? null,
      });
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { appointment: data };
    }

    case 'retry_failed_email': {
      const { data, error } = await userClient
        .from('email_outbox')
        .update({ status: 'queued', scheduled_for: new Date().toISOString() })
        .eq('id', args.outboxId)
        .select()
        .single();
      if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 400);
      return { outbox: data };
    }
  }

  throw new AppError('UNKNOWN_TOOL', `Unsupported tool "${toolName}".`, 400);
}
