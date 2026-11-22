// Dr. Quack — Admin White Duck operational assistant.
// Mounts a 460px slide-over drawer (top bar) and #view-dr-quack full workspace.
// Uses strict DOM construction (zero innerHTML, alert, or confirm).
// Supports 6 data-mood states, 5 one-click staff playbooks, vertical plan stepper,
// Target -> Change -> Side Effect checklist approvals, inline [Edit Parameters],
// Edge Function /dr-quack-agent calls, admin_audit_logs recording, and live RPC fallback.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../core/config.js';
import { getSession } from '../core/auth.js';
import { supabase } from '../core/supabase.js';
import { createDrawer } from './drawer.js';
import { showToast } from './toast.js';
import { peso, todayInManila } from '../core/format.js';
import { DR_QUACK_MOODS, createDuckSvg } from './dr-quack-avatar.js';

export { DR_QUACK_MOODS, createDuckSvg };

async function callQuackEdge(path, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const session = await getSession().catch(() => null);
    if (!session?.access_token) return null;
    const res = await fetch(`${SUPABASE_URL}/functions/v1/dr-quack-agent${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    return json?.ok ? json : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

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
      text: `Morning! I quack-checked today's schedule (${store.today.length} visits today) and found ${pending.length} pending confirmation(s):\n${top}`,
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
      args: { itemId: i.id, delta: 5, action: 'stock_in', notes: 'Dr. Quack restock plan' },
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

async function writeQuackAuditLog({ action, targetTable, targetId, beforeState, afterState }) {
  try {
    const session = await getSession().catch(() => null);
    if (!session?.user?.id) return;
    await supabase.from('admin_audit_logs').insert({
      actor_id: session.user.id,
      source: 'dr_quack',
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
    await writeQuackAuditLog({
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
    await writeQuackAuditLog({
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
    await writeQuackAuditLog({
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

const MOOD_LABELS = {
  idle: 'Ready to help',
  thinking: 'Scanning clinic data…',
  working: 'Running approved actions…',
  awaiting_approval: 'Review proposed plan',
  celebrating: 'Completed cleanly!',
  alert: 'Items need attention',
};

function renderStepperList(stepperSteps) {
  const ul = document.createElement('ul');
  ul.className = 'quack-stepper';
  stepperSteps.forEach((st, idx) => {
    const li = document.createElement('li');
    li.className = 'quack-stepper-item';
    const badge = document.createElement('span');
    badge.className = `quack-stepper-badge quack-stepper-badge--${st.status || 'done'}`;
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
  editor.className = 'quack-step-editor';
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
    inpNotes.value = String(args.notes ?? 'Dr. Quack restock plan');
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

function buildChatUi({ getStore, onNavigate, onRefresh, onMoodChange }) {
  const wrap = document.createElement('div');
  wrap.className = 'quack-chat';

  const moodBar = document.createElement('div');
  moodBar.className = 'quack-mood-bar';
  const moodAvatar = document.createElement('span');
  moodAvatar.className = 'quack-avatar';
  moodAvatar.dataset.mood = 'idle';
  moodAvatar.append(createDuckSvg(22, 'idle'));
  const moodText = document.createElement('span');
  moodText.textContent = MOOD_LABELS.idle;
  moodBar.append(moodAvatar, moodText);

  function setMood(mood) {
    const safeMood = DR_QUACK_MOODS.includes(mood) ? mood : 'idle';
    moodAvatar.dataset.mood = safeMood;
    moodAvatar.textContent = '';
    moodAvatar.append(createDuckSvg(22, safeMood));
    moodText.textContent = MOOD_LABELS[safeMood] || MOOD_LABELS.idle;
    onMoodChange?.(safeMood);
  }

  const feed = document.createElement('div');
  feed.className = 'quack-feed';
  feed.setAttribute('aria-live', 'polite');

  const quickBar = document.createElement('div');
  quickBar.className = 'quack-quick-bar';

  const form = document.createElement('form');
  form.className = 'quack-form';
  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 600;
  input.placeholder = 'Ask Dr. Quack for a briefing, stock sweep, or triage plan…';
  input.setAttribute('aria-label', 'Ask Dr. Quack');
  const send = document.createElement('button');
  send.type = 'submit';
  send.className = 'btn btn-solid';
  send.textContent = 'Ask';
  form.append(input, send);

  function addApprovalCard(hostBubble, { runId, steps, isServerRun }) {
    const card = document.createElement('div');
    card.className = 'quack-plan-card';

    const title = document.createElement('strong');
    title.textContent = 'Proposed execution plan (Human-in-the-Loop approval):';
    card.append(title);

    const stepOverrides = {};
    const editors = [];

    const checkboxes = steps.map((step) => {
      const row = document.createElement('div');
      row.className = 'quack-plan-step';

      const headLbl = document.createElement('label');
      headLbl.className = 'quack-step-head';
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = true;
      const copy = document.createElement('span');
      copy.textContent =
        step.label ||
        `${(step.tool_name || step.toolName || 'action').replace(/_/g, ' ')}`;
      headLbl.append(chk, copy);

      const details = getStepDetails(step);
      const diffBox = document.createElement('div');
      diffBox.className = 'quack-step-diff';

      [
        ['Target:', details.target],
        ['Change:', details.change],
        ['Side Effect:', details.sideEffect],
      ].forEach(([k, v]) => {
        const line = document.createElement('div');
        line.className = 'quack-diff-row';
        const keySpan = document.createElement('span');
        keySpan.className = 'quack-diff-key';
        keySpan.textContent = k;
        const valSpan = document.createElement('span');
        valSpan.className = 'quack-diff-val';
        valSpan.textContent = v;
        line.append(keySpan, valSpan);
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

    const actions = document.createElement('div');
    actions.className = 'quack-plan-actions';

    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = 'btn btn-solid';
    approveBtn.textContent = 'Approve & Run Selected';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-ghost';
    editBtn.textContent = 'Edit Parameters';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-ghost';
    cancelBtn.textContent = 'Cancel Plan';

    editBtn.addEventListener('click', () => {
      const nextHidden = !editors[0]?.hidden;
      editors.forEach((ed) => {
        ed.hidden = nextHidden;
      });
      editBtn.textContent = nextHidden ? 'Edit Parameters' : 'Hide Parameters';
    });

    approveBtn.addEventListener('click', async () => {
      const selected = checkboxes.filter((x) => x.chk.checked).map((x) => x.step);
      if (!selected.length) {
        addBubble('bot', 'No steps were selected — cancelled plan cleanly.');
        card.remove();
        setMood('idle');
        return;
      }

      approveBtn.disabled = true;
      editBtn.disabled = true;
      cancelBtn.disabled = true;
      setMood('working');

      try {
        if (isServerRun && runId) {
          const approvedStepIds = selected.map((s) => s.id);
          const rejectedStepIds = checkboxes.filter((x) => !x.chk.checked).map((x) => x.step.id);
          const res = await callQuackEdge('/approve', {
            runId,
            approvedStepIds,
            rejectedStepIds,
            stepOverrides,
          });
          if (!res) throw new Error('Edge function approve request failed.');
        } else {
          for (const st of selected) {
            const effectiveArgs = stepOverrides[st.id]
              ? { ...(st.args || {}), ...stepOverrides[st.id] }
              : st.args;
            await executeLocalApprovedStep({ ...st, args: effectiveArgs });
          }
        }
        card.remove();
        setMood('celebrating');
        addBubble(
          'bot',
          `Executed ${selected.length} approved step${selected.length === 1 ? '' : 's'} and synced live dashboard + admin_audit_logs!`
        );
        showToast({ message: `Dr. Quack completed ${selected.length} action(s).`, tone: 'success' });
        await onRefresh?.();
      } catch (err) {
        setMood('alert');
        approveBtn.disabled = false;
        editBtn.disabled = false;
        cancelBtn.disabled = false;
        showToast({ message: err?.message || 'Could not execute plan step.', tone: 'error' });
      }
    });

    cancelBtn.addEventListener('click', () => {
      card.remove();
      setMood('idle');
      addBubble('bot', 'Plan cancelled — zero changes were written.');
    });

    actions.append(approveBtn, editBtn, cancelBtn);
    card.append(actions);
    hostBubble.append(card);
  }

  function addBubble(role, text, navTarget = '', planInfo = null, stepperSteps = []) {
    const div = document.createElement('div');
    div.className = `quack-msg quack-msg--${role}`;
    div.textContent = text;
    if (Array.isArray(stepperSteps) && stepperSteps.length > 0) {
      div.append(renderStepperList(stepperSteps));
    }
    if (planInfo?.steps?.length) {
      addApprovalCard(div, planInfo);
    }
    if (navTarget && typeof onNavigate === 'function') {
      const br = document.createElement('br');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'link-btn';
      btn.style.marginTop = '0.4rem';
      btn.textContent = `Open ${navTarget} view →`;
      btn.addEventListener('click', () => onNavigate(navTarget));
      div.append(br, btn);
    }
    feed.append(div);
    feed.scrollTop = feed.scrollHeight;
  }

  addBubble(
    'bot',
    'Quack! I’m Dr. Quack, your clinical operations copilot. Pick one of the 5 staff playbooks below or ask for any schedule, stock, billing, or inquiry plan.'
  );

  async function ask(question) {
    const clean = String(question || '').trim();
    if (!clean) return;
    addBubble('user', clean);
    setMood('thinking');

    const serverPlan = await callQuackEdge('/plan', { goal: clean });
    if (serverPlan?.run) {
      const steps = serverPlan.run.steps || [];
      const awaiting = steps.filter((s) => s.status === 'awaiting_approval');
      const failed = steps.filter((s) => s.status === 'failed');
      const stepperSteps = steps.map((s) => ({
        label: `${(s.tool_name || 'step').replace(/_/g, ' ')}`,
        status:
          s.status === 'executed'
            ? 'done'
            : s.status === 'failed'
              ? 'failed'
              : 'waiting',
      }));
      setMood(awaiting.length ? 'awaiting_approval' : failed.length ? 'alert' : 'celebrating');
      addBubble(
        'bot',
        serverPlan.run.summary || 'Dr. Quack finished planning.',
        '',
        awaiting.length
          ? { runId: serverPlan.run.id, steps: awaiting, isServerRun: true }
          : null,
        stepperSteps
      );
      return;
    }

    const reply = answerFromStore(clean, getStore());
    setMood(reply.mood || 'idle');
    addBubble(
      'bot',
      reply.text,
      reply.nav,
      reply.proposedSteps?.length
        ? { runId: null, steps: reply.proposedSteps, isServerRun: false }
        : null,
      reply.stepperSteps || []
    );
  }

  [
    ['Morning Briefing', 'Morning Front-Desk Briefing'],
    ['Conflict & Reschedule', 'Conflict & Reschedule Helper'],
    ['Stock & Expiry Sweep', 'Stock & Expiry Sweep'],
    ['Inquiry Triage', 'Inquiry Triage'],
    ['EOD Reconciliation', 'EOD Bills & Revenue'],
  ].forEach(([label, promptText]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quack-quick-btn';
    b.textContent = label;
    b.addEventListener('click', () => ask(promptText));
    quickBar.append(b);
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value;
    input.value = '';
    ask(val);
  });

  wrap.append(moodBar, feed, quickBar, form);
  return wrap;
}

export function initDrQuack({ getStore, onNavigate, onRefresh }) {
  const iconHost = document.getElementById('quackBtnIcon');
  const syncTriggerMood = (mood) => {
    if (!iconHost) return;
    iconHost.dataset.mood = mood;
    iconHost.textContent = '';
    iconHost.append(createDuckSvg(20, mood));
  };
  if (iconHost && !iconHost.hasChildNodes()) {
    syncTriggerMood('idle');
  }

  const drawer = createDrawer({
    id: 'drQuackDrawer',
    title: 'Dr. Quack · Staff Copilot',
    subtitle: 'Plan → Inspect → Approve workflow',
    width: '28.75rem',
  });

  const drawerChat = buildChatUi({
    getStore,
    onNavigate: (view) => {
      drawer.close();
      onNavigate?.(view);
    },
    onRefresh,
    onMoodChange: syncTriggerMood,
  });
  drawer.body.append(drawerChat);

  const fullHost = document.getElementById('drQuackFullHost');
  if (fullHost) {
    fullHost.textContent = '';
    fullHost.append(
      buildChatUi({
        getStore,
        onNavigate,
        onRefresh,
        onMoodChange: syncTriggerMood,
      })
    );
  }

  const triggerBtn = document.getElementById('askDrQuackBtn');
  triggerBtn?.addEventListener('click', () => {
    if (drawer.openState) drawer.close();
    else drawer.open();
  });

  return {
    toggleDrawer() {
      if (drawer.openState) drawer.close();
      else drawer.open();
    },
    closeDrawer: () => drawer.close(),
  };
}
