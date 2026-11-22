// Dr. Quack — Admin White Duck operational assistant.
// Mounts a right-hand slide-over drawer (top bar / 'Q' shortcut) and #view-dr-quack.
// Supports 6 data-mood states, 5 one-click staff playbooks, Human-in-the-Loop
// plan checklist approvals, Edge Function /dr-quack-agent calls, and live RPC fallback.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../core/config.js';
import { getSession } from '../core/auth.js';
import { supabase } from '../core/supabase.js';
import { createDrawer } from './drawer.js';
import { showToast } from './toast.js';
import { peso } from '../core/format.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function createDuckSvg(size = 22, mood = 'idle') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  svg.dataset.mood = mood;

  const body = document.createElementNS(SVG_NS, 'path');
  body.setAttribute('d', 'M7 21c0-4 3-6 7-6h6c3 0 5 2 5 5 0 4-3.5 7-9 7S7 25 7 21z');
  body.setAttribute('fill', '#ffffff');
  body.setAttribute('stroke', '#2F3E3C');
  body.setAttribute('stroke-width', '1.6');

  const head = document.createElementNS(SVG_NS, 'circle');
  head.setAttribute('cx', '13.5');
  head.setAttribute('cy', '11.5');
  head.setAttribute('r', '5.5');
  head.setAttribute('fill', '#ffffff');
  head.setAttribute('stroke', '#2F3E3C');
  head.setAttribute('stroke-width', '1.6');

  const beak = document.createElementNS(SVG_NS, 'path');
  beak.setAttribute('d', 'M6 12.2c0-1.1 1.6-1.7 3.2-1.2l.4 2.4c-1.8.4-3.6-.1-3.6-1.2z');
  beak.setAttribute('fill', '#f59e0b');
  beak.setAttribute('stroke', '#92400e');
  beak.setAttribute('stroke-width', '1');

  const eye = document.createElementNS(SVG_NS, 'circle');
  eye.setAttribute('cx', '12.2');
  eye.setAttribute('cy', '10.6');
  eye.setAttribute('r', '1');
  eye.setAttribute('fill', '#2F3E3C');

  const cross = document.createElementNS(SVG_NS, 'path');
  cross.setAttribute('d', 'M18 19.5h4M20 17.5v4');
  cross.setAttribute('stroke', mood === 'alert' ? '#d97706' : '#0e7c82');
  cross.setAttribute('stroke-width', '1.8');
  cross.setAttribute('stroke-linecap', 'round');

  svg.append(body, head, beak, eye, cross);
  return svg;
}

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

function answerFromStore(prompt, store) {
  const q = String(prompt || '').toLowerCase();
  const pending = store.appts.filter((a) => a.status === 'pending');
  const lowStock = store.stock.filter((i) => i.qty <= i.min);
  const expired = store.stock.filter((i) => i.expiry_date && i.expiry_date <= new Date().toISOString().slice(0, 10));
  const unpaidBills = store.bills.filter((b) => b.status === 'unpaid' || b.status === 'partial');
  const outstanding = unpaidBills.reduce((s, b) => s + Number(b.balance ?? 0), 0);
  const unreadInq = store.inquiries.filter((i) => i.status === 'new');

  if (/morning|briefing|pending|confirm|approve/.test(q)) {
    if (!pending.length) {
      return {
        mood: 'celebrating',
        text: `Morning briefing: ${store.today.length} scheduled today and zero pending approvals — the queue is caught up!`,
        nav: 'appointments',
        proposedSteps: [],
      };
    }
    const top = pending.slice(0, 5).map((a) => `• ${a.date} ${a.time} — ${a.name} (${a.service})`).join('\n');
    const step = {
      id: 'local-bulk-confirm',
      label: `Confirm ${pending.length} pending appointment${pending.length === 1 ? '' : 's'} & queue emails`,
      toolName: 'bulk_confirm_appointments',
      args: { appointmentIds: pending.map((a) => a.id) },
    };
    return {
      mood: 'awaiting_approval',
      text: `Morning briefing (${store.today.length} today). ${pending.length} pending visit${pending.length === 1 ? '' : 's'} awaiting approval:\n${top}`,
      nav: 'appointments',
      proposedSteps: [step],
    };
  }

  if (/conflict|reschedule/.test(q)) {
    const active = store.appts.filter((a) => a.status === 'pending' || a.status === 'confirmed');
    return {
      mood: active.length ? 'idle' : 'celebrating',
      text: `Found ${active.length} active upcoming visits across ${store.dentists.length} active dentists. Open Appointments → ⋯ → Reschedule… to check conflict-free alternative slots.`,
      nav: 'appointments',
      proposedSteps: [],
    };
  }

  if (/stock|invent|supply|expir|low|sweep/.test(q)) {
    if (!lowStock.length && !expired.length) {
      return { mood: 'celebrating', text: 'Stock sweep clean — all supplies are above minimum levels and in date.', nav: 'stock', proposedSteps: [] };
    }
    const list = lowStock.slice(0, 6).map((i) => `• ${i.name}: ${i.qty} ${i.unit} (min ${i.min})`).join('\n');
    const proposedSteps = lowStock.slice(0, 3).map((i, idx) => ({
      id: `local-restock-${idx}`,
      label: `Restock +5 ${i.unit} of ${i.name}`,
      toolName: 'adjust_inventory',
      args: { itemId: i.id, delta: 5, action: 'stock_in', notes: 'Dr. Quack restock plan' },
    }));
    return {
      mood: expired.length || lowStock.length ? 'alert' : 'idle',
      text: `Stock & expiry sweep found ${lowStock.length} low-stock item(s) and ${expired.length} expired item(s):\n${list}`,
      nav: 'stock',
      proposedSteps,
    };
  }

  if (/inquir|triage|message|contact/.test(q)) {
    if (!unreadInq.length) {
      return { mood: 'celebrating', text: 'Inquiry triage: zero unread patient inquiries waiting.', nav: 'inquiries', proposedSteps: [] };
    }
    const preview = unreadInq.slice(0, 4).map((i) => `• ${i.name}: "${i.message.slice(0, 60)}"`).join('\n');
    const proposedSteps = unreadInq.slice(0, 3).map((i, idx) => ({
      id: `local-inq-${idx}`,
      label: `Mark inquiry from ${i.name} as replied`,
      toolName: 'mark_inquiry_replied',
      args: { inquiryId: i.id, status: 'replied' },
    }));
    return {
      mood: 'awaiting_approval',
      text: `Inquiry triage: ${unreadInq.length} new message${unreadInq.length === 1 ? '' : 's'}:\n${preview}`,
      nav: 'inquiries',
      proposedSteps,
    };
  }

  if (/eod|bill|unpaid|payment|balance|revenue|reconcil/.test(q)) {
    return {
      mood: unpaidBills.length ? 'alert' : 'celebrating',
      text: `EOD Reconciliation:\n• Unpaid/partial bills: ${unpaidBills.length} (${peso(outstanding)} outstanding)\n• Today's recorded revenue: ${peso(store.stats?.revenue_today ?? 0)}`,
      nav: 'bills',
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
    proposedSteps: [],
  };
}

async function executeLocalApprovedStep(step) {
  if (step.toolName === 'bulk_confirm_appointments') {
    const ids = step.args?.appointmentIds ?? [];
    const res = await supabase.rpc('admin_bulk_confirm_appointments', { p_appointment_ids: ids });
    if (res.error) throw res.error;
    return res.data;
  }
  if (step.toolName === 'adjust_inventory') {
    const res = await supabase.rpc('admin_adjust_inventory', {
      p_item_id: step.args.itemId,
      p_delta: Number(step.args.delta),
      p_action: step.args.action ?? 'stock_in',
      p_notes: step.args.notes ?? null,
    });
    if (res.error) throw res.error;
    return res.data;
  }
  if (step.toolName === 'mark_inquiry_replied') {
    const res = await supabase
      .from('inquiries')
      .update({ status: step.args.status ?? 'replied' })
      .eq('id', step.args.inquiryId);
    if (res.error) throw res.error;
    return true;
  }
  throw new Error(`Unsupported local tool ${step.toolName}`);
}

const MOOD_LABELS = {
  idle: 'Ready to help',
  thinking: 'Scanning clinic data…',
  working: 'Running approved actions…',
  awaiting_approval: 'Review proposed actions',
  celebrating: 'Completed cleanly!',
  alert: 'Items need attention',
};

function buildChatUi({ getStore, onNavigate, onRefresh, onMoodChange }) {
  const wrap = document.createElement('div');
  wrap.className = 'quack-chat';

  const moodBar = document.createElement('div');
  moodBar.className = 'quack-mood-bar';
  const moodAvatar = document.createElement('span');
  moodAvatar.className = 'quack-avatar';
  moodAvatar.dataset.mood = 'idle';
  moodAvatar.append(createDuckSvg(20, 'idle'));
  const moodText = document.createElement('span');
  moodText.textContent = MOOD_LABELS.idle;
  moodBar.append(moodAvatar, moodText);

  function setMood(mood) {
    moodAvatar.dataset.mood = mood;
    moodAvatar.textContent = '';
    moodAvatar.append(createDuckSvg(20, mood));
    moodText.textContent = MOOD_LABELS[mood] || MOOD_LABELS.idle;
    onMoodChange?.(mood);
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
    title.textContent = 'Proposed actions (review & approve):';
    card.append(title);

    const checkboxes = steps.map((step) => {
      const row = document.createElement('label');
      row.className = 'quack-plan-step';
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = true;
      const copy = document.createElement('span');
      copy.textContent =
        step.label ||
        `${step.tool_name || step.toolName} (${JSON.stringify(step.tool_args || step.args || {})})`;
      row.append(chk, copy);
      card.append(row);
      return { chk, step };
    });

    const actions = document.createElement('div');
    actions.className = 'quack-plan-actions';
    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = 'btn btn-solid';
    approveBtn.textContent = 'Approve & Run Selected';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-ghost';
    cancelBtn.textContent = 'Cancel Plan';

    approveBtn.addEventListener('click', async () => {
      const selected = checkboxes.filter((x) => x.chk.checked).map((x) => x.step);
      if (!selected.length) {
        addBubble('bot', 'No steps were selected — cancelled plan cleanly.');
        card.remove();
        setMood('idle');
        return;
      }

      approveBtn.disabled = true;
      cancelBtn.disabled = true;
      setMood('working');

      try {
        if (isServerRun && runId) {
          const approvedStepIds = selected.map((s) => s.id);
          const rejectedStepIds = checkboxes.filter((x) => !x.chk.checked).map((x) => x.step.id);
          const res = await callQuackEdge('/approve', { runId, approvedStepIds, rejectedStepIds });
          if (!res) throw new Error('Edge function approve request failed.');
        } else {
          for (const st of selected) {
            await executeLocalApprovedStep(st);
          }
        }
        card.remove();
        setMood('celebrating');
        addBubble('bot', `Executed ${selected.length} approved step${selected.length === 1 ? '' : 's'} successfully!`);
        showToast({ message: `Dr. Quack completed ${selected.length} action(s).`, tone: 'success' });
        await onRefresh?.();
      } catch (err) {
        setMood('alert');
        approveBtn.disabled = false;
        cancelBtn.disabled = false;
        showToast({ message: err?.message || 'Could not execute plan step.', tone: 'error' });
      }
    });

    cancelBtn.addEventListener('click', () => {
      card.remove();
      setMood('idle');
      addBubble('bot', 'Plan cancelled — zero changes were written.');
    });

    actions.append(approveBtn, cancelBtn);
    card.append(actions);
    hostBubble.append(card);
  }

  function addBubble(role, text, navTarget = '', planInfo = null) {
    const div = document.createElement('div');
    div.className = `quack-msg quack-msg--${role}`;
    div.textContent = text;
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
    'Quack! I’m Dr. Quack, your clinical operations copilot. Pick a staff playbook or ask a question below.'
  );

  async function ask(question) {
    const clean = String(question || '').trim();
    if (!clean) return;
    addBubble('user', clean);
    setMood('thinking');

    const serverPlan = await callQuackEdge('/plan', { goal: clean });
    if (serverPlan?.run) {
      const awaiting = (serverPlan.run.steps || []).filter((s) => s.status === 'awaiting_approval');
      setMood(awaiting.length ? 'awaiting_approval' : 'celebrating');
      addBubble(
        'bot',
        serverPlan.run.summary || 'Dr. Quack finished planning.',
        '',
        awaiting.length
          ? { runId: serverPlan.run.id, steps: awaiting, isServerRun: true }
          : null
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
        : null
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
    width: '30rem',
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
