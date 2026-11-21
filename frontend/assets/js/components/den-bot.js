// Den — Patient AI Assistant floating panel (auto-mounted on all non-admin pages).
// Uses strict DOM construction (textContent and createElement only) and answers
// patient questions using live clinic-data.js context.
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

async function generateDenReply(question) {
  const q = String(question || '').toLowerCase();
  const data = await getClinicData();

  // Check if user mentioned a specific service
  const matchedService = data.services.find((s) =>
    q.includes(s.name.toLowerCase().split(' ')[0]) || q.includes(s.name.toLowerCase())
  );

  if (matchedService) {
    return {
      text:
        `${matchedService.name} typically takes ~${matchedService.duration_minutes ?? 30} minutes` +
        `${matchedService.price != null ? ` (sample fee: ${peso(matchedService.price)})` : ''}. ` +
        `${matchedService.description || ''} Your dentist will confirm exact treatment steps and pricing before starting.`,
      ctaLabel: `Book ${matchedService.name}`,
      ctaHref: route(ROUTES.book, { service: matchedService.id }),
    };
  }

  if (/hour|open|close|sunday|schedule|time|when/.test(q)) {
    const hours = (data.clinicInfo.clinic_hours || [])
      .map((h) => `${h.days}: ${h.hours}`)
      .join(' · ');
    return {
      text: `Sample clinic hours (Asia/Manila): ${hours || 'Mon–Sat 9:00 AM – 5:00 PM; Closed Sundays'}. You can view live dentist slots right on the booking page.`,
      ctaLabel: 'See open times',
      ctaHref: ROUTES.book,
    };
  }

  if (/price|cost|fee|how much|peso|rate/.test(q)) {
    const preview = data.services
      .slice(0, 4)
      .map((s) => `• ${s.name}: ${peso(s.price)} (sample)`)
      .join('\n');
    return {
      text: `Here are sample starting fees (final costs are confirmed by your dentist at your visit):\n${preview}`,
      ctaLabel: 'Compare all services',
      ctaHref: ROUTES.services,
    };
  }

  if (/dentist|doctor|ortho|team|who/.test(q)) {
    const team = data.dentists
      .map((d) => `• ${d.full_name} — ${d.specialization || 'Dentist'}`)
      .join('\n');
    return {
      text: `Our clinic team:\n${team}`,
      ctaLabel: 'Meet our dentists',
      ctaHref: ROUTES.about,
    };
  }

  if (/resched|cancel|portal|bill|receipt|record/.test(q)) {
    return {
      text: 'You can reschedule or cancel upcoming visits, review treatment records, and check bills anytime inside your Patient Portal.',
      ctaLabel: 'Open My Portal',
      ctaHref: ROUTES.portal,
    };
  }

  if (/pain|ache|hurt|emergency|swollen|bleed/.test(q)) {
    return {
      text: 'I am sorry you are in discomfort. For urgent toothache or swelling, please book the earliest Check-up or Extraction slot—or contact our front desk directly so staff can prioritize a walk-in.',
      ctaLabel: 'Contact clinic',
      ctaHref: ROUTES.contact,
    };
  }

  return {
    text: 'I can help you compare treatments and sample fees, check clinic hours, pick a dentist, or prepare for your visit. What would you like to know?',
    ctaLabel: 'Book an appointment',
    ctaHref: ROUTES.book,
  };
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

  function addMessage(role, text, cta) {
    const bubble = document.createElement('div');
    bubble.className = `den-bubble den-bubble--${role}`;
    bubble.textContent = text;
    if (cta?.ctaLabel && cta?.ctaHref) {
      const br = document.createElement('br');
      const a = document.createElement('a');
      a.className = 'den-card-cta';
      a.href = cta.ctaHref;
      a.textContent = `${cta.ctaLabel} →`;
      bubble.append(br, a);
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
    const reply = await generateDenReply(clean);
    addMessage('bot', reply.text, reply);
  }

  function setOpen(open) {
    panel.hidden = !open;
    fab.setAttribute('aria-expanded', String(open));
    if (open) input.focus();
  }

  fab.addEventListener('click', () => setOpen(panel.hidden));
  closeBtn.addEventListener('click', () => setOpen(false));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value;
    input.value = '';
    handleUserPrompt(val);
  });

  // Listen for contextual deep links from Services page / Service Modal
  window.addEventListener('dentacare:open-den', (event) => {
    setOpen(true);
    const prompt = event.detail?.prompt;
    if (prompt) handleUserPrompt(prompt);
  });
}
