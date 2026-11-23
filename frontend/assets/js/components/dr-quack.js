// Dr. Quack — DentaCare's one AI assistant (auto-mounted on every page).
//
// One chat shell for everyone. The signed-in user's role (from Supabase
// profiles.role) picks the mode, and each mode brings its own copy, starters,
// capabilities and conversation context:
//   guest / patient -> patient mode (dr-quack-patient.js)
//   admin           -> staff mode   (dr-quack-staff.js)
// The browser's choice is only for rendering: the `dr-quack` Edge Function
// re-resolves the role on every request and RLS guards every query.
// When the role changes (sign in, sign out, another account) the conversation
// is discarded and a fresh one starts, so contexts never cross roles.
// Strict DOM construction: createElement/textContent only.
import { getProfile, getSession } from '../core/auth.js';
import { supabase } from '../core/supabase.js';
import { callDrQuack } from './dr-quack-client.js';
import { DR_QUACK_MOODS, createDuckSvg } from './dr-quack-avatar.js';
import { createPatientMode } from './dr-quack-patient.js';
import { createStaffMode } from './dr-quack-staff.js';

export { DR_QUACK_MOODS, createDuckSvg };

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_HISTORY_TURNS = 12;
const NARROW_QUERY = '(max-width: 640px)';

const ICON_PATHS = {
  arrow: 'M4 10h11M11 6l4 4-4 4',
  send: 'M10 16V4M5.5 8.5 10 4l4.5 4.5',
  minimize: 'M5 7.5l5 5 5-5',
  compose: 'M12.8 3.7l3.5 3.5M13.6 2.9a1.7 1.7 0 012.4 0l1.1 1.1a1.7 1.7 0 010 2.4L7.6 16H4v-3.6l9.6-9.5z',
  calendar: 'M4.5 6.5h11v9h-11zM4.5 9.5h11M7.5 4v3.5M12.5 4v3.5',
  clock: 'M10 5.5V10l2.8 1.7M10 17a7 7 0 100-14 7 7 0 000 14z',
  chat: 'M4 5.5h12v7.5H9.5L6 16v-3H4z',
  shield: 'M10 3l6 2.2v4.6c0 3.4-2.4 5.7-6 7.2-3.6-1.5-6-3.8-6-7.2V5.2L10 3z',
  box: 'M3.5 6.5 10 3l6.5 3.5v7L10 17l-6.5-3.5zM3.5 6.5 10 10l6.5-3.5M10 10v7',
  receipt: 'M5 3h10v14l-2-1.3-1.5 1.3L10 15.7 8.5 17 7 15.7 5 17zM7.5 7h5M7.5 10h5',
  tooth:
    'M6.6 4.2c1 0 1.9.6 3.4.6s2.4-.6 3.4-.6c1.7 0 2.8 1.4 2.8 3.2 0 1.6-.7 3-1.1 4.5-.3 1.3-.8 3-1.8 3-.8 0-1.2-1.1-1.6-2.3-.3-.8-.7-1.3-1.7-1.3s-1.4.5-1.7 1.3c-.4 1.2-.8 2.3-1.6 2.3-1 0-1.5-1.7-1.8-3C5.3 10.4 4.6 9 4.6 7.4c0-1.8 1.1-3.2 2.8-3.2z',
};

export function createIcon(name, size = 18) {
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

function ensureStylesheet() {
  if (document.querySelector('link[href$="components/dr-quack.css"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'assets/css/components/dr-quack.css';
  document.head.append(link);
}

/** The role the UI should render for. The server re-checks it on every call. */
async function resolveClientRole() {
  const session = await getSession().catch(() => null);
  if (!session?.user) return 'guest';
  const profile = await getProfile().catch(() => null);
  return profile?.role === 'admin' ? 'admin' : 'patient';
}

const node = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
};

let instance = null;

export function mountDrQuack() {
  if (instance || typeof document === 'undefined') return instance;
  ensureStylesheet();

  // ---------- Launcher ----------
  const fab = node('button', 'dq-fab');
  fab.type = 'button';
  fab.id = 'drQuackFab';
  fab.setAttribute('aria-expanded', 'false');
  fab.setAttribute('aria-controls', 'drQuackPanel');
  fab.setAttribute('aria-haspopup', 'dialog');
  const fabMark = node('span', 'dq-fab-mark');
  const fabText = node('span', 'dq-fab-text');
  const fabLabel = node('span', 'dq-fab-label', 'Ask Dr. Quack');
  const fabSub = node('span', 'dq-fab-sub');
  const fabDot = node('span', 'dq-live-dot');
  fabDot.setAttribute('aria-hidden', 'true');
  const fabSubText = document.createTextNode('');
  fabSub.append(fabDot, fabSubText);
  fabText.append(fabLabel, fabSub);
  fab.append(fabMark, fabText);

  // ---------- Panel ----------
  const panel = node('section', 'dq-panel');
  panel.id = 'drQuackPanel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-labelledby', 'drQuackPanelTitle');
  panel.tabIndex = -1;
  panel.hidden = true;

  const head = node('header', 'dq-head');
  const headBrand = node('div', 'dq-head-brand');
  const headAvatar = node('span', 'dq-head-avatar');
  const headText = node('div', 'dq-head-text');
  const titleRow = node('div', 'dq-head-title-row');
  const headTitle = node('p', 'dq-head-title', 'Dr. Quack');
  headTitle.id = 'drQuackPanelTitle';
  const status = node('span', 'dq-status');
  const statusDot = node('span', 'dq-live-dot');
  statusDot.setAttribute('aria-hidden', 'true');
  const statusText = document.createTextNode('Online');
  status.append(statusDot, statusText);
  titleRow.append(headTitle, status);
  const headSub = node('p', 'dq-head-sub');
  headText.append(titleRow, headSub);
  headBrand.append(headAvatar, headText);

  const headActions = node('div', 'dq-head-actions');
  const newChatBtn = node('button', 'dq-new-chat');
  newChatBtn.type = 'button';
  newChatBtn.append(createIcon('compose', 16), node('span', '', 'New chat'));
  newChatBtn.setAttribute('aria-label', 'Start a new chat with Dr. Quack');
  const closeBtn = node('button', 'dq-close');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Minimize Dr. Quack');
  closeBtn.append(createIcon('minimize', 18));
  headActions.append(newChatBtn, closeBtn);
  head.append(headBrand, headActions);

  const messages = node('div', 'dq-messages');
  messages.setAttribute('role', 'log');
  messages.setAttribute('aria-live', 'polite');
  messages.setAttribute('aria-relevant', 'additions');
  messages.setAttribute('aria-label', 'Conversation with Dr. Quack');

  const form = node('form', 'dq-form');
  const inputLabel = node('label', 'sr-only', 'Message Dr. Quack');
  inputLabel.htmlFor = 'drQuackInput';
  const composer = node('div', 'dq-composer');
  const input = document.createElement('input');
  input.type = 'text';
  input.id = 'drQuackInput';
  input.autocomplete = 'off';
  const send = node('button', 'dq-send');
  send.type = 'submit';
  send.append(createIcon('send', 18));
  composer.append(input, send);
  const disclaimer = node('p', 'dq-disclaimer');
  form.append(inputLabel, composer, disclaimer);

  panel.append(head, messages, form);
  document.body.append(fab, panel);

  // ---------- State ----------
  // One conversation context per role session; replaced whenever the role changes.
  let role = null;
  let mode = null;
  let context = { conversationId: null, history: [] };
  let isBusy = false;
  let welcomeEl = null;
  let docked = false;
  let currentMood = 'idle';
  const moodListeners = new Set();
  const workspace = { getStore: null, onNavigate: null, onRefresh: null };

  const prefersReducedMotion = () =>
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const isNarrow = () => window.matchMedia?.(NARROW_QUERY).matches === true;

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

  function setMood(mood) {
    const safe = DR_QUACK_MOODS.includes(mood) ? mood : 'idle';
    currentMood = safe;
    headAvatar.dataset.mood = safe;
    headAvatar.textContent = '';
    headAvatar.append(createDuckSvg(30, safe));
    moodListeners.forEach((fn) => fn(safe));
  }

  // ---------- Messages ----------
  function addMessage(who, text, decorate = null) {
    const turn = node('div', `dq-turn dq-turn--${who}`);
    if (who === 'bot' && messages.lastElementChild?.classList?.contains('dq-turn--bot')) {
      turn.classList.add('dq-turn--grouped');
    }
    if (who === 'bot') {
      const avatar = node('span', 'dq-turn-avatar');
      avatar.setAttribute('aria-hidden', 'true');
      avatar.append(createDuckSvg(18, 'idle'));
      turn.append(avatar);
    }
    const bubble = node('div', `dq-bubble dq-bubble--${who}`, text);
    if (typeof decorate === 'function') decorate(bubble);
    turn.append(bubble);
    messages.append(turn);
    scrollToEnd();
    return bubble;
  }

  function showTypingIndicator() {
    const typing = node('div', 'dq-typing');
    typing.setAttribute('role', 'status');
    typing.setAttribute('aria-label', 'Dr. Quack is typing');
    for (let i = 0; i < 3; i++) {
      const dot = node('span', 'dq-typing-dot');
      dot.setAttribute('aria-hidden', 'true');
      typing.append(dot);
    }
    messages.append(typing);
    scrollToEnd();
    return typing;
  }

  // ---------- Welcome ----------
  function createStarterButton(starter) {
    const btn = node('button', 'dq-starter');
    btn.type = 'button';
    const icon = node('span', 'dq-starter-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.append(createIcon(starter.icon, 18));
    const text = node('span', 'dq-starter-text');
    text.append(node('span', 'dq-starter-label', starter.label), node('span', 'dq-starter-hint', starter.hint));
    const go = node('span', 'dq-starter-go');
    go.setAttribute('aria-hidden', 'true');
    go.append(createIcon('arrow', 16));
    btn.append(icon, text, go);
    btn.addEventListener('click', () => handleUserPrompt(starter.prompt));
    return btn;
  }

  function renderWelcome() {
    messages.textContent = '';
    welcomeEl = node('div', 'dq-welcome');
    const mark = node('span', 'dq-welcome-mark');
    mark.setAttribute('aria-hidden', 'true');
    mark.append(createDuckSvg(36, 'idle'));
    const copy = node('div', 'dq-welcome-copy');
    copy.append(
      node('p', 'dq-welcome-title', mode.copy.welcomeTitle),
      node('p', 'dq-welcome-text', mode.copy.welcomeText)
    );
    const starters = node('div', 'dq-starters');
    mode.getStarters({ role, path: location.pathname }).forEach((s) => starters.append(createStarterButton(s)));
    welcomeEl.append(mark, copy, starters, node('p', 'dq-welcome-note', mode.copy.welcomeNote));
    messages.append(welcomeEl);
  }

  function settleWelcome() {
    welcomeEl?.remove();
    welcomeEl = null;
  }

  // ---------- Role & mode ----------
  function renderModeChrome() {
    const { copy } = mode;
    panel.dataset.mode = mode.key;
    fab.dataset.mode = mode.key;
    fabSubText.textContent = copy.fabSub;
    fab.setAttribute('aria-label', `Ask Dr. Quack, ${copy.subtitle}`);
    fabMark.textContent = '';
    fabMark.append(createDuckSvg(30, 'idle'));
    headSub.textContent = copy.subtitle;
    input.placeholder = copy.placeholder;
    input.maxLength = copy.maxChars;
    disclaimer.textContent = '';
    copy.disclaimer.forEach((part) => {
      if (typeof part === 'string') {
        disclaimer.append(document.createTextNode(part));
      } else {
        const a = document.createElement('a');
        a.href = part.href;
        a.textContent = part.label;
        disclaimer.append(a);
      }
    });
  }

  function startConversation() {
    context = { conversationId: null, history: [] };
    isBusy = false;
    setMood('idle');
    renderWelcome();
    syncSend();
    scrollToEnd('auto');
  }

  function applyRole(nextRole, { announce = false } = {}) {
    if (nextRole === role && mode) return;
    const hadConversation = context.history.length > 0;
    role = nextRole;
    mode = role === 'admin' ? createStaffMode(ui) : createPatientMode(ui);
    renderModeChrome();
    startConversation();
    if (announce && hadConversation && welcomeEl) {
      const notice = node('p', 'dq-welcome-note', 'Your account changed, so this is a fresh conversation.');
      notice.setAttribute('role', 'status');
      welcomeEl.prepend(notice);
    }
  }

  async function syncRole(opts) {
    applyRole(await resolveClientRole(), opts);
  }

  // ---------- The API each mode works through ----------
  const ui = {
    icon: createIcon,
    addMessage,
    setMood,
    scrollToEnd,
    prefersReducedMotion,
    workspace,
    get role() {
      return role;
    },
    get conversationId() {
      return context.conversationId;
    },
    send: (prompt) => handleUserPrompt(prompt),
    /** Calls the assistant with this role's hint and conversation context. */
    async call(payload = {}, path = '') {
      const res = await callDrQuack(
        { conversationId: context.conversationId, ...payload },
        { path, roleHint: role }
      );
      if (res.ok) {
        if (res.data.conversationId) context.conversationId = res.data.conversationId;
        if (res.data.role && res.data.role !== role) {
          applyRole(res.data.role, { announce: true });
          return { ...res, ok: false, roleChanged: true };
        }
        return res;
      }
      if (res.error?.code === 'ROLE_CHANGED' || res.status === 403) {
        // The server's answer wins: re-read the role and start over if it moved.
        const before = role;
        await syncRole({ announce: true });
        if (role !== before) return { ...res, roleChanged: true };
      }
      return res;
    },
  };

  // ---------- Conversation ----------
  async function handleUserPrompt(text) {
    if (!mode) return;
    const clean = String(text || '').trim().slice(0, mode.copy.maxChars);
    if (!clean || isBusy) return;
    isBusy = true;
    settleWelcome();
    input.value = '';
    syncSend();

    addMessage('user', clean);
    const history = context.history.slice(-MAX_HISTORY_TURNS);
    const activeContext = context;
    activeContext.history.push({ role: 'user', content: clean });

    const typing = showTypingIndicator();
    messages.setAttribute('aria-busy', 'true');
    setMood('thinking');

    try {
      const replyText = await mode.respond(clean, { history });
      if (replyText && activeContext === context) {
        context.history.push({ role: 'assistant', content: String(replyText) });
        context.history = context.history.slice(-MAX_HISTORY_TURNS);
      }
    } catch {
      setMood('alert');
      addMessage('bot', 'I couldn’t reach the clinic just now. Please try again in a moment.');
    } finally {
      typing.remove();
      isBusy = false;
      messages.removeAttribute('aria-busy');
      if (currentMood === 'thinking') setMood('idle');
      syncSend();
    }
  }

  // ---------- Open / close / dock ----------
  function isOpen() {
    return !panel.hidden;
  }

  function setOpen(open) {
    if (docked) {
      if (open) input.focus({ preventScroll: true });
      return;
    }
    panel.hidden = !open;
    fab.setAttribute('aria-expanded', String(open));
    if (open) {
      if (isNarrow()) panel.focus({ preventScroll: true });
      else input.focus({ preventScroll: true });
      scrollToEnd('auto');
    } else if (panel.contains(document.activeElement)) {
      (document.querySelector('[data-dr-quack-trigger]') || fab).focus({ preventScroll: true });
    }
  }

  function setDocked(host) {
    if (host && !docked) {
      docked = true;
      host.append(panel);
      panel.classList.add('is-docked');
      panel.setAttribute('role', 'region');
      panel.hidden = false;
      fab.hidden = true;
      scrollToEnd('auto');
    } else if (!host && docked) {
      docked = false;
      document.body.append(panel);
      panel.classList.remove('is-docked');
      panel.setAttribute('role', 'dialog');
      panel.hidden = true;
      fab.hidden = false;
      fab.setAttribute('aria-expanded', 'false');
    }
  }

  fab.addEventListener('click', () => setOpen(!isOpen()));
  closeBtn.addEventListener('click', () => setOpen(false));

  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !docked) {
      event.stopPropagation();
      setOpen(false);
    }
  });

  document.addEventListener('pointerdown', (event) => {
    if (panel.hidden || docked) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (panel.contains(target) || fab.contains(target)) return;
    if (target.closest('[data-dr-quack-open], [data-dr-quack-trigger]')) return;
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
    startConversation();
    if (!isNarrow()) input.focus();
  });

  window.addEventListener('dentacare:open-dr-quack', (event) => {
    setOpen(true);
    const prompt = event.detail?.prompt;
    if (prompt) handleUserPrompt(prompt);
  });

  // Render patient mode at once, then switch if Supabase says otherwise.
  applyRole('guest');
  syncRole();
  supabase.auth.onAuthStateChange?.(() => {
    syncRole({ announce: true });
  });

  instance = {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(docked ? true : !isOpen()),
    isOpen,
    setDocked,
    send: (prompt) => handleUserPrompt(prompt),
    onMoodChange(fn) {
      moodListeners.add(fn);
      fn(currentMood);
      return () => moodListeners.delete(fn);
    },
    /** Lets a staff page lend its live data and navigation to staff mode. */
    attachWorkspace({ getStore = null, onNavigate = null, onRefresh = null } = {}) {
      Object.assign(workspace, { getStore, onNavigate, onRefresh });
    },
    get role() {
      return role;
    },
  };
  return instance;
}

/**
 * Staff dashboard wiring: the page's own trigger button, its live store for
 * offline answers, and an optional workspace to dock the same panel into.
 * This never decides who is staff: that is still Supabase's call.
 */
export function attachStaffWorkspace({
  getStore,
  onNavigate,
  onRefresh,
  trigger = document.getElementById('askDrQuackBtn'),
  triggerIcon = document.getElementById('quackBtnIcon'),
} = {}) {
  const dq = mountDrQuack();
  dq.attachWorkspace({ getStore, onNavigate, onRefresh });

  if (trigger) {
    document.body.classList.add('dq-has-trigger');
    trigger.dataset.drQuackTrigger = '';
    trigger.setAttribute('aria-controls', 'drQuackPanel');
    trigger.addEventListener('click', () => dq.toggle());
  }
  if (triggerIcon) {
    dq.onMoodChange((mood) => {
      triggerIcon.dataset.mood = mood;
      triggerIcon.textContent = '';
      triggerIcon.append(createDuckSvg(20, mood));
    });
  }

  return {
    toggleDrawer: () => dq.toggle(),
    closeDrawer: () => dq.close(),
    dockInto: (host) => dq.setDocked(host || null),
  };
}

