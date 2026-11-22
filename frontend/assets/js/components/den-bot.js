// Den — Patient AI Assistant floating panel (auto-mounted on all non-admin pages).
// Uses strict DOM construction (textContent, createElement, createElementNS only).
// Connects to Supabase Edge Function `den-chat` (with 1000-char cap, 12-turn history,
// SSE/JSON handling, and HMAC confirmation tokens) and falls back to live clinic data.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../core/config.js';
import { getProfile, getSession } from '../core/auth.js';
import { getClinicData } from '../core/clinic-data.js';
import { fmtTime, peso, todayInManila } from '../core/format.js';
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

  // Smiling tooth silhouette
  const tooth = document.createElementNS(SVG_NS, 'path');
  tooth.setAttribute(
    'd',
    'M8.5 5.5c2 0 3.2 1 5.5 1s3.5-1 5.5-1c2.7 0 4.5 2.2 4.5 5 0 2.6-1.1 4.8-1.8 7.5-.5 2.1-1.3 4.8-2.9 4.8-1.3 0-1.9-1.7-2.6-3.7-.4-1.2-1.1-2-2.7-2s-2.3.8-2.7 2c-.7 2-1.3 3.7-2.6 3.7-1.6 0-2.4-2.7-2.9-4.8C4.7 15.3 4 13.1 4 10.5c0-2.8 1.8-5 4.5-5z'
  );
  tooth.setAttribute('fill', '#ffffff');
  tooth.setAttribute('stroke', '#c7e7ec');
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
        "I'm sorry you're uncomfortable. I'm Den, an AI assistant (not a dentist), so I cannot diagnose conditions or prescribe medication. For severe facial swelling, high fever, heavy bleeding, or trouble breathing or swallowing, please seek urgent emergency care immediately. Otherwise, please book an urgent check-up or reach our front desk.",
      richCards: [
        { type: 'cta', label: 'Book urgent check-up', href: ROUTES.book },
        { type: 'cta', label: 'Contact front desk', href: ROUTES.contact },
      ],
    };
  }

  const matchedService = data.services.find(
    (s) => q.includes(s.name.toLowerCase().split(' ')[0]) || q.includes(s.name.toLowerCase())
  );

  if (matchedService) {
    return {
      reply:
        `${matchedService.name} typically takes ~${matchedService.duration_minutes ?? 30} minutes` +
        `${matchedService.price != null ? ` (sample fee: ${peso(matchedService.price)})` : ''}. ` +
        `Your dentist will confirm final treatment steps and pricing before starting.`,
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
        reply: `Here are live open slots in Asia/Manila for ${slotPreview.service.name} with ${slotPreview.dentist.full_name} on ${slotPreview.date}. Click a time below to review booking details:`,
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
      reply: 'You can pick your preferred service, dentist, and Asia/Manila time slot right on the booking page.',
      richCards: [{ type: 'cta', label: 'Choose a date & time', href: ROUTES.book }],
    };
  }

  if (/check-up|checkup|what happens|first visit|prepare/.test(q)) {
    const checkup = data.services.find((s) => /check/i.test(s.name)) || data.services[0];
    return {
      reply:
        'During a dental check-up, your dentist reviews your dental history, gently examines teeth and gums, takes photos/X-rays only if needed, and explains transparent treatment options before any procedure.',
      richCards: checkup
        ? [{ type: 'service', service: checkup }]
        : [{ type: 'cta', label: 'Book a check-up', href: ROUTES.book }],
    };
  }

  if (/hour|open|close|sunday|when/.test(q)) {
    const hours = (data.clinicInfo.clinic_hours || [])
      .map((h) => `${h.days}: ${h.hours}`)
      .join(' · ');
    return {
      reply: `Sample clinic hours (Asia/Manila): ${hours || 'Mon–Sat 9:00 AM – 5:00 PM; Closed Sundays'}.`,
      richCards: [{ type: 'cta', label: 'See open times', href: ROUTES.book }],
    };
  }

  if (/price|cost|fee|compare|how much|peso|rate/.test(q)) {
    const preview = data.services.slice(0, 3);
    return {
      reply: 'Here are our sample treatments and starting fees (final fees are confirmed by your dentist before care):',
      richCards: [
        ...preview.map((svc) => ({ type: 'service', service: svc })),
        { type: 'cta', label: 'Compare all services', href: ROUTES.services },
      ],
    };
  }

  if (/dentist|doctor|ortho|team|who/.test(q)) {
    const team = data.dentists
      .map((d) => `• ${d.full_name} — ${d.specialization || 'General Dentistry'}`)
      .join('\n');
    return {
      reply: `Our clinic team:\n${team}`,
      richCards: [{ type: 'cta', label: 'Meet our dentists', href: ROUTES.about }],
    };
  }

  if (/upcoming|my visit|resched|cancel|portal|bill|receipt|record/.test(q)) {
    return {
      reply: 'You can inspect upcoming visits, reschedule or cancel eligible appointments, and check billing balances anytime in your Patient Portal.',
      richCards: [{ type: 'cta', label: 'Open My Portal', href: ROUTES.portal }],
    };
  }

  return {
    reply: 'I can help you compare treatments and sample fees, check open Asia/Manila slots, meet our dentists, or prepare for your visit. What would you like to check?',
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

function getContextualPrompts({ signedIn, path }) {
  if (signedIn) {
    return [
      'Show my upcoming visits',
      'Book an appointment',
      'Reschedule my visit',
    ];
  }
  if (path.includes('services') || path.includes('index') || path === '/') {
    return [
      'Compare services & fees',
      'Check open slots this week',
      'What happens during a check-up?',
    ];
  }
  return [
    'Compare services & fees',
    'Check open slots this week',
    'Clinic hours & location',
  ];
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
  fab.setAttribute('aria-label', 'Ask Den dental assistant');

  const fabBadge = document.createElement('span');
  fabBadge.className = 'den-fab-badge';
  fabBadge.setAttribute('aria-hidden', 'true');
  fabBadge.append(createDenAvatarSvg(18));

  const fabLabel = document.createElement('span');
  fabLabel.className = 'den-fab-label';
  fabLabel.textContent = 'Ask Den';
  fab.append(fabBadge, fabLabel);

  const panel = document.createElement('section');
  panel.className = 'den-panel';
  panel.id = 'denPanel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Den Clinic Assistant');
  panel.hidden = true;

  const head = document.createElement('header');
  head.className = 'den-head';

  const headBrand = document.createElement('div');
  headBrand.className = 'den-head-brand';

  const headAvatar = document.createElement('span');
  headAvatar.className = 'den-head-avatar';
  headAvatar.append(createDenAvatarSvg(22));

  const headInfo = document.createElement('div');
  const titleRow = document.createElement('div');
  titleRow.className = 'den-head-title-row';
  const onlineDot = document.createElement('span');
  onlineDot.className = 'den-online-dot';
  onlineDot.setAttribute('aria-hidden', 'true');
  const headTitle = document.createElement('p');
  headTitle.className = 'den-head-title';
  headTitle.textContent = 'Den · Clinic Assistant';
  titleRow.append(onlineDot, headTitle);

  const headSub = document.createElement('p');
  headSub.className = 'den-head-sub';
  headSub.textContent = 'Services, open slots & visit prep';
  headInfo.append(titleRow, headSub);
  headBrand.append(headAvatar, headInfo);

  const headActions = document.createElement('div');
  headActions.className = 'den-head-actions';

  const newChatBtn = document.createElement('button');
  newChatBtn.type = 'button';
  newChatBtn.id = 'denNewChatBtn';
  newChatBtn.className = 'den-new-btn';
  newChatBtn.textContent = 'New Chat';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'den-close';
  closeBtn.setAttribute('aria-label', 'Minimize Den assistant');
  closeBtn.textContent = '×';

  headActions.append(newChatBtn, closeBtn);
  head.append(headBrand, headActions);

  const messages = document.createElement('div');
  messages.className = 'den-messages';
  messages.setAttribute('aria-live', 'polite');

  const chips = document.createElement('div');
  chips.className = 'den-chips';

  const form = document.createElement('form');
  form.className = 'den-form';
  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = MAX_MESSAGE_CHARS;
  input.placeholder = 'Ask about services, open slots, fees…';
  input.setAttribute('aria-label', 'Message Den');
  const send = document.createElement('button');
  send.type = 'submit';
  send.className = 'btn btn-solid';
  send.textContent = 'Send';
  form.append(input, send);

  panel.append(head, messages, chips, form);
  document.body.append(fab, panel);

  let activeConversationId = null;
  let chatHistory = [];
  let isBusy = false;

  function renderChips(prompts) {
    chips.textContent = '';
    prompts.forEach((prompt) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'den-chip';
      chip.textContent = prompt;
      chip.addEventListener('click', () => handleUserPrompt(prompt));
      chips.append(chip);
    });
  }

  renderChips(getContextualPrompts({ signedIn: false, path: location.pathname }));
  getSession()
    .then((session) => {
      if (session?.user) {
        renderChips(getContextualPrompts({ signedIn: true, path: location.pathname }));
      }
    })
    .catch(() => {});

  function renderInteractiveConfirmation({ hostBubble, titleText, detailText, authRequiredHref = null, confirmFn }) {
    const box = document.createElement('div');
    box.className = 'den-confirm-box';

    const title = document.createElement('strong');
    title.textContent = titleText;
    const detail = document.createElement('p');
    detail.className = 'den-confirm-detail';
    detail.textContent = detailText;

    const actions = document.createElement('div');
    actions.className = 'den-confirm-actions';

    if (authRequiredHref) {
      const loginLink = document.createElement('a');
      loginLink.className = 'btn btn-solid';
      loginLink.href = authRequiredHref;
      loginLink.textContent = 'Sign Up / Log In to Book';
      actions.append(loginLink);
    } else {
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn btn-solid';
      okBtn.textContent = 'Confirm Booking';
      okBtn.addEventListener('click', async () => {
        okBtn.disabled = true;
        await confirmFn(box);
      });
      actions.append(okBtn);
    }

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-ghost';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => {
      box.remove();
      addMessage('bot', 'Okay — I cancelled that action so nothing was changed.');
    });

    actions.append(cancelBtn);
    box.append(title, detail, actions);
    hostBubble.append(box);
  }

  function renderRichCard(bubble, card) {
    if (!card || typeof card !== 'object') return;

    if (card.type === 'service' && card.service) {
      const svc = card.service;
      const box = document.createElement('div');
      box.className = 'den-rich-card';

      const headRow = document.createElement('div');
      headRow.className = 'den-rich-card-head';
      const title = document.createElement('span');
      title.className = 'den-rich-card-title';
      title.textContent = svc.name;
      const meta = document.createElement('span');
      meta.className = 'den-rich-card-meta';
      meta.textContent = `~${svc.duration_minutes ?? 30} min · ${svc.price != null ? peso(svc.price) : 'Consultation'}`;
      headRow.append(title, meta);

      const desc = document.createElement('p');
      desc.className = 'den-rich-card-desc';
      desc.textContent = svc.description || 'Gentle, step-by-step care with clear fee confirmation.';

      const cta = document.createElement('a');
      cta.className = 'den-card-cta';
      cta.href = route(ROUTES.book, { service: svc.id });
      cta.textContent = 'Book this service →';

      box.append(headRow, desc, cta);
      bubble.append(box);
      return;
    }

    if (card.type === 'slots' && Array.isArray(card.slots)) {
      const box = document.createElement('div');
      box.className = 'den-rich-card';

      const headRow = document.createElement('div');
      headRow.className = 'den-rich-card-head';
      const title = document.createElement('span');
      title.className = 'den-rich-card-title';
      title.textContent = `${card.dentist?.full_name || 'Clinic Dentist'} · ${card.date}`;
      const meta = document.createElement('span');
      meta.className = 'den-rich-card-meta';
      meta.textContent = card.service?.name || 'Dental Visit';
      headRow.append(title, meta);

      const pillsWrap = document.createElement('div');
      pillsWrap.className = 'den-slot-pills';

      card.slots.forEach((slot) => {
        const startsAt = slot.slot_start || slot.starts_at;
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'den-slot-pill';
        pill.textContent = fmtTime(startsAt);
        pill.addEventListener('click', async () => {
          const session = await getSession().catch(() => null);
          const profile = session?.user ? await getProfile().catch(() => null) : null;
          const summaryDetail =
            `Service: ${card.service?.name || 'Appointment'} (${peso(card.service?.price ?? 0)} sample)\n` +
            `Dentist: ${card.dentist?.full_name || 'Assigned Dentist'}\n` +
            `When (Asia/Manila): ${card.date} at ${fmtTime(startsAt)}`;

          if (!session?.user) {
            renderInteractiveConfirmation({
              hostBubble: bubble,
              titleText: 'Sign in required to confirm this slot',
              detailText: summaryDetail,
              authRequiredHref: route(ROUTES.login, { next: route(ROUTES.book, { service: card.service?.id }) }),
            });
            return;
          }

          if (!profile?.username) {
            renderInteractiveConfirmation({
              hostBubble: bubble,
              titleText: 'Complete your profile username first',
              detailText: 'A patient username is required before confirming appointments.',
              authRequiredHref: route(ROUTES.completeProfile, { next: ROUTES.book }),
            });
            return;
          }

          renderInteractiveConfirmation({
            hostBubble: bubble,
            titleText: 'Confirm appointment booking',
            detailText: summaryDetail,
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
                  step2?.reply || 'Your appointment request has been submitted! Check your Patient Portal for updates.',
                  step2?.richCards || [{ type: 'cta', label: 'View in Patient Portal', href: ROUTES.portal }]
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
                addMessage('bot', rpcRes.error.message || 'Could not confirm that slot. Please try another time.');
                return;
              }
              addMessage(
                'bot',
                `Booked! Your ${card.service.name} visit on ${card.date} at ${fmtTime(startsAt)} is now pending clinic confirmation.`,
                [{ type: 'cta', label: 'Open Patient Portal', href: ROUTES.portal }]
              );
            },
          });
        });
        pillsWrap.append(pill);
      });

      box.append(headRow, pillsWrap);
      if (Array.isArray(card.alternatives) && card.alternatives.length > 0) {
        const alt = document.createElement('p');
        alt.className = 'den-alt-dentist';
        alt.textContent = `Alternative dentists open: ${card.alternatives.map((a) => a.full_name || 'Clinic Dentist').join(', ')}`;
        box.append(alt);
      }
      bubble.append(box);
      return;
    }

    if (card?.label && card?.href) {
      const br = document.createElement('br');
      const a = document.createElement('a');
      a.className = 'den-card-cta';
      a.href = card.href;
      a.textContent = `${card.label} →`;
      bubble.append(br, a);
    }
  }

  function addMessage(role, text, cards = [], confirmation = null) {
    const bubble = document.createElement('div');
    bubble.className = `den-bubble den-bubble--${role}`;
    bubble.textContent = text;

    (cards || []).forEach((c) => renderRichCard(bubble, c));

    if (confirmation?.confirmationToken && confirmation?.toolResult?.toolName) {
      const box = document.createElement('div');
      box.className = 'den-confirm-box';
      const title = document.createElement('strong');
      title.textContent = `Confirm: ${confirmation.toolResult.toolName.replace(/_/g, ' ')}`;
      const detail = document.createElement('p');
      detail.className = 'den-confirm-detail';
      detail.textContent = 'Review carefully before confirming — nothing changes until you click below.';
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
      box.append(title, detail, actions);
      bubble.append(box);
    }

    messages.append(bubble);
    messages.scrollTop = messages.scrollHeight;
  }

  function addGreeting() {
    addMessage(
      'bot',
      'Hi! I’m Den, your DentaCare virtual front-desk guide. Ask me about dental treatments, sample fees, live Asia/Manila slots, or preparing for your visit.'
    );
  }

  addGreeting();

  function showTypingIndicator() {
    const typing = document.createElement('div');
    typing.className = 'den-typing';
    typing.setAttribute('aria-label', 'Den is thinking');
    for (let i = 0; i < 3; i++) {
      const dot = document.createElement('span');
      dot.className = 'den-typing-dot';
      typing.append(dot);
    }
    messages.append(typing);
    messages.scrollTop = messages.scrollHeight;
    return typing;
  }

  async function handleUserPrompt(text) {
    const clean = String(text || '').trim().slice(0, MAX_MESSAGE_CHARS);
    if (!clean || isBusy) return;
    isBusy = true;
    send.disabled = true;

    addMessage('user', clean);
    const historySnapshot = chatHistory.slice(-MAX_HISTORY_TURNS);
    chatHistory.push({ role: 'user', content: clean });
    chatHistory = chatHistory.slice(-MAX_HISTORY_TURNS);

    const typing = showTypingIndicator();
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
    } finally {
      typing.remove();
      isBusy = false;
      send.disabled = false;
    }
  }

  newChatBtn.addEventListener('click', () => {
    activeConversationId = null;
    chatHistory = [];
    messages.textContent = '';
    addGreeting();
    input.focus();
  });

  function setOpen(open) {
    panel.hidden = !open;
    fab.setAttribute('aria-expanded', String(open));
    if (open) input.focus();
  }

  fab.addEventListener('click', () => setOpen(panel.hidden));
  closeBtn.addEventListener('click', () => {
    setOpen(false);
    fab.focus();
  });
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
