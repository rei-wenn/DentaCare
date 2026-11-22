// Den — Patient AI Assistant floating panel (auto-mounted on all non-admin pages).
// Uses strict DOM construction (textContent and createElement only).
// Connects to Supabase Edge Function `den-chat` when deployed, with confirmation
// tokens for mutations, and falls back gracefully to live clinic-data.js answers.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../core/config.js';
import { getSession } from '../core/auth.js';
import { getClinicData } from '../core/clinic-data.js';
import { peso } from '../core/format.js';
import { ROUTES, route } from '../core/routes.js';

let mounted = false;

function ensureStylesheet() {
  if (document.querySelector('link[data-den-css]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'assets/css/components/den-widget.css';
  link.dataset.denCss = 'true';
  document.head.append(link);
}

function getGuestSessionToken() {
  const key = 'dentacare:den-guest-token';
  try {
    let tok = sessionStorage.getItem(key);
    if (!tok) {
      tok = crypto.randomUUID?.() ?? `guest-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(key, tok);
    }
    return tok;
  } catch {
    return 'guest-ephemeral';
  }
}

async function generateDenReply(question) {
  const q = String(question || '').toLowerCase();
  const data = await getClinicData();

  const matchedService = data.services.find(
    (s) => q.includes(s.name.toLowerCase().split(' ')[0]) || q.includes(s.name.toLowerCase())
  );

  if (matchedService) {
    return {
      reply:
        `${matchedService.name} typically takes ~${matchedService.duration_minutes ?? 30} minutes` +
        `${matchedService.price != null ? ` (sample fee: ${peso(matchedService.price)})` : ''}. ` +
        `${matchedService.description || ''} Your dentist will confirm exact treatment steps and pricing before starting.`,
      richCards: [
        { type: 'cta', label: `Book ${matchedService.name}`, href: route(ROUTES.book, { service: matchedService.id }) },
      ],
    };
  }

  if (/hour|open|close|sunday|schedule|time|when/.test(q)) {
    const hours = (data.clinicInfo.clinic_hours || [])
      .map((h) => `${h.days}: ${h.hours}`)
      .join(' · ');
    return {
      reply: `Sample clinic hours (Asia/Manila): ${hours || 'Mon–Sat 9:00 AM – 5:00 PM; Closed Sundays'}. You can view live dentist slots right on the booking page.`,
      richCards: [{ type: 'cta', label: 'See open times', href: ROUTES.book }],
    };
  }

  if (/price|cost|fee|how much|peso|rate/.test(q)) {
    const preview = data.services
      .slice(0, 4)
      .map((s) => `• ${s.name}: ${peso(s.price)} (sample)`)
      .join('\n');
    return {
      reply: `Here are sample starting fees (final costs are confirmed by your dentist at your visit):\n${preview}`,
      richCards: [{ type: 'cta', label: 'Compare all services', href: ROUTES.services }],
    };
  }

  if (/dentist|doctor|ortho|team|who/.test(q)) {
    const team = data.dentists
      .map((d) => `• ${d.full_name} — ${d.specialization || 'Dentist'}`)
      .join('\n');
    return {
      reply: `Our clinic team:\n${team}`,
      richCards: [{ type: 'cta', label: 'Meet our dentists', href: ROUTES.about }],
    };
  }

  if (/resched|cancel|portal|bill|receipt|record/.test(q)) {
    return {
      reply: 'You can reschedule or cancel upcoming visits, review treatment records, and check bills anytime inside your Patient Portal.',
      richCards: [{ type: 'cta', label: 'Open My Portal', href: ROUTES.portal }],
    };
  }

  if (/pain|ache|hurt|emergency|swollen|bleed/.test(q)) {
    return {
      reply: 'I am sorry you are in discomfort. For urgent toothache or swelling, please book the earliest Check-up or Extraction slot—or contact our front desk directly so staff can prioritize a walk-in.',
      richCards: [{ type: 'cta', label: 'Contact clinic', href: ROUTES.contact }],
    };
  }

  return {
    reply: 'I can help you compare treatments and sample fees, check clinic hours, pick a dentist, or prepare for your visit. What would you like to know?',
    richCards: [{ type: 'cta', label: 'Book an appointment', href: ROUTES.book }],
  };
}

async function callDenEdgeFunction(payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const session = await getSession().catch(() => null);
    const token = session?.access_token || SUPABASE_ANON_KEY;
    const res = await fetch(`${SUPABASE_URL}/functions/v1/den-chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
        'x-session-token': getGuestSessionToken(),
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

export function mountDenWidget() {
  if (mounted || typeof document === 'undefined') return;
  if (location.pathname.includes('/admin/')) return;
  mounted = true;

  ensureStylesheet();

  const fab = document.createElement('button');
  fab.type = 'button';
  fab.className = 'den-fab';
  fab.id = 'denFab';
  fab.setAttribute('aria-expanded', 'false');
  fab.setAttribute('aria-controls', 'denPanel');

  const fabBadge = document.createElement('span');
  fabBadge.className = 'den-fab-badge';
  fabBadge.setAttribute('aria-hidden', 'true');
  fabBadge.textContent = 'D';
  const fabLabel = document.createElement('span');
  fabLabel.textContent = 'Ask Den';
  fab.append(fabBadge, fabLabel);

  const panel = document.createElement('section');
  panel.className = 'den-panel';
  panel.id = 'denPanel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Den Dental Care Assistant');
  panel.hidden = true;

  const head = document.createElement('header');
  head.className = 'den-head';
  const headInfo = document.createElement('div');
  const headTitle = document.createElement('p');
  headTitle.className = 'den-head-title';
  headTitle.textContent = 'Den · Patient Guide';
  const headSub = document.createElement('p');
  headSub.className = 'den-head-sub';
  headSub.textContent = 'Services, hours & visit prep';
  headInfo.append(headTitle, headSub);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'den-close';
  closeBtn.setAttribute('aria-label', 'Close Den assistant');
  closeBtn.textContent = '×';
  head.append(headInfo, closeBtn);

  const messages = document.createElement('div');
  messages.className = 'den-messages';
  messages.setAttribute('aria-live', 'polite');

  const chips = document.createElement('div');
  chips.className = 'den-chips';
  ['Sample fees', 'Clinic hours', 'Meet dentists', 'How to reschedule'].forEach((prompt) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'den-chip';
    chip.textContent = prompt;
    chip.addEventListener('click', () => handleUserPrompt(prompt));
    chips.append(chip);
  });

  const form = document.createElement('form');
  form.className = 'den-form';
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Ask about services, fees, hours…';
  input.setAttribute('aria-label', 'Message Den');
  const send = document.createElement('button');
  send.type = 'submit';
  send.className = 'btn btn-solid';
  send.textContent = 'Send';
  form.append(input, send);

  panel.append(head, messages, chips, form);
  document.body.append(fab, panel);

  let activeConversationId = null;

  function addMessage(role, text, cards = [], confirmation = null) {
    const bubble = document.createElement('div');
    bubble.className = `den-bubble den-bubble--${role}`;
    bubble.textContent = text;

    (cards || []).forEach((c) => {
      if (c?.label && c?.href) {
        const br = document.createElement('br');
        const a = document.createElement('a');
        a.className = 'den-card-cta';
        a.href = c.href;
        a.textContent = `${c.label} →`;
        bubble.append(br, a);
      }
    });

    if (confirmation?.confirmationToken && confirmation?.toolResult?.toolName) {
      const box = document.createElement('div');
      box.className = 'den-confirm-box';
      const title = document.createElement('strong');
      title.textContent = `Confirm: ${confirmation.toolResult.toolName.replace(/_/g, ' ')}`;
      const actions = document.createElement('div');
      actions.className = 'den-confirm-actions';

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn btn-solid';
      okBtn.textContent = 'Confirm action';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-ghost';
      cancelBtn.textContent = 'Cancel';

      okBtn.addEventListener('click', async () => {
        okBtn.disabled = true;
        cancelBtn.disabled = true;
        const confirmed = await callDenEdgeFunction({
          conversationId: activeConversationId,
          toolCall: {
            name: confirmation.toolResult.toolName,
            args: confirmation.toolResult.preview ?? {},
            confirmationToken: confirmation.confirmationToken,
          },
        });
        box.remove();
        addMessage(
          'bot',
          confirmed?.reply || 'Done — your confirmed request has been processed.',
          confirmed?.richCards || []
        );
      });

      cancelBtn.addEventListener('click', () => {
        box.remove();
        addMessage('bot', 'Okay, I cancelled that action — nothing was changed.');
      });

      actions.append(okBtn, cancelBtn);
      box.append(title, actions);
      bubble.append(box);
    }

    messages.append(bubble);
    messages.scrollTop = messages.scrollHeight;
  }

  addMessage(
    'bot',
    'Hi! I’m Den, your DentaCare guide. Ask me about treatments, sample fees, clinic hours, or preparing for your visit.'
  );

  async function handleUserPrompt(text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    addMessage('user', clean);

    const serverRes = await callDenEdgeFunction({
      message: clean,
      conversationId: activeConversationId,
    });

    if (serverRes) {
      if (serverRes.conversationId) activeConversationId = serverRes.conversationId;
      addMessage(
        'bot',
        serverRes.reply,
        serverRes.richCards,
        serverRes.requiresConfirmation ? serverRes : null
      );
      return;
    }

    const fallback = await generateDenReply(clean);
    addMessage('bot', fallback.reply, fallback.richCards);
  }

  function setOpen(open) {
    panel.hidden = !open;
    fab.setAttribute('aria-expanded', String(open));
    if (open) input.focus();
  }

  fab.addEventListener('click', () => setOpen(panel.hidden));
  closeBtn.addEventListener('click', () => setOpen(false));
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      setOpen(false);
      fab.focus();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value;
    input.value = '';
    handleUserPrompt(val);
  });

  window.addEventListener('dentacare:open-den', (event) => {
    setOpen(true);
    const prompt = event.detail?.prompt;
    if (prompt) handleUserPrompt(prompt);
  });
}
