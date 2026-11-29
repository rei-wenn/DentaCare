// Plain-language answers for staff mode, written from tool results.
// Used when the model is unavailable or gathered data without writing an
// answer, so a staff question still gets the actual numbers and names
// instead of "All read-only checks completed."
import { splitGreeting } from '../greetings.ts';
import { manilaLabel } from '../patient/lookups.ts';

type StepLike = {
  tool_name: string;
  status: string;
  tool_args?: Record<string, unknown>;
  result: Record<string, any> | null;
};

const peso = (value: unknown) =>
  `${Number(value ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} pesos`;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function timeOf(value: unknown): string {
  const label = manilaLabel(value);
  return label ? label.split(', ').pop() ?? label : '';
}

function list(lines: string[], max = 5): string {
  const shown = lines.slice(0, max).map((l) => `• ${l}`);
  if (lines.length > max) shown.push(`• …and ${lines.length - max} more`);
  return shown.join('\n');
}

const WRITE_LABELS: Record<string, string> = {
  adjust_inventory: 'adjust stock',
  add_inventory_item: 'add an inventory item',
  create_walk_in: 'register a walk-in',
  create_bill: 'create a bill',
  record_payment: 'record a payment',
  add_medical_record: 'add a treatment record',
  mark_inquiry_replied: 'update an inquiry',
  set_appointment_status: 'change an appointment status',
  bulk_confirm_appointments: 'confirm pending appointments',
  reschedule_appointment: 'reschedule an appointment',
  retry_failed_email: 'retry a failed email',
  draft_and_send_inquiry_reply: 'send an inquiry reply',
};

function describeRead(step: StepLike): string | null {
  const r = step.result ?? {};
  switch (step.tool_name) {
    case 'get_dashboard_stats': {
      const s = r.stats ?? {};
      const parts = [
        s.today != null ? `${plural(Number(s.today), 'visit')} today` : null,
        s.pending != null ? `${s.pending} pending confirmation` : null,
        s.upcoming != null ? `${s.upcoming} upcoming overall` : null,
        s.unpaid_bills != null ? `${plural(Number(s.unpaid_bills), 'unpaid bill')}` : null,
        s.low_stock_items != null ? `${plural(Number(s.low_stock_items), 'low-stock item')}` : null,
      ].filter(Boolean);
      return parts.length ? `Clinic at a glance: ${parts.join(', ')}.` : null;
    }
    case 'get_today_schedule': {
      const visits: any[] = Array.isArray(r.schedule) ? r.schedule : [];
      if (!visits.length) return 'Nothing is on the schedule for today.';
      return `Today's schedule has ${plural(visits.length, 'visit')}:\n${list(
        visits.map((v) => `${timeOf(v.starts_at)} ${v.patient ?? 'Patient'} (${v.service ?? 'visit'}, ${v.dentist ?? 'dentist'}) · ${v.status}`)
      )}`;
    }
    case 'list_pending_appointments': {
      const pending: any[] = r.pendingAppointments ?? [];
      if (!pending.length) return 'No appointments are waiting for confirmation. The queue is clear.';
      return `${plural(pending.length, 'appointment')} ${pending.length === 1 ? 'is' : 'are'} waiting for confirmation:\n${list(
        pending.map((a) => `${a.when ?? manilaLabel(a.starts_at)}: ${a.patient?.full_name ?? 'Walk-in'}, ${a.service?.name ?? 'visit'}`)
      )}`;
    }
    case 'find_appointments': {
      const appts: any[] = r.appointments ?? [];
      const range = r.range?.from === r.range?.to ? r.range?.from : `${r.range?.from} to ${r.range?.to}`;
      if (!appts.length) return `No appointments found for ${range}.`;
      return `${plural(appts.length, 'appointment')} for ${range}:\n${list(
        appts.map((a) => `${a.when}: ${a.patientName}, ${a.service?.name ?? 'visit'} with ${a.dentist?.full_name ?? 'dentist'} · ${a.status}`)
      )}`;
    }
    case 'get_low_stock_items': {
      const items: any[] = r.items ?? [];
      if (!items.length) return 'Stock looks healthy. Nothing is at or below its minimum.';
      return `${plural(items.length, 'item')} ${items.length === 1 ? 'needs' : 'need'} restocking:\n${list(
        items.map((i) => `${i.item_name}: ${i.quantity} ${i.unit ?? ''} left (minimum ${i.min_stock_level ?? 0})`.replace(/\s+\(/, ' ('))
      )}`;
    }
    case 'list_inventory': {
      const items: any[] = r.items ?? [];
      if (!items.length) return 'No inventory items matched.';
      return `Inventory (${plural(items.length, 'item')}):\n${list(items.map((i) => `${i.item_name}: ${i.quantity} ${i.unit ?? ''}`.trim()))}`;
    }
    case 'get_outstanding_bills': {
      const bills: any[] = r.bills ?? [];
      if (!bills.length) return 'There are no unpaid or partially paid bills.';
      const total = bills.reduce((sum, b) => sum + Number(b.balance ?? 0), 0);
      return `${plural(bills.length, 'bill')} still open, ${peso(total)} outstanding in total:\n${list(
        bills.map((b) => `${b.patient?.full_name ?? 'Patient'}: ${peso(b.balance)} (${b.description ?? 'bill'})`)
      )}`;
    }
    case 'list_new_inquiries': {
      const inq: any[] = r.inquiries ?? [];
      if (!inq.length) return 'No new inquiries. The inbox is clear.';
      return `${plural(inq.length, 'new inquiry').replace('inquirys', 'inquiries')}:\n${list(
        inq.map((i) => `${i.name ?? 'Someone'}: "${String(i.message ?? '').slice(0, 70)}${String(i.message ?? '').length > 70 ? '…' : ''}"`)
      )}`;
    }
    case 'get_revenue_report': {
      const rep = r.report ?? {};
      return rep.total_revenue != null
        ? `Revenue over the last ${step.tool_args?.days ?? 30} days: ${peso(rep.total_revenue)}.`
        : 'The revenue report came back without a total.';
    }
    case 'get_inventory_usage': {
      const atRisk: any[] = Array.isArray(r.at_risk_items) ? r.at_risk_items : [];
      if (!atRisk.length) return `Inventory usage checked (${r.period_days ?? 90} days): no supplies are currently at stock-out risk.`;
      return `${plural(atRisk.length, 'supply item')} at stock-out or low-stock risk:\n${list(
        atRisk.map((i) =>
          `${i.item_name}: ${i.quantity} ${i.unit ?? 'pcs'} left${i.estimated_days_until_stockout != null ? ` (~${i.estimated_days_until_stockout} days left)` : ` (min ${i.min_stock_level})`}`
        )
      )}`;
    }
    case 'get_clinic_analytics': {
      const fin = r.financials ?? {};
      const ap = r.appointments ?? {};
      return `Clinic analytics (${r.period_days ?? 180} days): ${plural(Number(ap.total_bookings ?? 0), 'booking')} (${ap.completion_rate_pct ?? 0}% completed, ${ap.cancellation_rate_pct ?? 0}% cancelled, ${ap.no_show_rate_pct ?? 0}% no-show), ${peso(fin.collected_revenue)} collected of ${peso(fin.gross_billed)} billed (${fin.collection_rate_pct ?? 0}% collection rate).`;
    }
    case 'search_patients': {
      const pts: any[] = r.patients ?? [];
      if (!pts.length) return `No patients matched "${step.tool_args?.query ?? ''}".`;
      return `Found ${plural(pts.length, 'patient')}:\n${list(pts.map((p) => `${p.full_name}${p.email ? ` (${p.email})` : ''}`))}`;
    }
    case 'get_patient_full_record': {
      const rec = r.record ?? {};
      const name = rec.profile?.full_name ?? 'This patient';
      const visits = Array.isArray(rec.appointments) ? rec.appointments.length : 0;
      return `${name} has ${plural(visits, 'visit')} on file.`;
    }
  }
  return null;
}

export function summarizeStaffSteps(steps: StepLike[]): string {
  const lines: string[] = [];
  for (const step of steps) {
    if (step.status === 'executed') {
      const text = describeRead(step);
      if (text) lines.push(text);
    } else if (step.status === 'failed') {
      lines.push(`I couldn't ${step.tool_name.replace(/_/g, ' ')}: ${step.result?.error ?? 'it failed'}.`);
    }
  }
  const waiting = steps.filter((s) => s.status === 'awaiting_approval');
  if (waiting.length) {
    const what = [...new Set(waiting.map((s) => WRITE_LABELS[s.tool_name] ?? s.tool_name.replace(/_/g, ' ')))];
    lines.push(
      `I've prepared ${plural(waiting.length, 'change')} (${what.join(', ')}). Nothing has been changed yet. Shall I go ahead?`
    );
  }
  return lines.join('\n\n') || 'I checked, but there was nothing to report.';
}

/** The greeting to say back, as it was given: "hello good evening" gives "Hello, good evening". */
export function greetingWord(q: string): string {
  return splitGreeting(q).greeting ?? 'Hi';
}

/** Greetings and small talk get a reply, not a database sweep. */
export function staffSmallTalk(message: string, firstName: string | null): string | null {
  const q = message.trim().toLowerCase();
  const hi = firstName ? `, ${firstName}` : '';
  const { greeting, rest } = splitGreeting(q);
  if (greeting && !rest) {
    return `${greeting}${hi}! What can I help with?`;
  }
  // Whole-message small talk only: "thanks, now show today's schedule" is a request.
  if (/^(thanks|thank you|ty|salamat|thx)\b[\s,!.]*(so much|a lot)?[\s,!.]*(robi)?[\s,!.]*$/.test(q)) return `Anytime${hi}! Anything else?`;
  if (/^(how are you|how'?s it going)( doing)?( today)?[\s,!.?]*$/.test(q)) return "Doing great and ready to help! What's on your list?";
  if (/^(who are you|what are you|what (can|do) you do|what you can do|what can you (help( me)?|do) (with|for me)|how (can|do|will) you help( me)?|what do you help with)[\s,!.?]*(robi)?[\s,!.?]*$/.test(q)) {
    return "I'm Robi, the staff copilot. Ask me about today's schedule, any appointment, a patient's record, open bills, revenue, stock or inquiries. I can also prepare changes like confirmations, restocks or payments for you to approve.";
  }
  if (/^(bye|goodbye|see you( later| soon)?)\b[\s,!.]*(robi)?[\s,!.]*$/.test(q)) return 'See you later. Have a smooth shift!';
  return null;
}

/**
 * What a patient asks for on their own behalf ("my upcoming visits", "do I owe",
 * "book me"). That is the patient assistant's job; staff look patients up by name.
 * Bare "my appointments" is left alone: staff use it for the clinic's schedule.
 */
const PATIENT_SELF_SERVICE_RE =
  /\b(my (upcoming|next) (appointments?|visits?|check-?ups?)|my (visits?|bookings?|bills?|balances?|receipts?|dental records?|treatment records?)|my (teeth|tooth|gums?|braces)|do i owe|i owe|book (me|myself)|my patient portal)\b/;

/** Nothing to do with running the clinic. ("Prescription" and "dosage" stay: treatment records carry them.) */
const STAFF_OFF_TOPIC_RE =
  /\b(crypto|bitcoin|investing|forex|stock market|write (me )?(a |some )?code|python|javascript|programming|homework|essay|poem|recipe|weather|lottery|spotify|youtube|netflix|tiktok|playlists?|play (some |a |me )?(music|songs?)|songs?|movies?|video games?|what (medicine|medication|antibiotic|painkiller)s? should i (take|use))\b/;

export const STAFF_PATIENT_REQUEST_REPLY =
  "That's the patient assistant's job, so I can't do it here. In staff mode I run clinic operations: schedules, appointments, patient records, bills, stock and inquiries. To check a patient's visits or bills, tell me their name.";

export const STAFF_OFF_TOPIC_REPLY =
  "Sorry, I can't help with that. It's outside my responsibilities and not part of my job: as the staff copilot I only help run the clinic: schedules, appointments, patient records, bills, revenue, stock and inquiries.";

/** The staff copilot's refusal for a patient's own request, otherwise null. */
export function staffPatientRequestRefusal(message: string): string | null {
  return PATIENT_SELF_SERVICE_RE.test(message.trim().toLowerCase()) ? STAFF_PATIENT_REQUEST_REPLY : null;
}

/** The staff copilot's refusal for an off-topic ask, otherwise null. */
export function staffOffTopicRefusal(message: string): string | null {
  return STAFF_OFF_TOPIC_RE.test(message.trim().toLowerCase()) ? STAFF_OFF_TOPIC_REPLY : null;
}
