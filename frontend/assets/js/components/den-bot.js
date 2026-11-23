// Den — patient front-desk assistant (auto-mounted on all non-admin pages).
// A porcelain card with a spruce counter header, appointment slips and a
// mobile bottom sheet. Uses strict DOM construction (textContent/createElement
// only). Connects to the Supabase Edge Function `den-chat` (1000-char cap,
// 12-turn history, SSE/JSON handling, HMAC confirmation tokens) and falls
// back to live clinic data.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../core/config.js';
import { getProfile, getSession } from '../core/auth.js';
import { getClinicData } from '../core/clinic-data.js';
import { fmtDate, fmtTime, todayInManila } from '../core/format.js';
import { ROUTES, route } from '../core/routes.js';
import { supabase } from '../core/supabase.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_MESSAGE_CHARS = 1000;
const MAX_HISTORY_TURNS = 12;

let mounted = false;

function ensureStylesheet() {
  if (document.querySelector('link[data-den-css]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'assets/css/components/den-widget.css';
  link.dataset.denCss = 'true';
  document.head.append(link);
}

export function createDenAvatarSvg(size = 20) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 28 28');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  // Smiling tooth silhouette
  const tooth = document.createElementNS(SVG_NS, 'path');
  tooth.setAttribute(
    'd',
    'M8.5 5.5c2 0 3.2 1 5.5 1s3.5-1 5.5-1c2.7 0 4.5 2.2 4.5 5 0 2.6-1.1 4.8-1.8 7.5-.5 2.1-1.3 4.8-2.9 4.8-1.3 0-1.9-1.7-2.6-3.7-.4-1.2-1.1-2-2.7-2s-2.3.8-2.7 2c-.7 2-1.3 3.7-2.6 3.7-1.6 0-2.4-2.7-2.9-4.8C4.7 15.3 4 13.1 4 10.5c0-2.8 1.8-5 4.5-5z'
  );
  tooth.setAttribute('fill', '#ffffff');
  tooth.setAttribute('stroke', '#9ED5DC');
  tooth.setAttribute('stroke-width', '1.4');

  const smile = document.createElementNS(SVG_NS, 'path');
  smile.setAttribute('d', 'M10.8 12.6c.9 1.1 2.1 1.6 3.2 1.6s2.3-.5 3.2-1.6');
  smile.setAttribute('fill', 'none');
  smile.setAttribute('stroke', '#0e7c82');
  smile.setAttribute('stroke-width', '1.5');
  smile.setAttribute('stroke-linecap', 'round');

  // Four-point care sparkle
  const sparkle = document.createElementNS(SVG_NS, 'path');
  sparkle.setAttribute('d', 'M22.5 2.5l.7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7z');
  sparkle.setAttribute('fill', '#f0a23b');

  svg.append(tooth, smile, sparkle);
  return svg;
}

const ICON_PATHS = {
  arrow: 'M4 10h11M11 6l4 4-4 4',
  send: 'M10 16V4M5.5 8.5 10 4l4.5 4.5',
  minimize: 'M5 7.5l5 5 5-5',
  compose: 'M12.8 3.7l3.5 3.5M13.6 2.9a1.7 1.7 0 012.4 0l1.1 1.1a1.7 1.7 0 010 2.4L7.6 16H4v-3.6l9.6-9.5z',
  calendar: 'M4.5 6.5h11v9h-11zM4.5 9.5h11M7.5 4v3.5M12.5 4v3.5',
  clock: 'M10 5.5V10l2.8 1.7M10 17a7 7 0 100-14 7 7 0 000 14z',
  chat: 'M4 5.5h12v7.5H9.5L6 16v-3H4z',
  shield: 'M10 3l6 2.2v4.6c0 3.4-2.4 5.7-6 7.2-3.6-1.5-6-3.8-6-7.2V5.2L10 3z',
  tooth:
    'M6.6 4.2c1 0 1.9.6 3.4.6s2.4-.6 3.4-.6c1.7 0 2.8 1.4 2.8 3.2 0 1.6-.7 3-1.1 4.5-.3 1.3-.8 3-1.8 3-.8 0-1.2-1.1-1.6-2.3-.3-.8-.7-1.3-1.7-1.3s-1.4.5-1.7 1.3c-.4 1.2-.8 2.3-1.6 2.3-1 0-1.5-1.7-1.8-3C5.3 10.4 4.6 9 4.6 7.4c0-1.8 1.1-3.2 2.8-3.2z',
};

function createIcon(name, size = 18) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICON_PATHS[name] || ICON_PATHS.arrow);
  svg.append(path);
  return svg;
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

function addDaysManila(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

async function fetchLiveSlotsForPreview(data, preferredService = null) {
  const service = preferredService || data.services[0];
  if (!service || !data.dentists?.length) return null;

  const baseDate = todayInManila();
  for (let offset = 0; offset <= 3; offset++) {
    const checkDate = addDaysManila(baseDate, offset);
    for (const dentist of data.dentists.slice(0, 2)) {
      try {
        const res = await supabase.rpc('get_available_slots', {
          p_dentist_id: dentist.id,
          p_date: checkDate,
          p_service_id: service.id,
        });
        const rawSlots = Array.isArray(res?.data) ? res.data : [];
        const available = rawSlots.filter((s) => s && s.is_available !== false && (s.slot_start || s.starts_at));
        if (available.length > 0) {
          return {
            service,
            dentist,
            date: checkDate,
            slots: available.slice(0, 6),
          };
        }
      } catch {
        // Ignore if unauthenticated / RPC unavailable
      }
    }
  }
  return null;
}

async function generateDenReply(question) {
  const q = String(question || '').toLowerCase();
  const data = await getClinicData();

  if (/pain|toothache|ache|hurt|swell|swollen|fever|bleed|trauma|emergency/.test(q)) {
    return {
      reply:
        "I'm sorry you're uncomfortable. I'm Den, an AI assistant (not a dentist), so I cannot diagnose conditions or prescribe medication. For severe facial swelling, high fever, heavy bleeding, or trouble breathing or swallowing, please seek urgent emergency care immediately. Otherwise, book an urgent check-up or contact our front desk.",
      richCards: [
        { type: 'cta', label: 'Book an urgent check-up', href: ROUTES.book },
        { type: 'cta', label: 'Contact the front desk', href: ROUTES.contact },
      ],
    };
  }

  if (/^(thanks|thank you|ty)\b/.test(q)) {
    return {
      reply:
        "You're welcome. If you'd like, I can check this week's real open times or help you get ready for a visit.",
      richCards: [{ type: 'cta', label: 'Find an open time', href: ROUTES.book }],
    };
  }

  if (/^(hi|hello|hey|good (morning|afternoon|evening))\b/.test(q)) {
    return {
      reply:
        "Hello! I'm Den, the clinic's virtual front desk. I can check real open times, explain a treatment, or help you prepare for a visit. What would you like to do?",
      richCards: [
        { type: 'cta', label: 'Find an open time', href: ROUTES.book },
        { type: 'cta', label: 'Browse treatments', href: ROUTES.services },
      ],
    };
  }

  const matchedService = data.services.find(
    (s) => q.includes(s.name.toLowerCase().split(' ')[0]) || q.includes(s.name.toLowerCase())
  );

  if (matchedService) {
    return {
      reply:
        `A ${matchedService.name} visit usually takes about ${matchedService.duration_minutes ?? 30} minutes. ` +
        `Your dentist will confirm the final steps and cost before starting.`,
      richCards: [
        {
          type: 'service',
          service: matchedService,
        },
      ],
    };
  }

  if (/slot|open|book|available|schedule|appointment|week|tomorrow|today/.test(q)) {
    const slotPreview = await fetchLiveSlotsForPreview(data);
    if (slotPreview) {
      return {
        reply:
          `Here are real open times for ${slotPreview.service.name} with ` +
          `${slotPreview.dentist.full_name} on ${fmtDate(slotPreview.date, 'short')}. ` +
          'Pick one to review the booking before it is confirmed.',
        richCards: [
          {
            type: 'slots',
            service: slotPreview.service,
            dentist: slotPreview.dentist,
            date: slotPreview.date,
            slots: slotPreview.slots,
          },
        ],
      };
    }
    return {
      reply:
        'You can choose your treatment, dentist and time on the booking page, and only request a slot that is really open.',
      richCards: [{ type: 'cta', label: 'Choose a date & time', href: ROUTES.book }],
    };
  }

  if (/check-up|checkup|what happens|first visit|prepare/.test(q)) {
    const checkup = data.services.find((s) => /check/i.test(s.name)) || data.services[0];
    return {
      reply:
        'During a dental check-up, your dentist reviews your dental history, gently examines your teeth and gums, and takes photos or X-rays only if needed. They explain what they found and the options before any treatment begins.',
      richCards: checkup
        ? [{ type: 'service', service: checkup }]
        : [{ type: 'cta', label: 'Book a check-up', href: ROUTES.book }],
    };
  }

  if (/hour|open|close|sunday|when/.test(q)) {
    return {
      reply:
        'The clinic sees patients Monday to Saturday and is closed on Sundays. Exact opening hours are not confirmed on this page, so please check with the front desk before you travel.',
      richCards: [
        { type: 'cta', label: 'See open times', href: ROUTES.book },
        { type: 'cta', label: 'Contact the front desk', href: ROUTES.contact },
      ],
    };
  }

  if (/price|cost|fee|compare|how much|peso|rate|estimate/.test(q)) {
    return {
      reply:
        'Treatment costs depend on what your dentist finds during the exam. You will receive a clear plan and cost before any treatment begins.',
      richCards: [
        { type: 'cta', label: 'Browse treatments', href: ROUTES.services },
        { type: 'cta', label: 'Book an appointment', href: ROUTES.book },
      ],
    };
  }

  if (/dentist|doctor|ortho|team|who/.test(q)) {
    const team = (data.dentists || [])
      .map((d) => `• ${d.full_name} — ${d.specialization || 'General Dentistry'}`)
      .join('\n');
    return {
      reply: team ? `Our clinic team:\n${team}` : 'You can meet the clinic team on the About page.',
      richCards: [{ type: 'cta', label: 'Meet our dentists', href: ROUTES.about }],
    };
  }

  if (/upcoming|my visit|resched|cancel|portal|bill|receipt|record/.test(q)) {
    return {
      reply:
        'You can inspect upcoming visits, reschedule or cancel eligible appointments, and check billing balances anytime in your Patient Portal.',
      richCards: [{ type: 'cta', label: 'Open your patient portal', href: ROUTES.portal }],
    };
  }

  return {
    reply:
      'I can help you find a real open time, explain a treatment, or get you ready for a visit. What would you like to check?',
    richCards: [{ type: 'cta', label: 'Book an appointment', href: ROUTES.book }],
  };
}

function parseSsePayload(sseText) {
  const blocks = String(sseText || '').split(/\r?\n\r?\n/);
  let latest = null;
  for (const block of blocks) {
    const dataLine = block
      .split(/\r?\n/)
      .find((line) => line.startsWith('data:'));
    if (!dataLine) continue;
    try {
      const parsed = JSON.parse(dataLine.slice(5).trim());
      if (parsed && typeof parsed === 'object' && ('reply' in parsed || 'ok' in parsed)) {
        latest = parsed;
      }
    } catch {
      // Ignore partial chunks / empty done payload
    }
  }
  return latest;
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
        Accept: 'text/event-stream, application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
        'x-session-token': getGuestSessionToken(),
      },
      body: JSON.stringify({ ...payload, stream: true }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      if (errJson?.error?.code === 'PROFILE_INCOMPLETE') {
        return {
          ok: true,
          reply: errJson.error.message,
          richCards: [{ type: 'cta', label: 'Complete profile setup', href: ROUTES.completeProfile }],
        };
      }
      return null;
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream')) {
      const sseText = await res.text();
      const parsed = parseSsePayload(sseText);
      return parsed?.ok ? parsed : null;
    }

    const json = await res.json().catch(() => null);
    return json?.ok ? json : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function getStarters({ signedIn, path }) {
  if (signedIn) {
    return [
      {
        icon: 'calendar',
        label: 'My upcoming visits',
        hint: 'Check, reschedule or cancel',
        prompt: 'Show my upcoming visits',
      },
      {
        icon: 'tooth',
        label: 'Book a visit',
        hint: 'Pick a treatment and a time',
        prompt: 'Book an appointment',
      },
      {
        icon: 'shield',
        label: 'Bills and records',
        hint: 'Open your patient portal',
        prompt: 'Check my bills and records',
      },
    ];
  }
  if (path.includes('services')) {
    return [
      {
        icon: 'chat',
        label: 'Not sure what you need?',
        hint: 'Describe it and Den will narrow it down',
        prompt: 'I am not sure which dental treatment fits my needs. Can you help me choose?',
      },
      {
        icon: 'calendar',
        label: 'Find an open time',
        hint: 'See this week’s real slots',
        prompt: 'Check open slots this week',
      },
      {
        icon: 'clock',
        label: 'Clinic hours',
        hint: 'When the clinic is open',
        prompt: 'What are the clinic hours?',
      },
    ];
  }
  return [
    {
      icon: 'calendar',
      label: 'Find an open time',
      hint: 'See this week’s real slots',
      prompt: 'Check open slots this week',
    },
    {
      icon: 'tooth',
      label: 'Browse treatments',
      hint: 'What each visit involves',
      prompt: 'Browse treatments',
    },
    {
      icon: 'chat',
      label: 'What happens at a check-up?',
      hint: 'How to prepare for a first visit',
      prompt: 'What happens during a check-up?',
    },
  ];
}

function formatSlotDate(value) {
  return fmtDate(value, 'short') || value || '';
}

function humanizeToolName(name) {
  const raw = String(name || '').toLowerCase();
  if (raw.includes('book')) return 'Confirm this booking';
  if (raw.includes('cancel')) return 'Confirm this cancellation';
  if (raw.includes('resched')) return 'Confirm this change';
  return 'Confirm this action';
}

export function mountDenWidget() {
  if (mounted || typeof document === 'undefined') return;
  if (location.pathname.includes('/admin/')) return;
  mounted = true;

  ensureStylesheet();

  // ---------- Launcher ----------
  const fab = document.createElement('button');
  fab.type = 'button';
  fab.className = 'den-fab';
  fab.id = 'denFab';
  fab.setAttribute('aria-expanded', 'false');
  fab.setAttribute('aria-controls', 'denPanel');
  fab.setAttribute('aria-haspopup', 'dialog');

  const fabMark = document.createElement('span');
  fabMark.className = 'den-fab-mark';
  fabMark.append(createDenAvatarSvg(28));

  const fabText = document.createElement('span');
  fabText.className = 'den-fab-text';
  const fabLabel = document.createElement('span');
  fabLabel.className = 'den-fab-label';
  fabLabel.textContent = 'Ask Den';
  const fabSub = document.createElement('span');
  fabSub.className = 'den-fab-sub';
  const fabDot = document.createElement('span');
  fabDot.className = 'den-live-dot';
  fabDot.setAttribute('aria-hidden', 'true');
  fabSub.append(fabDot, document.createTextNode('Online · front desk'));
  fabText.append(fabLabel, fabSub);
  fab.append(fabMark, fabText);
  fab.setAttribute('aria-label', 'Ask Den, DentaCare front desk assistant');

  // ---------- Panel ----------
  const panel = document.createElement('section');
  panel.className = 'den-panel';
  panel.id = 'denPanel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-labelledby', 'denTitle');
  panel.tabIndex = -1;
  panel.hidden = true;

  const head = document.createElement('header');
  head.className = 'den-head';

  const headBrand = document.createElement('div');
  headBrand.className = 'den-head-brand';

  const headAvatar = document.createElement('span');
  headAvatar.className = 'den-head-avatar';
  headAvatar.append(createDenAvatarSvg(26));

  const headText = document.createElement('div');
  headText.className = 'den-head-text';

  const titleRow = document.createElement('div');
  titleRow.className = 'den-head-title-row';
  const headTitle = document.createElement('p');
  headTitle.className = 'den-head-title';
  headTitle.id = 'denTitle';
  headTitle.textContent = 'Den';
  const status = document.createElement('span');
  status.className = 'den-status';
  const statusDot = document.createElement('span');
  statusDot.className = 'den-live-dot';
  statusDot.setAttribute('aria-hidden', 'true');
  status.append(statusDot, document.createTextNode('Online'));
  titleRow.append(headTitle, status);

  const headSub = document.createElement('p');
  headSub.className = 'den-head-sub';
  headSub.textContent = 'DentaCare front desk';

  headText.append(titleRow, headSub);
  headBrand.append(headAvatar, headText);

  const headActions = document.createElement('div');
  headActions.className = 'den-head-actions';

  const newChatBtn = document.createElement('button');
  newChatBtn.type = 'button';
  newChatBtn.id = 'denNewChatBtn';
  newChatBtn.className = 'den-new-chat';
  newChatBtn.append(createIcon('compose', 16));
  const newChatLabel = document.createElement('span');
  newChatLabel.textContent = 'New chat';
  newChatBtn.append(newChatLabel);
  newChatBtn.setAttribute('aria-label', 'Start a new chat with Den');

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'den-close';
  closeBtn.setAttribute('aria-label', 'Minimize Den assistant');
  closeBtn.append(createIcon('minimize', 18));

  headActions.append(newChatBtn, closeBtn);
  head.append(headBrand, headActions);

  const messages = document.createElement('div');
  messages.className = 'den-messages';
  messages.setAttribute('role', 'log');
  messages.setAttribute('aria-live', 'polite');
  messages.setAttribute('aria-relevant', 'additions');
  messages.setAttribute('aria-label', 'Conversation with Den');

  const form = document.createElement('form');
  form.className = 'den-form';

  const inputLabel = document.createElement('label');
  inputLabel.className = 'sr-only';
  inputLabel.htmlFor = 'denInput';
  inputLabel.textContent = 'Message Den';

  const composer = document.createElement('div');
  composer.className = 'den-composer';

  const input = document.createElement('input');
  input.type = 'text';
  input.id = 'denInput';
  input.maxLength = MAX_MESSAGE_CHARS;
  input.autocomplete = 'off';
  input.placeholder = 'Ask about a treatment or an open time…';

  const send = document.createElement('button');
  send.type = 'submit';
  send.className = 'den-send';
  send.setAttribute('aria-label', 'Send message');
  send.append(createIcon('send', 18));

  composer.append(input, send);

  const disclaimer = document.createElement('p');
  disclaimer.className = 'den-disclaimer';
  disclaimer.append(document.createTextNode('Den is an AI assistant, not a dentist. For pain or swelling, '));
  const contactLink = document.createElement('a');
  contactLink.href = ROUTES.contact;
  contactLink.textContent = 'contact the clinic';
  disclaimer.append(contactLink, document.createTextNode('.'));

  form.append(inputLabel, composer, disclaimer);

  panel.append(head, messages, form);
  document.body.append(fab, panel);

  // ---------- State ----------
  let activeConversationId = null;
  let chatHistory = [];
  let isBusy = false;
  let welcomeEl = null;
  let confirmationCount = 0;

  function prefersReducedMotion() {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  }

  function scrollToEnd(behavior = 'smooth') {
    const top = messages.scrollHeight;
    if (typeof messages.scrollTo === 'function') {
      messages.scrollTo({ top, behavior: prefersReducedMotion() ? 'auto' : behavior });
    } else {
      messages.scrollTop = top;
    }
  }

  function syncSend() {
    send.disabled = isBusy || !input.value.trim();
    send.setAttribute('aria-label', isBusy ? 'Sending message' : 'Send message');
  }

  // ---------- Welcome ----------
  function createStarterButton(starter) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'den-starter';

    const icon = document.createElement('span');
    icon.className = 'den-starter-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.append(createIcon(starter.icon, 18));

    const text = document.createElement('span');
    text.className = 'den-starter-text';
    const label = document.createElement('span');
    label.className = 'den-starter-label';
    label.textContent = starter.label;
    const hint = document.createElement('span');
    hint.className = 'den-starter-hint';
    hint.textContent = starter.hint;
    text.append(label, hint);

    const go = document.createElement('span');
    go.className = 'den-starter-go';
    go.setAttribute('aria-hidden', 'true');
    go.append(createIcon('arrow', 16));

    btn.append(icon, text, go);
    btn.addEventListener('click', () => handleUserPrompt(starter.prompt));
    return btn;
  }

  function fillStarters(container, signedIn) {
    container.textContent = '';
    getStarters({ signedIn, path: location.pathname }).forEach((starter) => {
      container.append(createStarterButton(starter));
    });
  }

  function renderWelcome() {
    messages.textContent = '';
    welcomeEl = document.createElement('div');
    welcomeEl.className = 'den-welcome';

    const mark = document.createElement('span');
    mark.className = 'den-welcome-mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.append(createDenAvatarSvg(32));

    const copy = document.createElement('div');
    copy.className = 'den-welcome-copy';
    const welcomeTitle = document.createElement('p');
    welcomeTitle.className = 'den-welcome-title';
    welcomeTitle.textContent = 'How can I help?';
    const welcomeText = document.createElement('p');
    welcomeText.className = 'den-welcome-text';
    welcomeText.textContent =
      'I’m Den, the clinic’s virtual front desk. I can check real open times, explain a treatment, or help you get ready for a visit.';
    copy.append(welcomeTitle, welcomeText);

    const starters = document.createElement('div');
    starters.className = 'den-starters';
    fillStarters(starters, false);

    const note = document.createElement('p');
    note.className = 'den-welcome-note';
    note.textContent = 'General guidance only — your dentist confirms any treatment plan.';

    welcomeEl.append(mark, copy, starters, note);
    messages.append(welcomeEl);
  }

  function refreshStartersForSession() {
    getSession()
      .then((session) => {
        if (!session?.user || !welcomeEl) return;
        const starters = welcomeEl.querySelector('.den-starters');
        if (!starters) return;
        fillStarters(starters, true);
      })
      .catch(() => {});
  }

  function settleWelcome() {
    if (!welcomeEl) return;
    welcomeEl.remove();
    welcomeEl = null;
  }

  // ---------- Confirmation ----------
  function renderConfirmation({
    hostBubble,
    titleText,
    detailText = '',
    details = null,
    authRequiredHref = null,
    authLabel = 'Log in to book',
    confirmLabel = 'Confirm booking',
    confirmFn = null,
  }) {
    const box = document.createElement('div');
    box.className = 'den-confirm';

    const title = document.createElement('p');
    title.className = 'den-confirm-title';
    title.textContent = titleText;
    box.append(title);

    if (detailText) {
      const detail = document.createElement('p');
      detail.className = 'den-confirm-sub';
      detail.textContent = detailText;
      box.append(detail);
    }

    if (Array.isArray(details) && details.length > 0) {
      const list = document.createElement('dl');
      list.className = 'den-confirm-list';
      details.forEach(({ label, value }) => {
        const row = document.createElement('div');
        row.className = 'den-confirm-row';
        const dt = document.createElement('dt');
        dt.textContent = label;
        const dd = document.createElement('dd');
        dd.textContent = value;
        row.append(dt, dd);
        list.append(row);
      });
      box.append(list);
    }

    const actions = document.createElement('div');
    actions.className = 'den-confirm-actions';

    if (authRequiredHref) {
      const loginLink = document.createElement('a');
      loginLink.className = 'btn btn-solid';
      loginLink.href = authRequiredHref;
      loginLink.textContent = authLabel;
      actions.append(loginLink);
    } else if (typeof confirmFn === 'function') {
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn btn-solid';
      okBtn.textContent = confirmLabel;
      okBtn.addEventListener('click', async () => {
        okBtn.disabled = true;
        await confirmFn(box);
      });
      actions.append(okBtn);
    }

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-ghost';
    cancelBtn.textContent = 'Not now';
    cancelBtn.addEventListener('click', () => {
      box.remove();
      addMessage('bot', 'Okay — nothing was changed.');
    });

    actions.append(cancelBtn);
    box.append(actions);

    const titleId = `denConfirmTitle-${++confirmationCount}`;
    title.id = titleId;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-labelledby', titleId);

    hostBubble.append(box);

    // A confirmation can land below the current scroll position on a long
    // reply, so bring it into view and put the keyboard on the first action.
    requestAnimationFrame(() => {
      box.scrollIntoView({
        block: 'nearest',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
      box.querySelector('.btn')?.focus({ preventScroll: true });
    });
  }

  // ---------- Rich cards ----------
  function renderRichCard(bubble, card) {
    if (!card || typeof card !== 'object') return;

    if (card.type === 'service' && card.service) {
      const svc = card.service;
      const slip = document.createElement('div');
      slip.className = 'den-slip';

      const headRow = document.createElement('div');
      headRow.className = 'den-slip-head';
      const title = document.createElement('span');
      title.className = 'den-slip-title';
      title.textContent = svc.name;
      const meta = document.createElement('span');
      meta.className = 'den-slip-meta';
      meta.textContent = `~${svc.duration_minutes ?? 30} min`;
      headRow.append(title, meta);

      const body = document.createElement('div');
      body.className = 'den-slip-body';
      const desc = document.createElement('p');
      desc.className = 'den-slip-desc';
      desc.textContent = svc.description || 'Gentle, step-by-step care with a clear plan before treatment.';
      body.append(desc);

      const cta = document.createElement('a');
      cta.className = 'den-slip-cta';
      cta.href = route(ROUTES.book, { service: svc.id });
      cta.append(document.createTextNode('Book this treatment'));
      cta.append(createIcon('arrow', 16));

      slip.append(headRow, body, cta);
      bubble.append(slip);
      return;
    }

    if (card.type === 'slots' && Array.isArray(card.slots)) {
      const slip = document.createElement('div');
      slip.className = 'den-slip';

      const headRow = document.createElement('div');
      headRow.className = 'den-slip-head';
      const title = document.createElement('span');
      title.className = 'den-slip-title';
      title.textContent = card.dentist?.full_name || 'Clinic dentist';
      const meta = document.createElement('span');
      meta.className = 'den-slip-meta';
      meta.textContent = card.service?.name || 'Dental visit';
      headRow.append(title, meta);

      const body = document.createElement('div');
      body.className = 'den-slip-body';

      const fields = document.createElement('div');
      fields.className = 'den-slip-fields';
      const dateField = document.createElement('div');
      dateField.className = 'den-slip-field';
      const dateLabel = document.createElement('span');
      dateLabel.className = 'den-slip-label';
      dateLabel.textContent = 'Date';
      const dateValue = document.createElement('span');
      dateValue.className = 'den-slip-value';
      dateValue.textContent = formatSlotDate(card.date);
      dateField.append(dateLabel, dateValue);

      const zoneField = document.createElement('div');
      zoneField.className = 'den-slip-field';
      const zoneLabel = document.createElement('span');
      zoneLabel.className = 'den-slip-label';
      zoneLabel.textContent = 'Times shown in';
      const zoneValue = document.createElement('span');
      zoneValue.className = 'den-slip-value';
      zoneValue.textContent = 'Philippine time';
      zoneField.append(zoneLabel, zoneValue);
      fields.append(dateField, zoneField);

      const times = document.createElement('div');
      times.className = 'den-times';

      card.slots.forEach((slot) => {
        const startsAt = slot.slot_start || slot.starts_at;
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'den-time';
        pill.textContent = fmtTime(startsAt);
        pill.setAttribute('aria-label', `Book ${fmtTime(startsAt)} on ${formatSlotDate(card.date)}`);
        pill.addEventListener('click', async () => {
          const session = await getSession().catch(() => null);
          const profile = session?.user ? await getProfile().catch(() => null) : null;
          const details = [
            { label: 'Treatment', value: card.service?.name || 'Appointment' },
            { label: 'Dentist', value: card.dentist?.full_name || 'Assigned by the clinic' },
            { label: 'When', value: `${formatSlotDate(card.date)} · ${fmtTime(startsAt)}` },
          ];

          if (!session?.user) {
            renderConfirmation({
              hostBubble: bubble,
              titleText: 'Log in to hold this time',
              detailText: 'Your patient account keeps the booking tied to your records.',
              details,
              authRequiredHref: route(ROUTES.login, { next: route(ROUTES.book, { service: card.service?.id }) }),
              authLabel: 'Log in to book',
            });
            return;
          }

          if (!profile?.username) {
            renderConfirmation({
              hostBubble: bubble,
              titleText: 'Add a username first',
              detailText: 'A patient username is required before an appointment can be confirmed.',
              authRequiredHref: route(ROUTES.completeProfile, { next: ROUTES.book }),
              authLabel: 'Finish profile',
            });
            return;
          }

          renderConfirmation({
            hostBubble: bubble,
            titleText: 'Confirm this booking',
            detailText: 'Nothing changes until you confirm.',
            details,
            confirmFn: async (confirmBox) => {
              const step1 = await callDenEdgeFunction({
                conversationId: activeConversationId,
                toolCall: {
                  name: 'propose_booking',
                  args: {
                    dentistId: card.dentist.id,
                    serviceId: card.service.id,
                    startsAt,
                    notes: 'Booked via Den Assistant',
                  },
                },
              });

              if (step1?.confirmationToken) {
                const step2 = await callDenEdgeFunction({
                  conversationId: activeConversationId,
                  toolCall: {
                    name: 'execute_booking',
                    args: step1.toolResult?.preview ?? {
                      dentistId: card.dentist.id,
                      serviceId: card.service.id,
                      startsAt,
                      notes: 'Booked via Den Assistant',
                    },
                    confirmationToken: step1.confirmationToken,
                  },
                });
                confirmBox.remove();
                addMessage(
                  'bot',
                  step2?.reply ||
                    'Your appointment request has been submitted. Check your Patient Portal for updates.',
                  step2?.richCards || [{ type: 'cta', label: 'Open your patient portal', href: ROUTES.portal }]
                );
                return;
              }

              const rpcRes = await supabase.rpc('book_appointment', {
                p_dentist_id: card.dentist.id,
                p_service_id: card.service.id,
                p_starts_at: startsAt,
                p_notes: 'Booked via Den Assistant',
              });
              confirmBox.remove();
              if (rpcRes?.error) {
                addMessage('bot', rpcRes.error.message || 'Could not confirm that time. Please try another one.');
                return;
              }
              addMessage(
                'bot',
                `Booked — ${card.service.name} on ${formatSlotDate(card.date)} at ${fmtTime(startsAt)}. ` +
                  'Your visit is pending clinic confirmation and will appear in your portal.',
                [{ type: 'cta', label: 'Open your patient portal', href: ROUTES.portal }]
              );
            },
          });
        });
        times.append(pill);
      });

      const note = document.createElement('p');
      note.className = 'den-slip-note';
      note.textContent = 'Pick a time to review the details before anything is confirmed.';

      body.append(fields, times, note);
      slip.append(headRow, body);

      if (Array.isArray(card.alternatives) && card.alternatives.length > 0) {
        const alt = document.createElement('p');
        alt.className = 'den-slip-note';
        alt.textContent = `Also open: ${card.alternatives.map((a) => a.full_name || 'another clinic dentist').join(', ')}`;
        slip.append(alt);
      }

      bubble.append(slip);
      return;
    }

    if (card?.label && card?.href) {
      const a = document.createElement('a');
      a.className = 'den-link';
      a.href = card.href;
      a.append(document.createTextNode(card.label));
      a.append(createIcon('arrow', 16));
      bubble.append(a);
    }
  }

  // ---------- Messages ----------
  function addMessage(role, text, cards = [], confirmation = null) {
    const turn = document.createElement('div');
    turn.className = `den-turn den-turn--${role}`;

    const previous = messages.lastElementChild;
    if (role === 'bot' && previous?.classList?.contains('den-turn--bot')) {
      turn.classList.add('den-turn--grouped');
    }

    if (role === 'bot') {
      const avatar = document.createElement('span');
      avatar.className = 'den-turn-avatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.append(createDenAvatarSvg(16));
      turn.append(avatar);
    }

    const bubble = document.createElement('div');
    bubble.className = `den-bubble den-bubble--${role}`;
    bubble.textContent = text;

    (cards || []).forEach((c) => renderRichCard(bubble, c));

    if (confirmation?.confirmationToken && confirmation?.toolResult?.toolName) {
      const confirmationDetails = Array.isArray(confirmation.toolResult?.preview?.details)
        ? confirmation.toolResult.preview.details
        : null;
      renderConfirmation({
        hostBubble: bubble,
        titleText: humanizeToolName(confirmation.toolResult.toolName),
        detailText: 'Review the details above. Nothing changes until you confirm.',
        details: confirmationDetails,
        confirmLabel: 'Confirm',
        confirmFn: async (confirmBox) => {
          const confirmed = await callDenEdgeFunction({
            conversationId: activeConversationId,
            toolCall: {
              name: confirmation.toolResult.toolName,
              args: confirmation.toolResult.preview ?? {},
              confirmationToken: confirmation.confirmationToken,
            },
          });
          confirmBox.remove();
          addMessage(
            'bot',
            confirmed?.reply || 'Done — your confirmed request has been processed.',
            confirmed?.richCards || []
          );
        },
      });
    }

    turn.append(bubble);
    messages.append(turn);
    scrollToEnd();
  }

  function showTypingIndicator() {
    const typing = document.createElement('div');
    typing.className = 'den-typing';
    typing.setAttribute('role', 'status');
    typing.setAttribute('aria-label', 'Den is typing');
    for (let i = 0; i < 3; i++) {
      const dot = document.createElement('span');
      dot.className = 'den-typing-dot';
      dot.setAttribute('aria-hidden', 'true');
      typing.append(dot);
    }
    messages.append(typing);
    scrollToEnd();
    return typing;
  }

  async function handleUserPrompt(text) {
    const clean = String(text || '').trim().slice(0, MAX_MESSAGE_CHARS);
    if (!clean || isBusy) return;
    isBusy = true;
    settleWelcome();
    input.value = '';
    syncSend();

    addMessage('user', clean);
    const historySnapshot = chatHistory.slice(-MAX_HISTORY_TURNS);
    chatHistory.push({ role: 'user', content: clean });
    chatHistory = chatHistory.slice(-MAX_HISTORY_TURNS);

    const typing = showTypingIndicator();
    messages.setAttribute('aria-busy', 'true');

    try {
      const serverRes = await callDenEdgeFunction({
        message: clean,
        history: historySnapshot,
        conversationId: activeConversationId,
      });

      typing.remove();

      if (serverRes) {
        if (serverRes.conversationId) activeConversationId = serverRes.conversationId;
        chatHistory.push({ role: 'assistant', content: String(serverRes.reply || '') });
        chatHistory = chatHistory.slice(-MAX_HISTORY_TURNS);
        addMessage(
          'bot',
          serverRes.reply,
          serverRes.richCards,
          serverRes.requiresConfirmation ? serverRes : null
        );
        return;
      }

      const fallback = await generateDenReply(clean);
      chatHistory.push({ role: 'assistant', content: String(fallback.reply || '') });
      chatHistory = chatHistory.slice(-MAX_HISTORY_TURNS);
      addMessage('bot', fallback.reply, fallback.richCards);
    } catch {
      typing.remove();
      addMessage(
        'bot',
        'I couldn’t reach the clinic just now. Try again in a moment, or book from the appointment page.',
        [{ type: 'cta', label: 'Book an appointment', href: ROUTES.book }]
      );
    } finally {
      typing.remove();
      isBusy = false;
      messages.removeAttribute('aria-busy');
      syncSend();
    }
  }

  // ---------- Open / close ----------
  function setOpen(open) {
    panel.hidden = !open;
    fab.setAttribute('aria-expanded', String(open));
    if (open) {
      const narrow = window.matchMedia?.('(max-width: 640px)').matches === true;
      if (narrow) {
        panel.focus({ preventScroll: true });
      } else {
        input.focus({ preventScroll: true });
      }
      scrollToEnd('auto');
    } else if (panel.contains(document.activeElement)) {
      fab.focus({ preventScroll: true });
    }
  }

  fab.addEventListener('click', () => setOpen(panel.hidden));

  closeBtn.addEventListener('click', () => setOpen(false));

  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      setOpen(false);
    }
  });

  document.addEventListener('pointerdown', (event) => {
    if (panel.hidden) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (panel.contains(target) || fab.contains(target)) return;
    if (target.closest('[data-den-open], #askDenServicesBtn, #modalAskDenBtn')) return;
    setOpen(false);
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value;
    input.value = '';
    syncSend();
    handleUserPrompt(value);
  });

  input.addEventListener('input', syncSend);

  newChatBtn.addEventListener('click', () => {
    activeConversationId = null;
    chatHistory = [];
    isBusy = false;
    renderWelcome();
    refreshStartersForSession();
    syncSend();
    scrollToEnd('auto');
    if (!window.matchMedia?.('(max-width: 640px)').matches) input.focus();
  });

  window.addEventListener('dentacare:open-den', (event) => {
    setOpen(true);
    const prompt = event.detail?.prompt;
    if (prompt) handleUserPrompt(prompt);
  });

  // Initial content and signed-in starter swap.
  renderWelcome();
  syncSend();
  refreshStartersForSession();

  // If the panel is already open when the session resolves, keep focus usable.
}
