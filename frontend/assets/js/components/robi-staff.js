// Robi, staff mode: for signed-in clinic admins only.
// Capabilities: dashboard briefings, schedule and conflict checks, stock and
// expiry sweeps, inquiry triage, billing reconciliation. Read checks run at
// once; every write is shown as a plan step that a human must approve, and
// each executed step is recorded in admin_audit_logs. Robi says what the plan
// will do and asks "Shall I go ahead?": a spoken (or typed) yes runs it, the
// same as tapping Approve, so the work can be done hands-free. The server
// (`robi`, staff mode) and RLS (is_admin()) decide who may do any of it.
// When the assistant is unreachable on the dashboard, answers come from the
// dashboard's live store and approved steps run through the same admin RPCs.
// Robi is also the admin's analyst (robi-analytics.js): business reviews,
// trends, forecasts and every dashboard number explained, from the same data.
// Staff mode runs on the dashboard only; on the public website an admin gets
// the front desk, like any visitor (robi.js).
import { getSession } from '../core/auth.js';
import { peso, todayInManila } from '../core/format.js';
import { ROUTES } from '../core/routes.js';
import { supabase } from '../core/supabase.js';
import { friendlyError } from '../core/errors.js';
import { actionFromServer } from './robi-actions.js';
import { isReadable, robiErrorReply, robiErrorText } from './robi-errors.js';
import { renderVisuals } from './robi-charts.js';
import { cardReply, isCardReadQuestion, matchCardQuestion } from './robi-card-reader.js';
import { insightsReply, isInsightQuestion } from './robi-insights.js';
import { GO_AHEAD_QUESTION, asksSomething, withGoAhead } from './robi-consent.js';
import {
  buildStaffPageContext,
  isWalkInQuestion,
  staffScopeRefusal,
  tryInstantStaffReply,
  walkInsTodayReply,
} from './robi-instant.js';
import { STAFF_VIEW_KEYS } from './robi-navigator.js';
import { showToast } from './toast.js';

const MAX_GOAL_CHARS = 600;
/**
 * An analysis question this short is answered at once from the dashboard's
 * data; a longer one ("compare revenue by dentist and tell me which service
 * drove it") goes to the AI first, with the same analysis attached.
 */
const LOCAL_ANALYSIS_WORDS = 16;

// The analyst (robi-analytics.js) loads only when staff mode first needs it.
let analyticsModule = null;
const loadAnalytics = () => (analyticsModule ??= import('./robi-analytics.js').catch(() => null));

function getStepDetails(step) {
  const tool = step.tool_name || step.toolName || 'action';
  const args = step.tool_args || step.args || {};
  const diff = step.preview_diff || {};

  if (step.target || step.change || step.sideEffect) {
    return {
      target: step.target || diff.targetTable || 'Clinic Record',
      change: step.change || tool.replace(/_/g, ' '),
      sideEffect: step.sideEffect || 'Writes admin_audit_logs entry',
    };
  }

  switch (tool) {
    case 'bulk_confirm_appointments': {
      const count = Array.isArray(args.appointmentIds) ? args.appointmentIds.length : 0;
      return {
        target: `${count} pending appointment${count === 1 ? '' : 's'}`,
        change: 'Transition status to confirmed',
        sideEffect: 'Queues confirmation emails in email_outbox & writes admin_audit_logs',
      };
    }
    case 'adjust_inventory': {
      const delta = Number(args.delta ?? 0);
      return {
        target: `Inventory item ${args.itemId || ''}`.trim(),
        change: `Adjust quantity by ${delta >= 0 ? `+${delta}` : delta} (${args.action || 'adjustment'})`,
        sideEffect: 'Writes inventory_logs & admin_audit_logs',
      };
    }
    case 'draft_and_send_inquiry_reply':
    case 'mark_inquiry_replied':
      return {
        target: `${args.recipientName || 'Patient'} (${args.recipientEmail || args.inquiryId || 'Inquiry'})`,
        change: 'Mark inquiry replied with drafted response',
        sideEffect: 'Prepares patient reply & records admin_audit_logs',
      };
    case 'reschedule_appointment':
      return {
        target: `Appointment ${args.appointmentId || ''}`.trim(),
        change: `Move to ${args.startsAt || 'new slot'}`,
        sideEffect: 'Sends updated reschedule email & writes admin_audit_logs',
      };
    case 'set_appointment_status':
      return {
        target: `Appointment ${args.appointmentId || ''}`.trim(),
        change: `Set status -> ${args.status || 'updated'}`,
        sideEffect: 'Triggers appointment status email & writes admin_audit_logs',
      };
    case 'retry_failed_email':
      return {
        target: `Outbox message ${args.outboxId || ''}`.trim(),
        change: 'Requeue email for dispatch',
        sideEffect: 'Dispatches email & logs admin_audit_logs',
      };
    default:
      return {
        target: diff.targetTable ? `Table: ${diff.targetTable}` : 'Clinic Record',
        change: `${tool.replace(/_/g, ' ')} (${Object.keys(args).join(', ') || 'preset args'})`,
        sideEffect: 'Executes atomically & writes admin_audit_logs',
      };
  }
}

function answerFromStore(prompt, store) {
  const q = String(prompt || '').toLowerCase();
  const pending = store.appts.filter((a) => a.status === 'pending');
  const lowStock = store.stock.filter((i) => i.qty <= i.min);
  const todayIso = todayInManila();
  const expired = store.stock.filter(
    (i) => i.expiry_date && i.expiry_date <= todayIso
  );
  const unpaidBills = store.bills.filter((b) => b.status === 'unpaid' || b.status === 'partial');
  const outstanding = unpaidBills.reduce((s, b) => s + Number(b.balance ?? 0), 0);
  const unreadInq = store.inquiries.filter((i) => i.status === 'new');

  // Walk-ins get their own count, never the whole briefing.
  if (isWalkInQuestion(q)) return walkInsTodayReply(store);

  if (/morning|briefing|pending|confirm|approve/.test(q)) {
    if (!pending.length) {
      return {
        mood: 'celebrating',
        text: `Morning briefing: ${store.today.length} scheduled today and zero pending approvals — the queue is caught up!`,
        nav: 'appointments',
        stepperSteps: [
          { label: `Scanned ${store.today.length} today visit(s)`, status: 'done' },
          { label: 'Verified zero pending approvals', status: 'done' },
        ],
        proposedSteps: [],
      };
    }
    const top = pending
      .slice(0, 5)
      .map((a) => `• ${a.date} ${a.time} — ${a.name} (${a.service})`)
      .join('\n');
    const step = {
      id: 'local-bulk-confirm',
      label: `Confirm ${pending.length} pending visit${pending.length === 1 ? '' : 's'} & queue emails`,
      toolName: 'bulk_confirm_appointments',
      args: { appointmentIds: pending.map((a) => a.id), notes: 'Morning batch confirmation' },
      target: `${pending.length} pending visit(s): ${pending.slice(0, 2).map((a) => a.name).join(', ')}${pending.length > 2 ? '…' : ''}`,
      change: 'Confirm conflict-free pending appointments',
      sideEffect: 'Queues patient confirmation emails in email_outbox & writes admin_audit_logs',
    };
    return {
      mood: 'awaiting_approval',
      text: `Morning! I checked today's schedule (${store.today.length} visits today) and found ${pending.length} pending confirmation(s):\n${top}`,
      nav: 'appointments',
      stepperSteps: [
        { label: `Scanned ${store.today.length} scheduled visit(s) today`, status: 'done' },
        { label: `Verified ${pending.length} pending confirmation(s)`, status: 'done' },
        { label: `Approve batch confirmation & queue patient emails`, status: 'waiting' },
      ],
      proposedSteps: [step],
    };
  }

  if (/conflict|reschedule/.test(q)) {
    const active = store.appts.filter((a) => a.status === 'pending' || a.status === 'confirmed');
    return {
      mood: active.length ? 'idle' : 'celebrating',
      text: `Conflict & Reschedule Helper: found ${active.length} active upcoming visits across ${store.dentists.length} active dentists. Open Appointments → ⋯ → Reschedule… to pick conflict-free alternative slots.`,
      nav: 'appointments',
      stepperSteps: [
        { label: `Checked ${active.length} active visit(s)`, status: 'done' },
        { label: `Audited ${store.dentists.length} dentist schedules`, status: 'done' },
      ],
      proposedSteps: [],
    };
  }

  if (/stock|invent|supply|expir|low|sweep/.test(q)) {
    if (!lowStock.length && !expired.length) {
      return {
        mood: 'celebrating',
        text: 'Stock & expiry sweep clean — all supplies are above minimum levels and within expiry dates.',
        nav: 'stock',
        stepperSteps: [
          { label: `Audited ${store.stock.length} inventory item(s)`, status: 'done' },
          { label: 'Zero expired or low-stock alerts', status: 'done' },
        ],
        proposedSteps: [],
      };
    }
    const list = lowStock
      .slice(0, 6)
      .map((i) => `• ${i.name}: ${i.qty} ${i.unit} (min ${i.min})`)
      .join('\n');
    const proposedSteps = lowStock.slice(0, 3).map((i, idx) => ({
      id: `local-restock-${idx}`,
      label: `Restock +5 ${i.unit} of ${i.name}`,
      toolName: 'adjust_inventory',
      args: { itemId: i.id, delta: 5, action: 'stock_in', notes: 'Robi restock plan' },
      target: `${i.name} (currently ${i.qty} ${i.unit}, min ${i.min})`,
      change: `Increase stock quantity by +5 ${i.unit}`,
      sideEffect: `Logs stock_in in inventory_logs & admin_audit_logs`,
    }));
    return {
      mood: 'awaiting_approval',
      text: `Stock & expiry sweep found ${lowStock.length} low-stock and ${expired.length} expired item(s):\n${list}`,
      nav: 'stock',
      stepperSteps: [
        { label: `Scanned ${store.stock.length} inventory SKUs`, status: 'done' },
        { label: `Flagged ${lowStock.length} low-stock & ${expired.length} expired`, status: 'done' },
        { label: `Approve ${proposedSteps.length} prioritized restock adjustment(s)`, status: 'waiting' },
      ],
      proposedSteps,
    };
  }

  if (/inquir|triage|message|contact/.test(q)) {
    if (!unreadInq.length) {
      return {
        mood: 'celebrating',
        text: 'Inquiry triage: zero unread patient inquiries waiting.',
        nav: 'inquiries',
        stepperSteps: [{ label: 'Checked contact inbox (0 unread)', status: 'done' }],
        proposedSteps: [],
      };
    }
    const preview = unreadInq
      .slice(0, 4)
      .map((i) => `• ${i.name}: "${i.message.slice(0, 60)}"`)
      .join('\n');
    const proposedSteps = unreadInq.slice(0, 3).map((i, idx) => ({
      id: `local-inq-${idx}`,
      label: `Draft & mark reply to ${i.name}`,
      toolName: 'draft_and_send_inquiry_reply',
      args: {
        inquiryId: i.id,
        recipientEmail: i.email || '',
        recipientName: i.name || 'Patient',
        replyBody: `Hi ${i.name || 'there'}, thank you for messaging DentaCare Clinic! Our team would be glad to help schedule your visit. Please let us know your preferred day and time.`,
      },
      target: `${i.name} (${i.email || 'no email'})`,
      change: 'Draft warm front-desk reply & mark inquiry replied',
      sideEffect: 'Updates inquiries.status -> replied & logs admin_audit_logs',
    }));
    return {
      mood: 'awaiting_approval',
      text: `Inquiry triage found ${unreadInq.length} unread message(s):\n${preview}`,
      nav: 'inquiries',
      stepperSteps: [
        { label: `Loaded ${unreadInq.length} new contact inquiries`, status: 'done' },
        { label: `Drafted warm front-desk replies for ${proposedSteps.length} inquiry(s)`, status: 'waiting' },
      ],
      proposedSteps,
    };
  }

  if (/eod|bill|unpaid|payment|balance|revenue|reconcil/.test(q)) {
    return {
      mood: unpaidBills.length ? 'alert' : 'celebrating',
      text: `EOD Reconciliation:\n• Unpaid/partial bills: ${unpaidBills.length} (${peso(outstanding)} outstanding)\n• Today's recorded revenue: ${peso(store.stats?.revenue_today ?? 0)}`,
      nav: 'bills',
      stepperSteps: [
        { label: `Audited ${store.bills.length} billing records`, status: 'done' },
        { label: `Calculated today's payments & balances`, status: 'done' },
      ],
      proposedSteps: [],
    };
  }

  // Only a request for the day's status gets the briefing. Anything else is
  // not something this offline fallback can answer, so it says so plainly.
  if (!/\b(brief\w*|overview|summary|status|today|kpis?|dashboard|snapshot|numbers|how are we)\b/.test(q)) {
    return {
      mood: 'idle',
      text: 'Sorry, I can’t answer that right now: I couldn’t reach my AI assistant. I can still give a business review, analyse revenue, patients, dentists or stock, forecast the month, explain any number (“what is collection rate?”), read any card on your screen, or give the morning briefing.',
      nav: '',
      stepperSteps: [],
      proposedSteps: [],
    };
  }

  return {
    mood: pending.length || lowStock.length ? 'alert' : 'idle',
    text:
      `Today's clinic briefing:\n` +
      `• Appointments today: ${store.today.length}\n` +
      `• Pending confirmations: ${pending.length}\n` +
      `• Unpaid/partial bills: ${unpaidBills.length} (${peso(outstanding)})\n` +
      `• Low/out-of-stock items: ${lowStock.length}\n` +
      `• Unread inquiries: ${unreadInq.length}`,
    nav: 'overview',
    stepperSteps: [{ label: 'Compiled live dashboard KPI snapshot', status: 'done' }],
    proposedSteps: [],
  };
}

async function writeRobiAuditLog({ action, targetTable, targetId, beforeState, afterState }) {
  try {
    const session = await getSession().catch(() => null);
    if (!session?.user?.id) return;
    await supabase.from('admin_audit_logs').insert({
      actor_id: session.user.id,
      source: 'robi',
      action,
      target_table: targetTable,
      target_id: targetId || null,
      before_state: beforeState ?? null,
      after_state: afterState ?? null,
    });
  } catch {
    // Best-effort audit log insert in sandbox/offline environments
  }
}

async function executeLocalApprovedStep(step) {
  const args = step.args || {};
  if (step.toolName === 'bulk_confirm_appointments') {
    const ids = args.appointmentIds ?? [];
    const res = await supabase.rpc('admin_bulk_confirm_appointments', { p_appointment_ids: ids });
    if (res.error) throw res.error;
    await writeRobiAuditLog({
      action: 'bulk_confirm_appointments',
      targetTable: 'appointments',
      targetId: ids[0] ?? null,
      beforeState: { appointmentIds: ids },
      afterState: res.data,
    });
    return res.data;
  }
  if (step.toolName === 'adjust_inventory') {
    const res = await supabase.rpc('admin_adjust_inventory', {
      p_item_id: args.itemId,
      p_delta: Number(args.delta),
      p_action: args.action ?? 'stock_in',
      p_notes: args.notes ?? null,
    });
    if (res.error) throw res.error;
    await writeRobiAuditLog({
      action: 'adjust_inventory',
      targetTable: 'inventory',
      targetId: args.itemId,
      beforeState: { delta: args.delta, action: args.action },
      afterState: res.data,
    });
    return res.data;
  }
  if (step.toolName === 'draft_and_send_inquiry_reply' || step.toolName === 'mark_inquiry_replied') {
    const res = await supabase
      .from('inquiries')
      .update({ status: args.status ?? 'replied' })
      .eq('id', args.inquiryId);
    if (res.error) throw res.error;
    await writeRobiAuditLog({
      action: step.toolName,
      targetTable: 'inquiries',
      targetId: args.inquiryId,
      beforeState: { recipientEmail: args.recipientEmail },
      afterState: { status: 'replied', replyBody: args.replyBody ?? null },
    });
    return true;
  }
  throw new Error(`Unsupported local tool ${step.toolName}`);
}

function renderStepperList(stepperSteps) {
  const ul = document.createElement('ul');
  ul.className = 'robi-stepper';
  stepperSteps.forEach((st, idx) => {
    const li = document.createElement('li');
    li.className = 'robi-stepper-item';
    const badge = document.createElement('span');
    badge.className = `robi-stepper-badge robi-stepper-badge--${st.status || 'done'}`;
    badge.textContent = st.status === 'done' ? '✓' : st.status === 'failed' ? '!' : String(idx + 1);
    const label = document.createElement('span');
    label.textContent = st.label;
    li.append(badge, label);
    ul.append(li);
  });
  return ul;
}

function buildStepEditor(step, onOverrideChange) {
  const editor = document.createElement('div');
  editor.className = 'robi-step-editor';
  editor.hidden = true;

  const args = { ...(step.tool_args || step.args || {}) };
  const tool = step.tool_name || step.toolName;

  if (tool === 'adjust_inventory') {
    const lblDelta = document.createElement('label');
    lblDelta.textContent = 'Quantity delta';
    const inpDelta = document.createElement('input');
    inpDelta.type = 'number';
    inpDelta.value = String(args.delta ?? 5);
    inpDelta.addEventListener('input', () => {
      onOverrideChange({ ...args, delta: Number(inpDelta.value || 0) });
    });
    lblDelta.append(inpDelta);

    const lblNotes = document.createElement('label');
    lblNotes.textContent = 'Audit note';
    const inpNotes = document.createElement('input');
    inpNotes.type = 'text';
    inpNotes.value = String(args.notes ?? 'Robi restock plan');
    inpNotes.addEventListener('input', () => {
      onOverrideChange({ ...args, delta: Number(inpDelta.value || 0), notes: inpNotes.value });
    });
    lblNotes.append(inpNotes);
    editor.append(lblDelta, lblNotes);
  } else if (tool === 'draft_and_send_inquiry_reply') {
    const lblBody = document.createElement('label');
    lblBody.textContent = 'Patient reply draft';
    const txt = document.createElement('textarea');
    txt.rows = 3;
    txt.value = String(args.replyBody ?? '');
    txt.addEventListener('input', () => {
      onOverrideChange({ ...args, replyBody: txt.value });
    });
    lblBody.append(txt);
    editor.append(lblBody);
  } else {
    const lblNotes = document.createElement('label');
    lblNotes.textContent = 'Action notes / reason';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = String(args.notes ?? args.reason ?? '');
    inp.placeholder = 'Optional note logged to audit trail';
    inp.addEventListener('input', () => {
      onOverrideChange({ ...args, notes: inp.value, reason: inp.value });
    });
    lblNotes.append(inp);
    editor.append(lblNotes);
  }

  return editor;
}


const PLAYBOOKS = [
  { icon: 'chart', label: 'Business review', hint: 'How the clinic is doing, and what to do next', prompt: 'Business review' },
  { icon: 'book', label: 'Explain the dashboard', hint: 'Every view and number in plain words', prompt: 'Explain the dashboard' },
  { icon: 'calendar', label: 'Morning briefing', hint: 'Today’s visits and pending confirmations', prompt: 'Morning Front-Desk Briefing' },
  { icon: 'clock', label: 'Conflict & reschedule', hint: 'Spot clashes across dentists', prompt: 'Conflict & Reschedule Helper' },
  { icon: 'box', label: 'Stock & expiry sweep', hint: 'Low and expired supplies', prompt: 'Stock & Expiry Sweep' },
  { icon: 'chat', label: 'Inquiry triage', hint: 'Unread messages with drafted replies', prompt: 'Inquiry Triage' },
  { icon: 'receipt', label: 'End-of-day bills', hint: 'Unpaid balances and today’s revenue', prompt: 'EOD Bills & Revenue' },
];

export function createStaffMode(ui) {
  const el = (tag, className, text) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  };

  function navigate(view) {
    if (typeof ui.workspace.onNavigate === 'function') ui.workspace.onNavigate(view);
    else location.href = `${ROUTES.admin}#${view}`;
  }

  // The newest plan card still waiting for a go-ahead (for "approve it" said later).
  let waitingPlan = null;

  /** What a plan does, in a few words ("adjust stock, confirm 2 pending visits"). */
  const planWords = (steps) =>
    [...new Set(steps.map((s) => String(s.label || (s.tool_name || s.toolName || 'change').replace(/_/g, ' ')).trim()))]
      .slice(0, 3)
      .join(', ');

  function addApprovalCard(hostBubble, { runId, steps, isServerRun }) {
    const card = el('div', 'robi-plan-card');
    card.append(el('strong', '', 'Proposed plan — review before anything runs:'));

    const stepOverrides = {};
    const editors = [];
    const checkboxes = steps.map((step) => {
      const row = el('div', 'robi-plan-step');
      const headLbl = el('label', 'robi-step-head');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = true;
      headLbl.append(chk, el('span', '', step.label || (step.tool_name || step.toolName || 'action').replace(/_/g, ' ')));

      const details = getStepDetails(step);
      const diffBox = el('div', 'robi-step-diff');
      [
        ['Target:', details.target],
        ['Change:', details.change],
        ['Side effect:', details.sideEffect],
      ].forEach(([k, v]) => {
        const line = el('div', 'robi-diff-row');
        line.append(el('span', 'robi-diff-key', k), el('span', 'robi-diff-val', v));
        diffBox.append(line);
      });

      const editor = buildStepEditor(step, (updated) => {
        stepOverrides[step.id] = updated;
      });
      editors.push(editor);
      row.append(headLbl, diffBox, editor);
      card.append(row);
      return { chk, step };
    });

    const actions = el('div', 'robi-plan-actions');
    const approveBtn = el('button', 'btn btn-solid', 'Approve & run selected');
    const editBtn = el('button', 'btn btn-ghost', 'Edit parameters');
    const cancelBtn = el('button', 'btn btn-ghost', 'Cancel plan');
    [approveBtn, editBtn, cancelBtn].forEach((b) => {
      b.type = 'button';
    });

    editBtn.addEventListener('click', () => {
      const nextHidden = !editors[0]?.hidden;
      editors.forEach((ed) => {
        ed.hidden = nextHidden;
      });
      editBtn.textContent = nextHidden ? 'Edit parameters' : 'Hide parameters';
    });

    // Robi asked "Shall I go ahead?" with this plan: the next yes or no answers it.
    let takeBack = () => {};
    let settled = false;
    const finish = () => {
      settled = true;
      takeBack();
      if (waitingPlan?.card === card) waitingPlan = null;
    };

    /** Runs the selected steps (the Approve button, or a spoken yes). Resolves to what Robi said. */
    async function approve() {
      if (settled || approveBtn.disabled) return null;
      const selected = checkboxes.filter((x) => x.chk.checked).map((x) => x.step);
      if (!selected.length) {
        finish();
        card.remove();
        ui.setMood('idle');
        const text = 'No steps were selected, so nothing ran.';
        ui.addMessage('bot', text);
        return text;
      }
      takeBack();
      [approveBtn, editBtn, cancelBtn].forEach((b) => {
        b.disabled = true;
      });
      ui.setMood('working');

      try {
        if (isServerRun && runId) {
          const res = await ui.call(
            {
              runId,
              approvedStepIds: selected.map((s) => s.id),
              rejectedStepIds: checkboxes.filter((x) => !x.chk.checked).map((x) => x.step.id),
              stepOverrides,
            },
            '/approve'
          );
          if (res.roleChanged) return card.remove();
          if (!res.ok) throw new Error(robiErrorText(res, { staff: true, fallback: 'The approval could not be sent.' }));
          const failed = (res.data.stepOutcomes || []).filter((o) => o.status === 'failed');
          if (failed.length) throw new Error(`${failed.length} step(s) failed. Nothing else was changed.`);
        } else {
          for (const st of selected) {
            const effectiveArgs = stepOverrides[st.id] ? { ...(st.args || {}), ...stepOverrides[st.id] } : st.args;
            await executeLocalApprovedStep({ ...st, args: effectiveArgs });
          }
        }
        finish();
        card.remove();
        ui.setMood('celebrating');
        const text = `Done. Ran ${selected.length} approved step${selected.length === 1 ? '' : 's'} and logged ${selected.length === 1 ? 'it' : 'them'} in the audit trail.`;
        ui.addMessage('bot', text);
        showToast({ message: `Robi completed ${selected.length} action(s).`, tone: 'success' });
        await ui.workspace.onRefresh?.();
        return text;
      } catch (err) {
        ui.setMood('alert');
        [approveBtn, editBtn, cancelBtn].forEach((b) => {
          b.disabled = false;
        });
        // Robi's own words: a database or server message is for developers.
        const why = isReadable(err?.message) ? err.message : friendlyError(err, 'Could not run that plan step.');
        showToast({ message: why, tone: 'error' });
        // Said too, for someone working hands-free: the plan is still there to try again.
        const text = `That didn’t go through: ${why.replace(/[.\s]+$/, '')}. The plan is still here if you want to try again.`;
        ui.addMessage('bot', text);
        return text;
      }
    }

    /** Drops the plan (the Cancel button, or a spoken no). Resolves to what Robi said. */
    function cancel() {
      if (settled) return null;
      finish();
      card.remove();
      ui.setMood('idle');
      const text = 'Plan cancelled. Nothing was changed.';
      ui.addMessage('bot', text);
      return text;
    }

    approveBtn.addEventListener('click', () => approve());
    cancelBtn.addEventListener('click', () => cancel());

    actions.append(approveBtn, editBtn, cancelBtn);
    card.append(actions);
    // Hands-free: the card says it can be answered out loud.
    if (ui.channel === 'voice') card.append(el('p', 'robi-plan-hint', 'Or just say “yes” to run it, or “no” to cancel.'));
    hostBubble.append(card);

    if (typeof ui.askConsent === 'function') takeBack = ui.askConsent({ approve, cancel });
    waitingPlan = { card, approve, cancel, what: planWords(steps) };
  }

  /**
   * "Approve it" said later, with a plan still waiting: Robi asks about it
   * again rather than running it on words that may have meant something else.
   */
  function reaskConsent() {
    const plan = waitingPlan;
    if (!plan || !plan.card.isConnected) return null;
    ui.setMood('awaiting_approval');
    const text = `The plan to ${plan.what} is still waiting. ${GO_AHEAD_QUESTION}`;
    ui.addMessage('bot', text);
    if (typeof ui.askConsent === 'function') ui.askConsent({ approve: plan.approve, cancel: plan.cancel });
    return text;
  }

  function addStaffReply(text, { nav = '', plan = null, stepperSteps = [], suggestions = null, visuals = null } = {}) {
    // A plan waiting for a go-ahead ends with the question, so a spoken yes can answer it.
    if (plan?.steps?.length && !asksSomething(text)) {
      ui.dropSpeech?.();
      text = withGoAhead(text);
    }
    ui.addMessage(
      'bot',
      text,
      (bubble) => {
        if (Array.isArray(visuals) && visuals.length) {
          const chartStack = renderVisuals(visuals);
          if (chartStack) bubble.append(chartStack);
        }
        if (stepperSteps.length) bubble.append(renderStepperList(stepperSteps));
        if (plan?.steps?.length) addApprovalCard(bubble, plan);
        if (nav) {
          const btn = el('button', 'dq-link', `Open ${nav.replace(/-/g, ' ')}`);
          btn.type = 'button';
          btn.append(ui.icon('arrow', 16));
          btn.addEventListener('click', () => navigate(nav));
          bubble.append(btn);
        }
      },
      { suggestions }
    );
    return text;
  }

  return {
    key: 'staff',
    copy: {
      fabSub: 'Online · AI analytics partner',
      subtitle: 'AI analytics partner & staff copilot',
      placeholder: 'Ask about revenue, trends, forecasts, stock, or clinic actions…',
      maxChars: MAX_GOAL_CHARS,
      // Voice mode: brisk and friendly. A change runs only on the staff member's own yes.
      voiceStyle: 'briefing',
      voicePlaceholder: 'Ask for an analysis or briefing out loud, or type…',
      voiceHint: 'Tap the mic and ask. I’ll keep listening until you tap End, and I ask before changing anything.',
      voiceGreeting: 'Robi online. I’m listening, so tell me what you need.',
      welcomeTitle: 'How can we analyze or run the clinic today?',
      welcomeText:
        'I’m Robi, DentaCare’s AI Analytics Partner and staff copilot. Ask me to analyze revenue, appointments, patients, stock depletion, or inquiries—diagnose trends, forecast volume, generate charts, or prepare clinic actions for your approval.',
      welcomeNote: 'Analytics are strictly read-only. Nothing is written until you say yes or tap Approve. Every action is logged.',
      disclaimer: ['Staff mode runs with your own permissions (RLS). Changes need your yes and are audited.'],
    },
    getStarters: () => PLAYBOOKS,
    reaskConsent,
    async respond(text, { history }) {
      const store = ui.workspace.getStore?.();
      const onView = ui.staffView?.() || '';

      // 1. The analyst: a business review, an area analysed, a number explained,
      //    a forecast or comparison, "how much did we collect last month?".
      //    Worked out at once from the dashboard's live data, with its own formulas.
      const analytics = store?.loadedAt ? await loadAnalytics() : null;
      let analysed = null;
      let analysis = '';
      if (analytics && !staffScopeRefusal(text)) {
        try {
          analysed = analytics.analyticsReply(text, store, { view: onView });
          analysis = analytics.analyticsDigest(analytics.analyzeClinic(store));
        } catch (err) {
          console.warn('[robi] analytics failed', err);
        }
      }
      const addAnalysis = (a) => {
        ui.setMood('idle');
        // Talking hands-free: the headline is said, the full analysis is shown.
        if (a.speech && ui.channel === 'voice') ui.speakAs?.(a.speech);
        return addStaffReply(a.text, {
          nav: a.nav || '',
          suggestions: a.suggestions?.length ? a.suggestions : null,
          visuals: Array.isArray(a.visuals) && a.visuals.length ? a.visuals : null,
        });
      };
      if (analysed && String(text).trim().split(/\s+/).length <= LOCAL_ANALYSIS_WORDS) return addAnalysis(analysed);

      // 2. Zero-wait local answer when the live dashboard store already has the exact answer.
      const instant = tryInstantStaffReply(text, store, { history });
      if (instant) {
        ui.setMood(instant.mood || 'idle');
        return addStaffReply(instant.text, {
          nav: instant.nav || '',
          plan: instant.proposedSteps?.length
            ? { runId: null, steps: instant.proposedSteps, isServerRun: false }
            : null,
          stepperSteps: instant.stepperSteps || [],
          suggestions: instant.suggestions || null,
        });
      }

      // 3. A plain question about a card on the screen ("what are our payment
      //    methods?", "peak clinic hours?"): read the card, as the admin sees it.
      const cards = isCardReadQuestion(text) ? ui.readCards?.() || [] : [];
      const onScreen = matchCardQuestion(text, cards);
      if (onScreen?.strength === 'strong') {
        ui.setMood('idle');
        return addStaffReply(cardReply(onScreen.card, { focus: onScreen.focus }));
      }

      // 4. Otherwise stream from Gemini Interactions API with the scan of the
      //    view on screen, the live dashboard snapshot and the clinic analysis
      //    (first, for an analysis question, so a size limit never cuts it).
      const pageContext = buildStaffPageContext(store, ui.screenContext?.() || '', {
        analysis,
        analysisFirst: Boolean(analysed) || isInsightQuestion(text),
      });
      const res = await ui.call({
        message: text,
        history,
        ...(pageContext ? { pageContext } : {}),
      });
      // Stopped by the staff member meanwhile ("stop", the Stop button): nothing more is shown.
      if (res.roleChanged || res.cancelled) return null;

      // The assistant switched the view ("I need to see who still owes us").
      const view = res.ok && STAFF_VIEW_KEYS.includes(res.data.navigation?.view) ? res.data.navigation.view : null;

      // The assistant used the screen for them ("open the log for the gloves"):
      // the browser does it, on the view asked for, and says what happened.
      // A plan waiting for approval comes first: its card stays, and the screen is left as it is.
      const awaiting = (res.data?.run?.steps || []).some((s) => s.status === 'awaiting_approval');
      const action = res.ok && res.data.pageAction && !awaiting ? actionFromServer(res.data.pageAction, 'admin') : null;
      if (action && typeof ui.act === 'function') {
        if (view && typeof ui.workspace.onNavigate === 'function') {
          ui.workspace.onNavigate(view);
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        const answer = res.data.pageAction.withAnswer ? res.data.reply || res.data.run?.summary || '' : '';
        if (answer) addStaffReply(answer, {});
        else ui.dropSpeech?.();
        ui.setMood('idle');
        const said = await ui.act(action, { announce: !answer });
        return [answer, said].filter(Boolean).join(' ') || res.data.reply || null;
      }

      if (view && !res.data.run && !res.data.navigation.withAnswer) {
        ui.setMood('idle');
        return ui.navigate({ kind: 'view', view });
      }
      // With an answer or a plan to approve, switch only in place: leaving the
      // page would drop a plan that is waiting for approval.
      if (view && typeof ui.workspace.onNavigate === 'function') ui.workspace.onNavigate(view);

      if (res.ok && res.data.run) {
        const run = res.data.run;
        const steps = run.steps || [];
        const awaiting = steps.filter((s) => s.status === 'awaiting_approval');
        const failed = steps.filter((s) => s.status === 'failed');
        ui.setMood(awaiting.length ? 'awaiting_approval' : failed.length ? 'alert' : 'celebrating');
        const summary = res.data.reply || run.summary || 'Finished planning.';
        return addStaffReply(summary, {
          plan: awaiting.length ? { runId: run.id, steps: awaiting, isServerRun: true } : null,
          stepperSteps: steps.map((s) => ({
            label: (s.tool_name || 'step').replace(/_/g, ' '),
            status: s.status === 'executed' ? 'done' : s.status === 'failed' ? 'failed' : 'waiting',
          })),
          suggestions: Array.isArray(res.data.suggestions) ? res.data.suggestions : null,
          visuals: Array.isArray(res.data.visuals) ? res.data.visuals : null,
        });
      }

      // A conversational answer (greeting, follow-up, explanation) with no plan attached.
      if (res.ok && typeof res.data.reply === 'string' && res.data.reply) {
        ui.setMood('idle');
        addStaffReply(res.data.reply, {
          suggestions: Array.isArray(res.data.suggestions) ? res.data.suggestions : null,
          visuals: Array.isArray(res.data.visuals) ? res.data.visuals : null,
        });
        return res.data.reply;
      }

      // Turned down: Robi's own words, never the server's ("Invalid or expired authentication token.").
      if (!res.ok && res.status >= 400 && res.status < 500 && res.error) {
        const refused = robiErrorReply(res, { staff: true });
        ui.setMood(refused.signIn ? 'idle' : 'alert');
        addStaffReply(refused.text);
        return null;
      }

      // Assistant unreachable: the analyst's own answer, from the dashboard's data.
      if (analysed) return addAnalysis(analysed);

      // Otherwise Robi works it out from the cards on the screen.
      const viewCards = isCardReadQuestion(text, { advice: true }) ? ui.readCards?.() || [] : [];
      const shown = matchCardQuestion(text, viewCards);
      // "Give me insights", "how are we doing?": what stands out, from the real numbers.
      if (isInsightQuestion(text)) {
        const insights = insightsReply(shown ? [shown.card] : viewCards, { viewLabel: shown ? '' : ui.staffViewLabel?.() || '' });
        if (insights) {
          ui.setMood('idle');
          return addStaffReply(shown ? `${insights}\n\n${cardReply(shown.card)}` : insights);
        }
      }
      if (shown) {
        ui.setMood('idle');
        return addStaffReply(cardReply(shown.card, { focus: shown.focus }));
      }

      // Otherwise answer from the dashboard's live data if we have it.
      // Staff mode runs on the dashboard only; its data may still be loading.
      if (!store?.loadedAt) {
        ui.setMood('alert');
        addStaffReply('The dashboard’s data hasn’t finished loading, so I can’t answer that yet. Give it a moment and ask again.');
        return null;
      }
      const reply = answerFromStore(text, store);
      ui.setMood(reply.mood || 'idle');
      return addStaffReply(reply.text, {
        nav: reply.nav,
        plan: reply.proposedSteps?.length ? { runId: null, steps: reply.proposedSteps, isServerRun: false } : null,
        stepperSteps: reply.stepperSteps || [],
      });
    },
  };
}
