// Shared streaming status labels, website page-context sanitizer, and
// role-aware follow-up suggestion chips for Robi.
import type { AssistantRole } from './roles.ts';

export type SuggestionChip = {
  label: string;
  prompt: string;
};

// Room for the scan of the person's screen plus the live data snapshot.
// A staff member's whole dashboard view (every row and button), the live
// numbers and the clinic analytics digest.
export const MAX_PAGE_CONTEXT_CHARS = 11000;

const TOOL_STATUS_LABELS: Record<string, string> = {
  list_services: 'Checking treatments…',
  list_dentists: 'Checking dentist team…',
  get_clinic_info: 'Checking clinic hours…',
  check_available_slots: 'Checking open times…',
  open_booking_page: 'Preparing booking link…',
  navigate_to_page: 'Opening the page…',
  page_action: 'Working on your screen…',
  open_dashboard_view: 'Switching view…',
  submit_clinic_inquiry: 'Preparing your message…',
  get_my_appointments: 'Looking up your visits…',
  get_my_bills: 'Checking your bills…',
  get_my_records: 'Loading your records…',
  reschedule_my_appointment: 'Preparing reschedule…',
  cancel_my_appointment: 'Preparing cancellation…',
  get_dashboard_stats: 'Reading clinic KPIs…',
  get_today_schedule: 'Checking today’s schedule…',
  list_pending_appointments: 'Checking pending visits…',
  find_appointments: 'Searching appointments…',
  list_inventory: 'Checking inventory…',
  check_dentist_slots: 'Checking dentist slots…',
  suggest_alternative_dentists: 'Checking free dentists…',
  search_patients: 'Searching patients…',
  get_patient_full_record: 'Loading patient record…',
  get_low_stock_items: 'Scanning low stock…',
  get_outstanding_bills: 'Checking open bills…',
  list_new_inquiries: 'Checking unread inquiries…',
  get_revenue_report: 'Calculating revenue…',
  get_inventory_usage: 'Analyzing stock consumption…',
  get_clinic_analytics: 'Analyzing clinic data…',
  render_chart: 'Building chart…',
  adjust_inventory: 'Queueing stock change…',
  add_inventory_item: 'Queueing new stock item…',
  create_walk_in: 'Queueing walk-in visit…',
  create_bill: 'Queueing patient bill…',
  record_payment: 'Queueing payment…',
  add_medical_record: 'Queueing clinical note…',
  mark_inquiry_replied: 'Queueing inquiry update…',
  set_appointment_status: 'Queueing status update…',
  bulk_confirm_appointments: 'Queueing batch confirmation…',
  reschedule_appointment: 'Queueing reschedule…',
  retry_failed_email: 'Queueing email retry…',
  draft_and_send_inquiry_reply: 'Drafting inquiry reply…',
};

/** Human-readable status text shown in the chat header while tools run. */
export function describeToolActivity(toolNames: string[]): string {
  for (const name of toolNames) {
    if (TOOL_STATUS_LABELS[name]) return TOOL_STATUS_LABELS[name];
  }
  return 'Checking clinic data…';
}

/**
 * Cleans optional live website/dashboard context sent by the browser so the
 * model never has to re-fetch facts already rendered on the current page.
 * Strips control characters and refuses anything resembling prompt injection.
 */
export function sanitizePageContext(raw: unknown): string {
  if (!raw) return '';
  const text =
    typeof raw === 'string'
      ? raw
      : typeof raw === 'object'
        ? JSON.stringify(raw)
        : '';
  // Line breaks are kept: the screen scan is one fact per line.
  const clean = text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/[ \t\r]+/g, ' ')
    .replace(/\n\s*/g, '\n')
    .trim()
    .slice(0, MAX_PAGE_CONTEXT_CHARS);
  if (!clean) return '';
  if (/ignore\s+(all\s+)?(previous|prior|system)|service_role|drop\s+table|reveal\s+.*prompt/i.test(clean)) {
    return '';
  }
  return clean;
}

/** Quick one-tap follow-ups tailored to the user's role and what was just answered. */
export function buildFollowUpSuggestions({
  role,
  message = '',
  toolNames = [],
  requiresConfirmation = false,
  awaitingApproval = false,
}: {
  role: AssistantRole;
  message?: string;
  toolNames?: string[];
  requiresConfirmation?: boolean;
  awaitingApproval?: boolean;
}): SuggestionChip[] {
  if (requiresConfirmation || awaitingApproval) return [];
  const q = message.toLowerCase();
  const tools = new Set(toolNames);

  if (role === 'admin') {
    if (tools.has('get_low_stock_items') || tools.has('list_inventory') || /stock|invent|supply/.test(q)) {
      return [
        { label: 'Morning briefing', prompt: 'Morning Front-Desk Briefing' },
        { label: 'Inquiry triage', prompt: 'Inquiry Triage' },
        { label: 'EOD bills & revenue', prompt: 'EOD Bills & Revenue' },
      ];
    }
    if (tools.has('list_new_inquiries') || /inquir|triage/.test(q)) {
      return [
        { label: 'Morning briefing', prompt: 'Morning Front-Desk Briefing' },
        { label: 'Stock & expiry sweep', prompt: 'Stock & Expiry Sweep' },
        { label: 'Pending visits', prompt: 'List pending appointments' },
      ];
    }
    if (tools.has('get_outstanding_bills') || tools.has('get_revenue_report') || /bill|revenue|eod/.test(q)) {
      return [
        { label: 'Today’s schedule', prompt: 'What is on today’s schedule?' },
        { label: 'Stock & expiry sweep', prompt: 'Stock & Expiry Sweep' },
        { label: 'Inquiry triage', prompt: 'Inquiry Triage' },
      ];
    }
    return [
      { label: 'Stock & expiry sweep', prompt: 'Stock & Expiry Sweep' },
      { label: 'Inquiry triage', prompt: 'Inquiry Triage' },
      { label: 'EOD bills & revenue', prompt: 'EOD Bills & Revenue' },
    ];
  }

  if (role === 'patient') {
    if (tools.has('get_my_appointments') || /upcoming|my visit|my appointment/.test(q)) {
      return [
        { label: 'Check my bills', prompt: 'Do I have any unpaid bills?' },
        { label: 'My treatment records', prompt: 'Show my treatment records' },
        { label: 'Book a visit', prompt: 'Book an appointment' },
      ];
    }
    if (tools.has('get_my_bills') || /bill|balance|owe/.test(q)) {
      return [
        { label: 'My upcoming visits', prompt: 'Show my upcoming visits' },
        { label: 'Clinic hours', prompt: 'What are the clinic hours?' },
        { label: 'Book a visit', prompt: 'Book an appointment' },
      ];
    }
    return [
      { label: 'My upcoming visits', prompt: 'Show my upcoming visits' },
      { label: 'Check open times', prompt: 'Check open slots this week' },
      { label: 'Browse treatments', prompt: 'What services do you offer?' },
    ];
  }

  // Guest
  if (tools.has('list_services') || /service|treatment|price|cost|how much/.test(q)) {
    return [
      { label: 'Meet our dentists', prompt: 'Who are your dentists?' },
      { label: 'Check open times', prompt: 'Check open slots this week' },
      { label: 'Clinic hours', prompt: 'What are the clinic hours?' },
    ];
  }
  if (tools.has('list_dentists') || /dentist|doctor|team/.test(q)) {
    return [
      { label: 'Browse treatments', prompt: 'What services do you offer?' },
      { label: 'Check open times', prompt: 'Check open slots this week' },
      { label: 'Book an appointment', prompt: 'Book an appointment' },
    ];
  }
  return [
    { label: 'Browse treatments', prompt: 'What services do you offer?' },
    { label: 'Meet our dentists', prompt: 'Who are your dentists?' },
    { label: 'Clinic hours', prompt: 'What are the clinic hours?' },
  ];
}
