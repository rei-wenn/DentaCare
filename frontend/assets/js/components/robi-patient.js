// Robi, patient mode: for website visitors and signed-in patients.
// Capabilities: clinic services, hours, dentists, real open times, the
// caller's own appointments and bills, and booking/rescheduling/cancelling
// behind an explicit confirmation step (HMAC token issued by the server).
// Falls back to live public clinic data when the assistant is unreachable.
import { getProfile, getSession } from '../core/auth.js';
import { getClinicData } from '../core/clinic-data.js';
import { fmtDate, fmtTime, todayInManila, dentistName } from '../core/format.js';
import { ROUTES, route } from '../core/routes.js';
import { supabase } from '../core/supabase.js';
import {
  ASKS_WHO_RE,
  buildPatientPageContext,
  dentistRosterReply,
  isOpenCloseCommand,
  patientScopeRefusal,
  splitGreeting,
  tryInstantPatientReply,
  withGreeting,
} from './robi-instant.js';
import { MSG, friendlyError } from '../core/errors.js';
import { actionFromServer } from './robi-actions.js';
import { robiErrorReply, robiErrorText } from './robi-errors.js';
import { dentistNameInQuestion, findDentistsByName, unknownDentistReply } from './robi-names.js';
import { navigationFromServer } from './robi-navigator.js';
import { siteGuideReply } from './robi-site-guide.js';
import { getAvailableSlots } from '../core/api.js';

const MAX_MESSAGE_CHARS = 1000;

function addDaysManila(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

const formatSlotDate = (value) => fmtDate(value, 'short') || value || '';

function humanizeToolName(name) {
  const raw = String(name || '').toLowerCase();
  if (raw.includes('book')) return 'Confirm this booking';
  if (raw.includes('cancel')) return 'Confirm this cancellation';
  if (raw.includes('resched')) return 'Confirm this change';
  return 'Confirm this action';
}

/** Real open times for one treatment, from the given dentists only (never a stand-in). */
async function fetchLiveSlotsForPreview(service, dentists) {
  if (!service || !dentists?.length) return null;
  const baseDate = todayInManila();
  for (let offset = 0; offset <= 6; offset++) {
    const checkDate = addDaysManila(baseDate, offset);
    for (const dentist of dentists) {
      try {
        const res = await getAvailableSlots({ dentistId: dentist.id, date: checkDate, serviceId: service.id });
        const available = (Array.isArray(res?.data) ? res.data : []).filter(
          (s) => s && s.is_available !== false && (s.slot_start || s.starts_at)
        );
        if (available.length > 0) {
          return { service, dentist, date: checkDate, slots: available.slice(0, 6) };
        }
      } catch {
        // Ignore if unauthenticated / RPC unavailable
      }
    }
  }
  return null;
}

// Pain, swelling, bleeding and the like: Robi shows a heads-up.
const URGENT_PATTERN = /pain|toothache|ache|hurt|swell|swollen|fever|bleed|trauma|emergency/;

// What the person is after, so the offline answers match the question.
// "available services" is a question about treatments, not a booking.
const BOOK_PATTERN = /\b(book|booking|schedule|reserve|appointment|slots?|open times?|when is .* free|free on)\b/;
const SERVICES_PATTERN = /\b(services?|treatments?|procedures?|offer|offered)\b/;

// Words too generic to identify one treatment on their own.
const GENERIC_SERVICE_WORDS = new Set(['and', 'dental', 'treatment', 'teeth', 'tooth', 'care']);

/** The treatment the question names, by full name or a distinctive word ("braces", "whitening"). */
export function findServiceInText(q, services = []) {
  return (
    services.find((s) => q.includes(s.name.toLowerCase())) ||
    services.find((s) =>
      s.name
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !GENERIC_SERVICE_WORDS.has(w))
        .some((w) => q.includes(w.replace(/s$/, '')))
    ) ||
    null
  );
}

/** The dentist the question names, by surname ("de guzman") or first name ("bianca"). */
export function findDentistInText(q, dentists = []) {
  return (
    dentists.find((d) => {
      const words = String(d.full_name || '')
        .toLowerCase()
        .replace(/^(dr|dra|doctor)\.?\s+/, '')
        .split(/\s+/)
        .filter(Boolean);
      // Surname = everything after the last middle initial ("M."), else the last word.
      const initial = words.map((w) => /^[a-z]\.$/.test(w)).lastIndexOf(true);
      const surname = initial >= 0 ? words.slice(initial + 1).join(' ') : words[words.length - 1];
      const first = words[0];
      return (surname && q.includes(surname)) || (first && first.length >= 4 && q.includes(first));
    }) || null
  );
}

/** Offline answers from public clinic data, used when the server can't be reached. */
async function generateFallbackReply(question, role = 'guest') {
  // "Hello, good evening! Who is in today?": say the greeting back, then answer.
  const { greeting, rest } = splitGreeting(question);
  if (greeting && rest) return withGreeting(await fallbackAnswer(rest, role), greeting);
  return fallbackAnswer(String(question || ''), role, greeting);
}

/** `greeting` is set when the whole message is a greeting ("Hello good evening"). */
async function fallbackAnswer(question, role, greeting = null) {
  const q = String(question || '').toLowerCase();
  // Staff/admin features and off-topic asks are refused, never met with the generic menu.
  if (!URGENT_PATTERN.test(q)) {
    const refusal = patientScopeRefusal(q, { role });
    if (refusal) return refusal;
  }
  // Using the website (accounts, log-in, booking steps, the portal): exact steps.
  if (!URGENT_PATTERN.test(q)) {
    const guide = siteGuideReply(q, { role });
    if (guide) return { reply: guide.reply, richCards: guide.richCards };
  }
  const data = await getClinicData();

  if (URGENT_PATTERN.test(q)) {
    return {
      mood: 'alert',
      reply:
        "I'm sorry you're uncomfortable. I'm Robi, an AI assistant (not a dentist), so I cannot diagnose conditions or prescribe medication. For severe facial swelling, high fever, heavy bleeding, or trouble breathing or swallowing, please seek urgent emergency care immediately. Otherwise, book an urgent check-up or contact our front desk.",
      richCards: [
        { type: 'cta', label: 'Book an urgent check-up', href: ROUTES.book },
        { type: 'cta', label: 'Contact the front desk', href: ROUTES.contact },
      ],
    };
  }

  if (/^(thanks|thank you|ty)\b/.test(q)) {
    return {
      reply: "You're welcome. If you'd like, I can check this week's real open times or help you get ready for a visit.",
      richCards: [{ type: 'cta', label: 'Find an open time', href: ROUTES.book }],
    };
  }

  if (greeting) {
    return {
      reply: `${greeting}! I'm Robi, the clinic's virtual front desk. I can check real open times, explain a treatment, or help you prepare for a visit. What would you like to do?`,
      richCards: [
        { type: 'cta', label: 'Find an open time', href: ROUTES.book },
        { type: 'cta', label: 'Browse treatments', href: ROUTES.services },
      ],
    };
  }

  // "Who is the available dentist today?": the dentists in that day, with their hours.
  const roster = dentistRosterReply(q, data);
  if (roster) return roster;

  const services = data.services || [];
  const dentists = data.dentists || [];
  const matchedService = findServiceInText(q, services);
  const askedName = dentistNameInQuestion(q);
  // "dr kasal me" is Dr. Casalme: typos and misheard names still find the dentist.
  const namedDentists = askedName ? findDentistsByName(dentists, askedName) : [];
  const matchedDentist = findDentistInText(q, dentists) || (namedDentists.length === 1 ? namedDentists[0] : null);
  const wantsToBook = BOOK_PATTERN.test(q);

  // A dentist by a name nobody here has: say so and list the team.
  if (askedName && !matchedDentist && dentists.length) {
    return {
      reply: namedDentists.length
        ? `Did you mean ${namedDentists.map((d) => dentistName(d.full_name)).join(' or ')}?`
        : unknownDentistReply(dentists.map((d) => dentistName(d.full_name))),
      richCards: [{ type: 'cta', label: 'Meet our dentists', href: ROUTES.about }],
    };
  }

  // "What services are available?" lists treatments; it is not a booking.
  // "Who does my treatment?" asks for a dentist, so it falls through to the team.
  if (SERVICES_PATTERN.test(q) && !wantsToBook && !matchedService && !ASKS_WHO_RE.test(q)) {
    const lines = services.map((s) => `• ${s.name} (~${s.duration_minutes ?? 30} min)`).join('\n');
    return {
      reply: lines
        ? `Here's what we offer:\n${lines}\nYour dentist confirms the final plan and cost after a check. Would you like to book one of these?`
        : 'You can see every treatment we offer on the Services page.',
      richCards: [{ type: 'cta', label: 'Browse treatments', href: ROUTES.services }],
    };
  }

  if (wantsToBook) {
    const bookHref = route(ROUTES.book, {
      service: matchedService?.id,
      dentist: matchedDentist?.id,
    });
    if (!matchedService) {
      // Don't guess a treatment: ask, and keep the dentist they named.
      return {
        reply: `Happy to help you book${matchedDentist ? ` with ${dentistName(matchedDentist.full_name)}` : ''}! Which treatment do you need? For example: ${services
          .slice(0, 4)
          .map((s) => s.name)
          .join(', ')}.`,
        richCards: [{ type: 'cta', label: 'Choose a treatment and time', href: bookHref }],
      };
    }
    const preview = await fetchLiveSlotsForPreview(matchedService, matchedDentist ? [matchedDentist] : dentists);
    if (preview) {
      return {
        reply:
          `Here are real open times for ${preview.service.name} with ${dentistName(preview.dentist.full_name)} on ` +
          `${fmtDate(preview.date, 'short')}. Pick one to review the booking before it is confirmed.`,
        richCards: [{ type: 'slots', ...preview }],
      };
    }
    return {
      reply: `I couldn't find an open time for ${matchedService.name}${matchedDentist ? ` with ${dentistName(matchedDentist.full_name)}` : ''} this week. You can look further ahead on the booking page.`,
      richCards: [{ type: 'cta', label: 'Choose a date & time', href: bookHref }],
    };
  }

  if (matchedDentist) {
    return {
      reply: `Yes! ${dentistName(matchedDentist.full_name)} is one of our dentists (${matchedDentist.specialization || 'General Dentistry'}).${matchedDentist.bio ? ` ${matchedDentist.bio}` : ''} Would you like to book a visit with them?`,
      richCards: [{ type: 'cta', label: 'Meet our dentists', href: ROUTES.about }],
    };
  }

  if (matchedService) {
    return {
      reply:
        `A ${matchedService.name} visit usually takes about ${matchedService.duration_minutes ?? 30} minutes. ` +
        'Your dentist will confirm the final steps and cost before starting.',
      richCards: [{ type: 'service', service: matchedService }],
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

  if (!isOpenCloseCommand(q) && /hour|open|close|sunday|when/.test(q)) {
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
      reply: 'Treatment costs depend on what your dentist finds during the exam. You will receive a clear plan and cost before any treatment begins.',
      richCards: [
        { type: 'cta', label: 'Browse treatments', href: ROUTES.services },
        { type: 'cta', label: 'Book an appointment', href: ROUTES.book },
      ],
    };
  }

  if (/dentist|doctor|ortho|team|who/.test(q)) {
    const team = (data.dentists || [])
      .map((d) => `• ${dentistName(d.full_name)} — ${d.specialization || 'General Dentistry'}`)
      .join('\n');
    return {
      reply: team ? `Our clinic team:\n${team}` : 'You can meet the clinic team on the About page.',
      richCards: [{ type: 'cta', label: 'Meet our dentists', href: ROUTES.about }],
    };
  }

  if (/upcoming|my visit|resched|cancel|portal|bill|receipt|record/.test(q)) {
    return {
      reply: 'You can inspect upcoming visits, reschedule or cancel eligible appointments, and check billing balances anytime in your Patient Portal.',
      richCards: [{ type: 'cta', label: 'Open your patient portal', href: ROUTES.portal }],
    };
  }

  // Nothing on the website answers it: say so plainly instead of a generic menu.
  return {
    reply:
      "I couldn't find an answer to that on the DentaCare website. The front desk can help: reach them through the Contact page.",
    richCards: [{ type: 'cta', label: 'Contact the front desk', href: ROUTES.contact }],
  };
}

function getStarters({ role, path }) {
  // A signed-in admin on the website: the visitor's front desk, plus the way back to the dashboard.
  if (role === 'admin') {
    return [
      { icon: 'calendar', label: 'Find an open time', hint: 'See this week’s real slots', prompt: 'Check open slots this week' },
      { icon: 'tooth', label: 'Browse treatments', hint: 'What each visit involves', prompt: 'Browse treatments' },
      { icon: 'shield', label: 'Open the dashboard', hint: 'Your staff copilot and clinic numbers', prompt: 'Open the dashboard' },
    ];
  }
  if (role === 'patient') {
    return [
      { icon: 'calendar', label: 'My upcoming visits', hint: 'Check, reschedule or cancel', prompt: 'Show my upcoming visits' },
      { icon: 'tooth', label: 'Book a visit', hint: 'Pick a treatment and a time', prompt: 'Book an appointment' },
      { icon: 'shield', label: 'Bills and records', hint: 'Open your patient portal', prompt: 'Check my bills and records' },
    ];
  }
  if (path.includes('services')) {
    return [
      {
        icon: 'chat',
        label: 'Not sure what you need?',
        hint: 'Describe it and Robi will narrow it down',
        prompt: 'I am not sure which dental treatment fits my needs. Can you help me choose?',
      },
      { icon: 'calendar', label: 'Find an open time', hint: 'See this week’s real slots', prompt: 'Check open slots this week' },
      { icon: 'clock', label: 'Clinic hours', hint: 'When the clinic is open', prompt: 'What are the clinic hours?' },
    ];
  }
  return [
    { icon: 'calendar', label: 'Find an open time', hint: 'See this week’s real slots', prompt: 'Check open slots this week' },
    { icon: 'tooth', label: 'Browse treatments', hint: 'What each visit involves', prompt: 'Browse treatments' },
    { icon: 'chat', label: 'What happens at a check-up?', hint: 'How to prepare for a first visit', prompt: 'What happens during a check-up?' },
  ];
}

export function createPatientMode(ui) {
  let confirmationCount = 0;
  const el = (tag, className, text) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  };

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
    const box = el('div', 'dq-confirm');
    const title = el('p', 'dq-confirm-title', titleText);
    title.id = `robiConfirmTitle-${++confirmationCount}`;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-labelledby', title.id);
    box.append(title);
    if (detailText) box.append(el('p', 'dq-confirm-sub', detailText));

    if (Array.isArray(details) && details.length > 0) {
      const list = el('dl', 'dq-confirm-list');
      details.forEach(({ label, value }) => {
        const row = el('div', 'dq-confirm-row');
        row.append(el('dt', '', label), el('dd', '', value));
        list.append(row);
      });
      box.append(list);
    }

    const actions = el('div', 'dq-confirm-actions');
    if (authRequiredHref) {
      const loginLink = el('a', 'btn btn-solid', authLabel);
      loginLink.href = authRequiredHref;
      actions.append(loginLink);
    } else if (typeof confirmFn === 'function') {
      const okBtn = el('button', 'btn btn-solid', confirmLabel);
      okBtn.type = 'button';
      okBtn.addEventListener('click', async () => {
        okBtn.disabled = true;
        await confirmFn(box);
      });
      actions.append(okBtn);
      // Robi holds up the clipboard until the person decides.
      ui.setMood('awaiting_approval');
    }
    const cancelBtn = el('button', 'btn btn-ghost', 'Not now');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => {
      box.remove();
      ui.setMood('idle');
      ui.addMessage('bot', 'Okay — nothing was changed.');
    });
    actions.append(cancelBtn);
    box.append(actions);
    hostBubble.append(box);

    requestAnimationFrame(() => {
      box.scrollIntoView({ block: 'nearest', behavior: ui.prefersReducedMotion() ? 'auto' : 'smooth' });
      box.querySelector('.btn')?.focus({ preventScroll: true });
    });
  }

  function addBotReply(text, cards = [], confirmation = null, suggestions = null) {
    ui.addMessage(
      'bot',
      text,
      (bubble) => {
        (cards || []).forEach((c) => renderRichCard(bubble, c));
        if (confirmation?.confirmationToken && confirmation?.toolResult?.toolName) {
          renderServerConfirmation(bubble, confirmation);
        }
      },
      { suggestions }
    );
  }

  function renderServerConfirmation(bubble, confirmation) {
    const preview = confirmation.toolResult.preview ?? {};
    const details = Array.isArray(confirmation.toolResult.details) && confirmation.toolResult.details.length
      ? confirmation.toolResult.details
      : Array.isArray(preview.details)
        ? preview.details
        : null;
    renderConfirmation({
      hostBubble: bubble,
      titleText: humanizeToolName(confirmation.toolResult.toolName),
      detailText: 'Nothing changes until you confirm.',
      details,
      confirmLabel: 'Confirm',
      confirmFn: async (box) => {
        ui.setMood('working');
        const res = await ui.call({
          toolCall: {
            name: confirmation.toolResult.toolName,
            args: preview,
            confirmationToken: confirmation.confirmationToken,
          },
        });
        box.remove();
        if (res.roleChanged) return;
        ui.setMood(res.ok ? 'celebrating' : 'alert');
        const refused = res.ok ? null : robiErrorReply(res, { fallback: 'That change could not be completed. Please try again.' });
        addBotReply(res.ok ? res.data.reply : refused.text, res.ok ? res.data.richCards : refused.cards);
      },
    });
  }

  // ---------- Rich cards ----------
  function renderServiceCard(bubble, svc) {
    const slip = el('div', 'dq-slip');
    const headRow = el('div', 'dq-slip-head');
    const priceLabel = svc.price != null ? `${Number(svc.price).toLocaleString('en-PH')} pesos · ` : '';
    headRow.append(
      el('span', 'dq-slip-title', svc.name),
      el('span', 'dq-slip-meta', `${priceLabel}~${svc.duration_minutes ?? 30} min`)
    );
    const body = el('div', 'dq-slip-body');
    body.append(el('p', 'dq-slip-desc', svc.description || 'Gentle, step-by-step care with a clear plan before treatment.'));
    const cta = el('a', 'dq-slip-cta');
    cta.href = route(ROUTES.book, { service: svc.id });
    cta.append(document.createTextNode('Book this treatment'), ui.icon('arrow', 16));
    slip.append(headRow, body, cta);
    bubble.append(slip);
  }

  async function bookSlot(card, startsAt, bubble) {
    const session = await getSession().catch(() => null);
    const profile = session?.user ? await getProfile().catch(() => null) : null;
    const details = [
      { label: 'Treatment', value: card.service?.name || 'Appointment' },
      { label: 'Dentist', value: dentistName(card.dentist?.full_name) || 'Assigned by the clinic' },
      { label: 'When', value: `${formatSlotDate(card.date)} · ${fmtTime(startsAt)}` },
    ];

    if (!session?.user) {
      renderConfirmation({
        hostBubble: bubble,
        titleText: 'Log in to hold this time',
        detailText: 'Your patient account keeps the booking tied to your records.',
        details,
        authRequiredHref: route(ROUTES.login, { next: route(ROUTES.book, { service: card.service?.id }) }),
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

    const args = {
      dentistId: card.dentist.id,
      serviceId: card.service.id,
      startsAt,
      notes: 'Booked via Robi',
    };
    renderConfirmation({
      hostBubble: bubble,
      titleText: 'Confirm this booking',
      detailText: 'Nothing changes until you confirm.',
      details,
      confirmFn: async (box) => {
        ui.setMood('working');
        // Step 1 asks the server for a confirmation token bound to these exact args.
        const proposed = await ui.call({ toolCall: { name: 'propose_booking', args } });
        if (proposed.roleChanged) return box.remove();
        if (proposed.ok && proposed.data.confirmationToken) {
          const executed = await ui.call({
            toolCall: {
              name: 'execute_booking',
              args: proposed.data.toolResult?.preview ?? args,
              confirmationToken: proposed.data.confirmationToken,
            },
          });
          box.remove();
          if (executed.roleChanged) return;
          ui.setMood(executed.ok ? 'celebrating' : 'alert');
          const refused = executed.ok ? null : robiErrorReply(executed, { fallback: 'Could not confirm that time. Please try another one.' });
          addBotReply(
            executed.ok ? executed.data.reply : refused.text,
            executed.ok
              ? executed.data.richCards
              : refused.signIn
                ? refused.cards
                : [{ type: 'cta', label: 'Open your patient portal', href: ROUTES.portal }]
          );
          return;
        }
        if (proposed.status !== 0) {
          box.remove();
          ui.setMood('alert');
          const refused = robiErrorReply(proposed, { fallback: 'Could not confirm that time. Please try another one.' });
          addBotReply(refused.text, refused.cards);
          return;
        }

        // Assistant unreachable: book directly; the RPC enforces the same rules.
        const rpcRes = await supabase.rpc('book_appointment', {
          p_dentist_id: args.dentistId,
          p_service_id: args.serviceId,
          p_starts_at: startsAt,
          p_notes: args.notes,
        });
        box.remove();
        if (rpcRes?.error) {
          ui.setMood('alert');
          addBotReply(friendlyError(rpcRes.error, 'Could not confirm that time. Please try another one.'));
          return;
        }
        ui.setMood('celebrating');
        addBotReply(
          `Booked — ${card.service.name} on ${formatSlotDate(card.date)} at ${fmtTime(startsAt)}. ` +
            'Your visit is pending clinic confirmation and will appear in your portal.',
          [{ type: 'cta', label: 'Open your patient portal', href: ROUTES.portal }]
        );
      },
    });
  }

  function renderSlotsCard(bubble, card) {
    const slip = el('div', 'dq-slip');
    const headRow = el('div', 'dq-slip-head');
    headRow.append(
      el('span', 'dq-slip-title', dentistName(card.dentist?.full_name) || 'Clinic dentist'),
      el('span', 'dq-slip-meta', card.service?.name || 'Dental visit')
    );
    const body = el('div', 'dq-slip-body');
    const fields = el('div', 'dq-slip-fields');
    [
      ['Date', formatSlotDate(card.date)],
      ['Times shown in', 'Philippine time'],
    ].forEach(([label, value]) => {
      const field = el('div', 'dq-slip-field');
      field.append(el('span', 'dq-slip-label', label), el('span', 'dq-slip-value', value));
      fields.append(field);
    });

    const times = el('div', 'dq-times');
    card.slots.forEach((slot) => {
      const startsAt = slot.slot_start || slot.starts_at;
      const pill = el('button', 'dq-time', fmtTime(startsAt));
      pill.type = 'button';
      pill.setAttribute('aria-label', `Book ${fmtTime(startsAt)} on ${formatSlotDate(card.date)}`);
      pill.addEventListener('click', () => bookSlot(card, startsAt, bubble));
      times.append(pill);
    });

    body.append(fields, times, el('p', 'dq-slip-note', 'Pick a time to review the details before anything is confirmed.'));
    slip.append(headRow, body);
    if (Array.isArray(card.alternatives) && card.alternatives.length > 0) {
      slip.append(
        el('p', 'dq-slip-note', `Also open: ${card.alternatives.map((a) => dentistName(a.full_name) || 'another clinic dentist').join(', ')}`)
      );
    }
    bubble.append(slip);
  }

  function renderRichCard(bubble, card) {
    if (!card || typeof card !== 'object') return;
    if (card.type === 'service' && card.service) return renderServiceCard(bubble, card.service);
    if (card.type === 'slots' && Array.isArray(card.slots)) return renderSlotsCard(bubble, card);
    if (card.label && card.href) {
      const a = el('a', 'dq-link');
      a.href = card.href;
      a.append(document.createTextNode(card.label), ui.icon('arrow', 16));
      bubble.append(a);
    }
  }

  // ---------- Mode contract ----------
  return {
    key: 'patient',
    copy: {
      fabSub: 'Online · front desk',
      subtitle: 'DentaCare front desk',
      placeholder: 'Ask about a treatment or an open time…',
      maxChars: MAX_MESSAGE_CHARS,
      // Voice mode: a bright, bouncy voice; bookings still need a tap on Confirm.
      voiceStyle: 'cheerful',
      voicePlaceholder: 'Just talk to me, or type…',
      voiceHint: 'Tap the mic and talk to me. Say “stop” any time to cut in; I’ll keep listening until you tap End.',
      voiceGreeting: 'Hello, I’m Robi, the clinic’s virtual front desk. I’m listening, so just tell me what you need.',
      welcomeTitle: 'How can I help?',
      welcomeText:
        'I’m Robi, the clinic’s virtual front desk. I can check real open times, explain a treatment, or show you around: try “show me the dentists” or “open the braces details”.',
      welcomeNote: 'General guidance only — your dentist confirms any treatment plan.',
      disclaimer: [
        'Robi is an AI assistant, not a dentist. For pain or swelling, ',
        { href: ROUTES.contact, label: 'contact the clinic' },
        '.',
      ],
    },
    getStarters,
    async respond(text, { history }) {
      // False once the person stops this answer ("stop", the Stop button): nothing more is shown.
      const live = ui.turnGuard?.() ?? (() => true);
      // 1. Zero-wait local answer when the exact answer is already loaded in the website.
      //    Greetings, safety advice and how the website works need no clinic data:
      //    answered at once, before waiting (up to 600 ms) for the clinic's data.
      const instantOptions = { role: ui.role, history };
      let clinicData = null;
      let instant = tryInstantPatientReply(text, null, instantOptions);
      if (!instant) {
        clinicData = await Promise.race([
          getClinicData(),
          new Promise((resolve) => setTimeout(() => resolve(null), 600)),
        ]).catch(() => null);
        if (!live()) return null;
        if (clinicData) instant = tryInstantPatientReply(text, clinicData, instantOptions);
      }
      if (instant) {
        if (instant.mood) ui.setMood(instant.mood);
        addBotReply(instant.reply, instant.richCards, null, instant.suggestions);
        return instant.reply;
      }

      // 2. Otherwise stream from Gemini Interactions API with the scan of the
      //    person's screen and the live website data as page context.
      const pageContext = buildPatientPageContext(clinicData, ui.screenContext?.() || '');
      const res = await ui.call({ message: text, history, ...(pageContext ? { pageContext } : {}) });
      if (res.roleChanged || res.cancelled || !live()) return null;

      if (res.ok) {
        const d = res.data;
        // The assistant chose to do something on the page ("pull up the root canal details").
        const action = d.pageAction ? actionFromServer(d.pageAction, ui.role) : null;
        if (action && typeof ui.act === 'function') {
          const answered = d.pageAction.withAnswer && d.reply;
          if (answered) addBotReply(d.reply, d.richCards, null, null);
          // What Robi says next is what actually happened on the page, not the server's guess.
          else ui.dropSpeech?.();
          const said = await ui.act(action, { announce: !answered });
          return [answered ? d.reply : '', said].filter(Boolean).join(' ') || d.reply || null;
        }
        // The assistant chose to move the person ("I'd like to read your privacy policy").
        const target = d.navigation ? navigationFromServer(d.navigation, ui.role) : null;
        if (target) {
          const answered = d.navigation.withAnswer && d.reply;
          if (answered) addBotReply(d.reply, d.richCards, null, null);
          const said = await ui.navigate(target);
          return [answered ? d.reply : '', said].filter(Boolean).join(' ') || d.reply || null;
        }
        if (URGENT_PATTERN.test(text.toLowerCase())) ui.setMood('alert');
        addBotReply(
          d.reply,
          d.richCards,
          d.requiresConfirmation ? d : null,
          Array.isArray(d.suggestions) ? d.suggestions : null
        );
        return d.reply;
      }

      const code = res.error?.code;
      if (code === 'PROFILE_INCOMPLETE') {
        const said = robiErrorText(res, { fallback: MSG.PROFILE_INCOMPLETE });
        addBotReply(said, [{ type: 'cta', label: 'Complete profile setup', href: ROUTES.completeProfile }]);
        return said;
      }
      if (code === 'RATE_LIMITED') {
        // Busy minute: answer from the clinic's public data instead of refusing.
        const offline = await generateFallbackReply(text, ui.role);
        if (!live()) return null;
        if (offline.mood) ui.setMood(offline.mood);
        addBotReply(offline.reply, offline.richCards);
        return offline.reply;
      }
      // Turned down: Robi's own words, never the server's ("Invalid or expired authentication token.").
      if (res.status >= 400 && res.status < 500 && res.error) {
        const refused = robiErrorReply(res);
        ui.setMood(refused.signIn ? 'idle' : 'alert');
        addBotReply(refused.text, refused.cards);
        return null;
      }

      const fallback = await generateFallbackReply(text, ui.role);
      if (!live()) return null;
      if (fallback.mood) ui.setMood(fallback.mood);
      addBotReply(fallback.reply, fallback.richCards);
      return fallback.reply;
    },
  };
}
