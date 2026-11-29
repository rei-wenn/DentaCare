// Robi — DentaCare's one AI assistant (auto-mounted on every page).
//
// One chat shell for everyone. The signed-in user's role (from Supabase
// profiles.role) picks the mode, and each mode brings its own copy, starters,
// capabilities and conversation context:
//   guest / patient      -> patient mode, the front desk (robi-patient.js)
//   admin, dashboard     -> staff mode, the staff copilot (robi-staff.js)
//   admin, public pages  -> the same front desk visitors get. It talks to the
//                           server as a visitor (public clinic tools only), so
//                           no clinic records are loaded on the website.
// The browser's choice is only for rendering: the `robi` Edge Function
// re-resolves the role on every request and RLS guards every query.
// When the role changes (sign in, sign out, another account) the conversation
// is discarded and a fresh one starts, so contexts never cross roles.
//
// Text or voice: the user picks how to talk. Voice mode adds a mic
// (speech-to-text) and reads each reply aloud in the assistant's voice, a
// calm, crisp AI with a soft Irish lilt (text-to-speech), while every reply
// is still shown in the chat. See robi-voice.js: the browser's recogniser
// where it works, otherwise a recorded clip transcribed by the server; the
// voice comes from the server, or the device's closest match. Chat messages
// are tagged channel: 'voice' so replies come back short and spoken. Voice
// never approves or confirms anything by itself (see Asking first, below).
//
// Eyes and hands (robi-navigator.js): Robi reads the screen the
// person is looking at, so "where am I?" and "explain this part" are answered
// from the real page, and every message to the assistant carries that scan.
// "Go to the services page", "open the FAQ", "scroll to the top" move the
// person there; a move to another page hands the conversation over, and the
// panel reopens there saying where they are now.
//
// Hands on the page (robi-actions.js): "show me the dentists", "open the
// braces details", "search for whitening", "open the question about
// payments", "click View details" are done on the person's own screen, on the
// page they belong to. Only what anyone can do with a tap on the public
// pages: never booking, confirming, sending, paying or cancelling, and never
// clinic data. Staff keep their own assistant on the dashboard.
//
// Interrupting (robi-interrupt.js): "stop", "wait", "be quiet", "stop
// listening", "say that again" are Robi's own controls, run at once. While he
// talks or works on an answer, a small listener hears "stop" (or "Robi, …"
// with a new question) and cuts in; a typed message or the Stop button does
// the same. An answer that is cut off is dropped, never shown late.
//
// Asking first (robi-consent.js): staff work hands-free. A change to the
// clinic's records (a plan from the assistant, or a button such as Complete)
// runs only after Robi says what it is and asks "Shall I go ahead?", and the
// staff member answers "yes" (or taps Approve). "No" drops it. The question
// is answered by the very next thing they say; anything else lets it go.
//
// Strict DOM construction: createElement/textContent only.
import { getProfile, getSession } from '../core/auth.js';
import { getClinicData } from '../core/clinic-data.js';
import { ROUTES } from '../core/routes.js';
import { supabase } from '../core/supabase.js';
import { callRobi, transcribeSpeech } from './robi-client.js';
import { SESSION_EXPIRED, signInHref } from './robi-errors.js';
import { ROBI_MOODS, pokeAvatar, setAvatarVoiceState } from './robi-avatar.js';
import { createToothOrb } from './robi-orb.js';
import { createListenFx } from './robi-listen-fx.js';
import { coverPage, uncoverPage, watchDeparture } from './robi-page-move.js';
import { createPatientMode } from './robi-patient.js';
import { renderReply } from './robi-format.js';
import { prepareWordReveal } from './robi-reveal.js';
import { createStaffMode } from './robi-staff.js';
import { createVoiceIO, getSpeechSupport, isCallToRobi, listeningLang, toSpeakable } from './robi-voice.js';
import { createWakeListener, wakeSupported, watchMicrophone } from './robi-wake.js';
import { correctDentistNames } from './robi-names.js';
import { createInterruptListener, interruptSupported, parseControlCommand, speechAround } from './robi-interrupt.js';
import { isExplicitApproval, parseConsentReply } from './robi-consent.js';
import { describeControls, isStaffPage, openDialogEl, parseSiteAction, runSiteAction } from './robi-actions.js';
import { describeCards, readDashboardCards } from './robi-card-reader.js';
import {
  findHeadingOnPage,
  formatScreenScan,
  locateSection,
  offSiteNavigationReply,
  offSiteNavigationTarget,
  pageAbout,
  pageByKey,
  pageKeyFromPath,
  pagePhrase,
  parseNavigationCommand,
  saveCarryOver,
  scanScreen,
  screenQuestionReply,
  scrollTargetFor,
  sectionLabel,
  staffViewByKey,
  takeCarryOver,
} from './robi-navigator.js';

export { ROBI_MOODS, createToothOrb, pokeAvatar, setAvatarVoiceState };

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_HISTORY_TURNS = 12;
// Messages re-shown after Robi moves the person to another page.
const MAX_CARRIED_MESSAGES = 16;
// Long enough to read "Opening the Services page…" before the page changes.
const NAV_DELAY_MS = 450;
// A staff member's whole dashboard view (every row and button), sent with each message.
const STAFF_SCAN_CHARS = 6000;
const SCROLL_REPLIES = {
  top: 'You’re at the top of the page.',
  bottom: 'You’re at the bottom of the page.',
  up: 'Scrolled up.',
  down: 'Scrolled down.',
};
const capitalize = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const NARROW_QUERY = '(max-width: 640px)';
const IO_PREFS_KEY = 'dentacare:robi-io';
// A voice conversation, once started, stays on for this tab (and its next
// pages) until the person ends it.
const VOICE_LIVE_KEY = 'dentacare:robi-voice-live';
// Pause before the mic opens again after a reply, so the end of Robi's own
// voice is never picked up.
const LIVE_REARM_MS = 450;
// A mic that keeps closing at once (no speech service, a busy device) backs off up to this.
const LIVE_MAX_REARM_MS = 8000;
// Voice errors in a row before the conversation gives up and says why.
const MAX_LIVE_FAILURES = 3;
// Said out loud when the mic closes with nothing usable (the panel may be closed).
const NOT_CAUGHT_LINE = 'Sorry, I didn’t catch that. Could you say it again?';
// "Didn't catch that" in a row before Robi stops saying it and just keeps listening.
const MAX_SPOKEN_MISSES = 2;
// How long the celebration plays before Robi settles back to idle.
const CELEBRATE_SETTLE_MS = 3600;
// "Heads up" is a moment's warning, not a state: it clears by itself (or on the next message).
const ALERT_SETTLE_MS = 8000;
// The header label says in words what the orb shows, so no state is motion-only.
const MOOD_LABELS = {
  idle: 'Online',
  thinking: 'Thinking…',
  working: 'Working…',
  awaiting_approval: 'Needs review',
  celebrating: 'Done',
  alert: 'Heads up',
};
const VOICE_LABELS = { listening: 'Listening', speaking: 'Speaking' };

function loadIoPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(IO_PREFS_KEY) || '{}');
    return { mode: saved.mode === 'voice' ? 'voice' : 'text', muted: saved.muted === true };
  } catch {
    return { mode: 'text', muted: false };
  }
}

function readVoiceLive() {
  try {
    return sessionStorage.getItem(VOICE_LIVE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeVoiceLive(on) {
  try {
    if (on) sessionStorage.setItem(VOICE_LIVE_KEY, '1');
    else sessionStorage.removeItem(VOICE_LIVE_KEY);
  } catch {
    // Blocked storage: the conversation just ends with the page.
  }
}

function saveIoPrefs(prefs) {
  try {
    localStorage.setItem(IO_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Private mode / blocked storage: the choice just isn't remembered.
  }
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
  box: 'M3.5 6.5 10 3l6.5 3.5v7L10 17l-6.5-3.5zM3.5 6.5 10 10l6.5-3.5M10 10v7',
  receipt: 'M5 3h10v14l-2-1.3-1.5 1.3L10 15.7 8.5 17 7 15.7 5 17zM7.5 7h5M7.5 10h5',
  mic: 'M10 2.8a2.6 2.6 0 012.6 2.6v4.1a2.6 2.6 0 01-5.2 0V5.4A2.6 2.6 0 0110 2.8zM5.3 9.4a4.7 4.7 0 009.4 0M10 14.1v3.1M7.4 17.2h5.2',
  micOff:
    'M10 2.8a2.6 2.6 0 012.6 2.6v4.1a2.6 2.6 0 01-5.2 0V5.4A2.6 2.6 0 0110 2.8zM5.3 9.4a4.7 4.7 0 009.4 0M10 14.1v3.1M7.4 17.2h5.2M3.5 3.5l13 13',
  keyboard: 'M3 5.5h14v9H3zM6 8.5h.01M8.7 8.5h.01M11.3 8.5h.01M14 8.5h.01M6.5 11.5h7',
  speaker: 'M3.5 7.8h2.8L10 4.6v10.8l-3.7-3.2H3.5zM13.2 7.4a3.6 3.6 0 010 5.2M15.4 5.2a6.7 6.7 0 010 9.6',
  speakerOff: 'M3.5 7.8h2.8L10 4.6v10.8l-3.7-3.2H3.5zM13 8l4 4M17 8l-4 4',
  stop: 'M6.5 6.5h7v7h-7z',
  chart: 'M4 4v12h12M7 13l3-3.5 2.5 2L16 7',
  book: 'M10 5.2C8.6 4.3 6.6 4 4 4.2v10.6c2.6-.2 4.6.1 6 1 1.4-.9 3.4-1.2 6-1V4.2c-2.6-.2-4.6.1-6 1zM10 5.2v10.6',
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
  if (document.querySelector('link[href$="components/robi.css"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'assets/css/components/robi.css';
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

export function mountRobi() {
  if (instance || typeof document === 'undefined') return instance;
  ensureStylesheet();

  // ---------- Launcher ----------
  const fab = node('button', 'dq-fab');
  fab.type = 'button';
  fab.id = 'robiFab';
  fab.setAttribute('aria-expanded', 'false');
  fab.setAttribute('aria-controls', 'robiPanel');
  fab.setAttribute('aria-haspopup', 'dialog');
  // The launcher is the glowing tooth orb; its words show on hover and focus.
  const fabMark = node('span', 'dq-fab-mark dq-orb-mark');
  fabMark.append(createToothOrb(document));
  const fabText = node('span', 'dq-fab-text');
  const fabLabel = node('span', 'dq-fab-label', 'Ask Robi');
  const fabSub = node('span', 'dq-fab-sub');
  const fabDot = node('span', 'dq-live-dot');
  fabDot.setAttribute('aria-hidden', 'true');
  const fabSubText = document.createTextNode('');
  fabSub.append(fabDot, fabSubText);
  fabText.append(fabLabel, fabSub);
  fab.append(fabMark, fabText);

  // ---------- Panel ----------
  const panel = node('section', 'dq-panel');
  panel.id = 'robiPanel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-labelledby', 'robiPanelTitle');
  panel.tabIndex = -1;
  panel.hidden = true;

  const head = node('header', 'dq-head');
  const headBrand = node('div', 'dq-head-brand');
  const headAvatar = node('span', 'dq-head-avatar dq-orb-mark');
  headAvatar.append(createToothOrb(document));
  const headText = node('div', 'dq-head-text');
  const titleRow = node('div', 'dq-head-title-row');
  const headTitle = node('p', 'dq-head-title', 'Robi');
  headTitle.id = 'robiPanelTitle';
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
  newChatBtn.setAttribute('aria-label', 'Start a new chat with Robi');
  newChatBtn.title = 'New chat';
  const closeBtn = node('button', 'dq-close');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Minimize Robi');
  closeBtn.append(createIcon('minimize', 18));
  headActions.append(newChatBtn, closeBtn);
  head.append(headBrand, headActions);

  const messages = node('div', 'dq-messages');
  messages.setAttribute('role', 'log');
  messages.setAttribute('aria-live', 'polite');
  messages.setAttribute('aria-relevant', 'additions');
  messages.setAttribute('aria-label', 'Conversation with Robi');

  const form = node('form', 'dq-form');
  const inputLabel = node('label', 'sr-only', 'Message Robi');
  inputLabel.htmlFor = 'robiInput';
  const composer = node('div', 'dq-composer');
  const input = document.createElement('input');
  input.type = 'text';
  input.id = 'robiInput';
  input.autocomplete = 'off';
  const send = node('button', 'dq-send');
  send.type = 'submit';
  send.append(createIcon('send', 18));
  const mic = node('button', 'dq-mic');
  mic.type = 'button';
  mic.setAttribute('aria-pressed', 'false');
  mic.setAttribute('aria-label', 'Start speaking');
  mic.append(createIcon('mic', 18));

  // Text / Voice switch, plus the voice controls (stop and mute). They sit
  // in the composer's toolbar row, under the text field, beside mic and send.
  const ioBar = node('div', 'dq-io-bar');
  const ioSwitch = node('div', 'dq-io-switch');
  ioSwitch.setAttribute('role', 'radiogroup');
  ioSwitch.setAttribute('aria-label', 'How to talk to Robi');
  const makeIoOption = (value, icon, label) => {
    const btn = node('button', 'dq-io-option');
    btn.type = 'button';
    btn.dataset.io = value;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', 'false');
    btn.append(createIcon(icon, 16), node('span', '', label));
    return btn;
  };
  const textOption = makeIoOption('text', 'keyboard', 'Text');
  const voiceOption = makeIoOption('voice', 'mic', 'Voice');
  ioSwitch.append(textOption, voiceOption);

  const voiceTools = node('div', 'dq-voice-tools');
  const stopVoiceBtn = node('button', 'dq-voice-btn dq-voice-stop');
  stopVoiceBtn.type = 'button';
  stopVoiceBtn.hidden = true;
  stopVoiceBtn.append(createIcon('stop', 14), node('span', '', 'Stop'));
  stopVoiceBtn.setAttribute('aria-label', 'Stop Robi talking');
  const muteBtn = node('button', 'dq-voice-btn dq-voice-mute');
  muteBtn.type = 'button';
  // Ends the voice conversation: the only thing besides the Text switch
  // and Escape that closes the mic once it is on.
  const endVoiceBtn = node('button', 'dq-voice-btn dq-voice-end');
  endVoiceBtn.type = 'button';
  endVoiceBtn.hidden = true;
  endVoiceBtn.append(createIcon('micOff', 14), node('span', '', 'End'));
  endVoiceBtn.setAttribute('aria-label', 'End the voice conversation');
  endVoiceBtn.title = 'End the voice conversation';
  voiceTools.append(stopVoiceBtn, endVoiceBtn, muteBtn);
  ioBar.append(ioSwitch, voiceTools);
  const composerActions = node('div', 'dq-composer-actions');
  composerActions.append(mic, send);
  const composerTools = node('div', 'dq-composer-tools');
  composerTools.append(ioBar, composerActions);
  // The listening light round the field (shown only while the mic is open).
  composer.append(createListenFx(document), input, composerTools);
  // The whole field box reads as the text field: a click on its padding or
  // the toolbar's empty space puts the caret in the input.
  composer.addEventListener('mousedown', (e) => {
    if (e.target === composer || e.target === composerTools || e.target === ioBar) {
      e.preventDefault();
      input.focus();
    }
  });

  const voiceStatus = node('p', 'dq-voice-status');
  voiceStatus.setAttribute('role', 'status');
  voiceStatus.setAttribute('aria-live', 'polite');

  const disclaimer = node('p', 'dq-disclaimer');
  form.append(inputLabel, composer, voiceStatus, disclaimer);

  panel.append(head, messages, form);
  document.body.append(fab, panel);

  // ---------- State ----------
  // One conversation context per role session; replaced whenever the role changes.
  let role = null;
  let mode = null;
  // True for a signed-in admin on the public website: Robi is the front desk
  // there, and talks to the server as a visitor (see serverRole below).
  let frontDesk = false;
  /** The role the server answers as: a visitor for the front desk, else the real one. */
  const serverRole = () => (frontDesk ? 'guest' : role);
  // `transcript` is what the chat shows (text only), carried to the next page on a move.
  let context = { conversationId: null, history: [], transcript: [] };
  let isBusy = false;
  // True between "Opening the … page" and the page actually changing.
  let leaving = false;
  let welcomeEl = null;
  let docked = false;
  // A page that gives Robi a place of its own (the dashboard's Today card) hides the launcher there.
  let launcherHidden = false;
  let currentMood = null;
  let currentVoice = '';
  let liveToolLabel = '';
  let settleTimer = 0;
  let activeTypingRow = null;
  let activeStreamTurn = null;
  const moodListeners = new Set();
  const voiceListeners = new Set();
  // The line the Today card shows while Robi answers there: { who: 'user' | 'bot', text } or null.
  let caption = null;
  const captionListeners = new Set();
  const liveListeners = new Set();
  const workspace = { getStore: null, onNavigate: null, onRefresh: null };

  // Voice state. `ioMode` is the user's choice; `speechOverride` is the
  // server's speakable copy of the reply about to be shown.
  const speechSupport = getSpeechSupport();
  const ioPrefs = loadIoPrefs();
  let ioMode = 'text';
  let muted = ioPrefs.muted;
  let voiceError = '';
  let speechOverride = null;
  let speechGen = 0;
  let speechChain = Promise.resolve();
  // Hands-free ("Hi Robi"): on wherever the browser can listen and the
  // mic is allowed. `wake` is the background listener.
  let wakeOn = false;
  let micState = 'unknown';
  let wake = null;
  let wakeRearmTimer = 0;
  // Continuous voice conversation: once on (the Voice switch, the mic in
  // voice mode, or "Hi Robi"), the mic opens again after every reply and
  // silence just keeps it listening. Only the person ends it.
  let voiceLive = false;
  let liveRearmTimer = 0;
  let liveRearmMs = LIVE_REARM_MS;
  let liveListenAt = 0;
  let liveFailures = 0;
  // "Didn't catch that" said in a row; anything heard resets it.
  let missStreak = 0;
  // True while a heard message is being tidied up before it is sent.
  let sendingHeard = false;
  // The answer being worked on (0 when none). Stopping it moves this on, so a
  // reply that arrives later for the old turn is dropped.
  let activeTurn = 0;
  let turnSeq = 0;
  // The question of the answer being worked on, and the answer a role switch
  // last cut off: a question cut off by a sign-out is asked again as a visitor.
  let askedQuestion = null;
  let roleSwitchTurn = 0;
  // What Robi has just said or is saying (the interrupt listener's echo check),
  // the part of it he is saying around now, and his last reply, for "say that again".
  let recentSpeech = '';
  let speakingNow = '';
  let lastBotSpeech = '';
  // A short note for the voice status line after a control ("Stopped.").
  let voiceNotice = '';
  let interrupt = null;
  let interruptStopTimer = 0;
  // A change Robi has just asked permission for ("Shall I go ahead?"), waiting
  // for the person's yes or no: { approve(), cancel() }, each resolving to what
  // he said. Only the next message answers it.
  let consent = null;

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
    // While Robi works on an answer the send button stops him (or sends the new message instead).
    const stoppable = isBusy && !leaving;
    send.disabled = !stoppable && (leaving || voice.listening || voice.transcribing || !input.value.trim());
    if (send.dataset.state !== (stoppable ? 'stop' : 'send')) {
      send.dataset.state = stoppable ? 'stop' : 'send';
      send.replaceChildren(createIcon(stoppable ? 'stop' : 'send', 18));
    }
    send.setAttribute('aria-label', stoppable ? 'Stop Robi' : 'Send message');
    send.title = stoppable ? 'Stop' : '';
    mic.disabled = isBusy || voice.transcribing || !speechSupport.stt;
  }

  // ---------- Voice ----------
  const voiceStyle = () => mode?.copy.voiceStyle || (mode?.key === 'staff' ? 'briefing' : 'cheerful');

  function setVoiceStatus(text, tone = '') {
    voiceStatus.textContent = text;
    voiceStatus.dataset.tone = tone;
  }

  function idleVoiceHint() {
    if (!speechSupport.stt && speechSupport.tts) {
      return 'Voice input isn’t supported in this browser. Type, and I’ll answer out loud.';
    }
    if (!speechSupport.tts) return 'Spoken replies aren’t supported in this browser. Replies show as text.';
    if (muted) return 'Voice replies are muted. Replies show as text.';
    return mode?.copy.voiceHint || 'Tap the mic and talk to me.';
  }

  function syncVoiceUi(
    { listening, speaking, transcribing } = {
      listening: voice.listening,
      speaking: voice.speaking,
      transcribing: voice.transcribing,
    }
  ) {
    mic.setAttribute('aria-pressed', String(listening));
    mic.setAttribute('aria-label', listening ? 'Send what I said now' : 'Start speaking');
    composer.classList.toggle('is-listening', listening || transcribing);
    input.readOnly = listening || transcribing;
    // Stop cuts in on Robi talking, or on an answer he is still working on.
    stopVoiceBtn.hidden = !speaking && !isBusy;
    stopVoiceBtn.setAttribute('aria-label', speaking ? 'Stop Robi talking' : 'Stop Robi');
    endVoiceBtn.hidden = !voiceLive;
    panel.classList.toggle('is-voice-live', voiceLive);
    fab.classList.toggle('is-live', voiceLive);
    setVoiceState(listening || transcribing ? 'listening' : speaking ? 'speaking' : '');
    const notice = voiceNotice ? `${voiceNotice} ` : '';
    const sayStop = interruptWanted({ speaking: true }) ? 'Say “stop” or tap Stop' : 'Tap Stop';
    if (listening) {
      setVoiceStatus(
        `${notice}${voiceLive ? 'Listening… I’ll answer when you pause. Tap End to finish.' : 'Listening… I’ll send it when you pause.'}`,
        'live'
      );
    } else if (transcribing) setVoiceStatus('Got it. Working out what you said…', 'live');
    else if (speaking) setVoiceStatus(`Robi is talking. ${sayStop} to interrupt.`, 'live');
    else if (voiceError) setVoiceStatus(voiceError, 'error');
    else if (isBusy && voiceLive) setVoiceStatus(`Working on it… ${sayStop} to cancel.`, 'live');
    else if (voiceLive) setVoiceStatus(`${notice}Voice chat is on. I’ll listen again in a moment.`, 'live');
    else if (voiceNotice) setVoiceStatus(voiceNotice);
    else setVoiceStatus(idleVoiceHint());
    syncSend();
    syncInterrupt({ listening, speaking, transcribing });
    syncWake();
    syncWakeUi();
  }

  // ---------- Interrupting: "stop" while Robi talks ----------
  /**
   * The interrupt listener runs only while Robi talks (or, in a voice
   * conversation, works on an answer), where the mic is allowed and the
   * browser can listen alongside his voice. Never while the chat's own mic is open.
   */
  function interruptWanted({
    listening = voice.listening,
    speaking = voice.speaking,
    transcribing = voice.transcribing,
  } = {}) {
    if (!interrupt || listening || transcribing || leaving || pageHidden() || micState === 'denied') return false;
    if (!voiceLive && !wakeOn) return false;
    // A reply queued to be said counts as talking: the ear stays open while the
    // voice gets going, rather than closing and missing the first "stop".
    return speaking || isTalking() || (isBusy && voiceLive);
  }

  function syncInterrupt(state) {
    if (!interrupt) return;
    clearTimeout(interruptStopTimer);
    if (interruptWanted(state)) {
      interrupt.start();
    } else if (state?.listening || state?.transcribing) {
      // The chat's mic needs the microphone now: one recogniser at a time.
      interrupt.stop();
    } else {
      // Between two sentences or replies the voice stops for a moment: don't drop the ear for that.
      interruptStopTimer = setTimeout(() => {
        if (!interruptWanted()) interrupt.stop();
      }, 200);
    }
  }

  /** Something was heard over Robi: a control ("stop"), or a new question for him. */
  function onInterrupt(command) {
    if (command.kind === 'ask') {
      stopSpeech();
      cancelTurn({ note: false });
      sendHeard(command.text);
      return;
    }
    runControl(command, { source: 'interrupt' });
  }

  // ---------- Hands-free: "Hi Robi" ----------
  const chatIsQuiet = () =>
    !isBusy && !leaving && !sendingHeard && !voice.listening && !voice.speaking && !voice.transcribing;
  const pageHidden = () => document.visibilityState === 'hidden';

  /**
   * Starts or ends the continuous voice conversation. While it is on, the
   * chat's own mic does the listening (the "Hi Robi" listener waits), and it
   * survives closing the panel and moving to another page.
   */
  function setVoiceLive(on) {
    const next = !!on && ioMode === 'voice' && speechSupport.stt;
    if (next === voiceLive) return;
    voiceLive = next;
    writeVoiceLive(next);
    liveFailures = 0;
    missStreak = 0;
    liveRearmMs = LIVE_REARM_MS;
    liveListenAt = 0;
    clearTimeout(liveRearmTimer);
    if (!next) voice.cancelListening();
    // A new conversation starts with a clean line in the card.
    if (next) setCaption('', '');
    syncVoiceUi();
    liveListeners.forEach((fn) => fn(voiceLive));
  }

  /**
   * Staff mode on a page that shows Robi itself (the dashboard's Today card,
   * where the launcher is hidden): called by name, he answers in that card and
   * the chat stays closed. Everywhere else, for everyone, the chat opens, as
   * on the front desk.
   */
  const answersInPlace = () => mode?.key === 'staff' && launcherHidden && !docked;

  /** Sets the line a page's own Robi card shows ('' clears it). */
  function setCaption(who, text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    const next = clean ? { who: who === 'user' ? 'user' : 'bot', text: clean } : null;
    if (next?.who === caption?.who && next?.text === caption?.text) return;
    caption = next;
    captionListeners.forEach((fn) => fn(caption));
  }

  /** What has been said of `spoken` once `fraction` of it is out, to the end of the word being said. */
  function spokenSoFar(spoken, fraction) {
    const text = String(spoken || '');
    const at = Math.round(Math.max(0, Math.min(1, Number(fraction) || 0)) * text.length);
    if (at >= text.length) return text;
    const end = text.indexOf(' ', at);
    return end < 0 ? text : text.slice(0, end);
  }

  /**
   * In a voice conversation, opens the mic again once the chat is quiet and
   * anything queued to be said has been said. Nothing said? It just listens
   * again. A mic that keeps closing straight away is retried more slowly.
   */
  function rearmLive() {
    clearTimeout(liveRearmTimer);
    if (!voiceLive || !chatIsQuiet() || pageHidden()) return;
    if (liveListenAt) {
      const quick = Date.now() - liveListenAt < 1500;
      liveRearmMs = quick ? Math.min(liveRearmMs * 2, LIVE_MAX_REARM_MS) : LIVE_REARM_MS;
      liveListenAt = 0;
    }
    const chain = speechChain;
    liveRearmTimer = setTimeout(() => {
      chain.then(() => {
        if (chain !== speechChain) {
          rearmLive();
          return;
        }
        if (!voiceLive || ioMode !== 'voice' || !chatIsQuiet() || pageHidden()) return;
        liveListenAt = Date.now();
        // A tidy-up message from the last turn gives way to the live mic.
        voiceError = '';
        interrupt?.stop();
        voice.listen({ quietIfSilent: true });
      });
    }, liveRearmMs);
  }

  /**
   * The background listener runs only while hands-free is on and the chat is
   * quiet: never while Robi talks (he would hear himself) or while the
   * chat's own mic is open (one recogniser at a time). In a voice
   * conversation it waits, and the chat's mic opens again instead.
   */
  function syncWake() {
    clearTimeout(wakeRearmTimer);
    if (voiceLive) {
      wake?.pause();
      rearmLive();
      return;
    }
    clearTimeout(liveRearmTimer);
    if (!wake) return;
    if (!wakeOn) {
      wake.stop();
      return;
    }
    if (!wake.enabled) {
      wake.pause();
      wake.start();
    }
    if (!chatIsQuiet()) {
      wake.pause();
      return;
    }
    // Listen again a moment after any queued speech has finished.
    const chain = speechChain;
    wakeRearmTimer = setTimeout(() => {
      chain.then(() => {
        if (chain !== speechChain) syncWake();
        else if (wakeOn && chatIsQuiet()) wake.resume();
      });
    }, 600);
  }

  /** What the launcher's callout says under "Ask Robi". */
  function fabSubCopy() {
    if (voiceLive) {
      if (currentVoice === 'speaking') return 'Talking';
      if (currentVoice === 'listening') return 'Listening';
      return isBusy ? 'Thinking' : 'Voice chat on';
    }
    return wakeOn ? 'Say “Hi Robi”' : mode?.copy.fabSub || '';
  }

  function syncWakeUi() {
    fab.classList.toggle('is-wake', wakeOn);
    if (mode) fabSubText.textContent = fabSubCopy();
  }

  function setWakeOn(on) {
    if (on && !wakeSupported()) return;
    wakeOn = on;
    syncWakeUi();
    syncWake();
  }

  /**
   * "Hi Robi" was said: open the chat and answer out loud, as on the front
   * desk. On the dashboard's Today view he answers in his card instead (answersInPlace).
   */
  async function answerCall(text) {
    if (!mode || isBusy || leaving) {
      syncWake();
      return;
    }
    if (!docked && !isOpen() && !answersInPlace()) {
      pokeAvatar(fabMark);
      setOpen(true);
    }
    if (ioMode !== 'voice') setIoMode('voice');
    // Called by name: the conversation stays open from here on, listening
    // again after every answer, until the person ends it.
    setVoiceLive(true);
    await handleUserPrompt(text);
  }

  function syncMuteUi() {
    muteBtn.textContent = '';
    muteBtn.append(createIcon(muted ? 'speakerOff' : 'speaker', 16));
    muteBtn.setAttribute('aria-pressed', String(muted));
    muteBtn.setAttribute('aria-label', muted ? 'Unmute Robi’s voice' : 'Mute Robi’s voice');
    muteBtn.title = muted ? 'Unmute voice' : 'Mute voice';
    muteBtn.disabled = !speechSupport.tts;
  }

  /**
   * Dentist names the mic got wrong ("dr kasal me") get their real spelling
   * ("Dr. Casalme") before the message is sent. Never holds a message up:
   * without the clinic list it goes as heard.
   */
  async function spellHeardNames(text) {
    try {
      const data = await Promise.race([getClinicData(), new Promise((r) => setTimeout(() => r(null), 1500))]);
      return correctDentistNames(text, data?.dentists || []);
    } catch {
      return text;
    }
  }

  const voice = createVoiceIO({
    server: {
      transcribe: (blob, mimeType) =>
        transcribeSpeech(blob, mimeType, { lang: listeningLang(document.documentElement.lang) }),
      // No `synthesize`: Robi always speaks in the browser's Jarvis voice, never server audio.
    },
    onInterim(text) {
      if (voice.listening || !text) input.value = text;
      if (voice.listening && text) setCaption('user', text);
      syncSend();
    },
    onFinal(text) {
      input.value = '';
      liveFailures = 0;
      missStreak = 0;
      sendHeard(text);
    },
    onNothingHeard: () => sayNotCaught(),
    onState: (state) => syncVoiceUi(state),
    onError(message) {
      voiceError = message;
      // A voice conversation rides out the odd hiccup, but not a blocked mic
      // or a speech service that keeps failing: then it ends and says why.
      const blocked = micState === 'denied' || /access is blocked|isn’t allowed|isn’t supported/.test(message);
      if (voiceLive && (blocked || ++liveFailures >= MAX_LIVE_FAILURES)) {
        setVoiceLive(false);
        return;
      }
      syncVoiceUi();
    },
  });

  /**
   * The mic closed with nothing usable: Robi says so out loud as well as in
   * the chat, because people often close the panel and only listen. A voice
   * conversation then listens again once he has said it. A room that keeps
   * making noise he can't make out isn't answered every time: after a couple
   * in a row he just keeps listening.
   */
  function sayNotCaught() {
    if (leaving || !mode) return;
    input.value = '';
    voiceError = '';
    missStreak += 1;
    if (missStreak > MAX_SPOKEN_MISSES) {
      syncVoiceUi();
      return;
    }
    addMessage('bot', NOT_CAUGHT_LINE, null, { quiet: true, record: false });
    if (speechSupport.tts && !muted) speakReply(NOT_CAUGHT_LINE, { force: true });
    syncVoiceUi();
  }

  /** Sends what the person said: dentist names spelled right first ("dr kasal me" is Dr. Casalme). */
  async function sendHeard(text) {
    // "Hi Robi" and "stop" name no dentist: act on them without waiting for clinic data.
    const control = parseControlCommand(text);
    if (isCallToRobi(text) || (control && controlApplies(control))) {
      handleUserPrompt(text, { heard: true });
      return;
    }
    // Held "busy" while names are checked, so a live mic doesn't reopen in between.
    sendingHeard = true;
    let spelled = text;
    try {
      spelled = await spellHeardNames(text);
    } finally {
      sendingHeard = false;
    }
    handleUserPrompt(spelled, { heard: true });
  }

  wake = createWakeListener({
    onWake: (text) => answerCall(text),
    // Mic blocked or the speech service is down: hands-free quietly stays off.
    onBlocked: () => setWakeOn(false),
  });

  interrupt = interruptSupported()
    ? createInterruptListener({
        lang: listeningLang(document.documentElement.lang),
        getSpoken: () => ({ all: recentSpeech, now: speakingNow }),
        onCommand: (command) => onInterrupt(command),
      })
    : null;

  /** Stops anything being said now or queued to be said next. */
  function stopSpeech() {
    speechGen += 1;
    speechChain = Promise.resolve();
    voice.stopSpeaking();
    revealPendingReplies();
  }

  /** True while Robi is saying something, or has something queued to say. */
  const isTalking = () => voice.speaking || pendingReveals.size > 0;

  function silenceVoice() {
    voice.cancelListening();
    stopSpeech();
  }

  /** True when a new bot reply will be read aloud. */
  const willSpeak = () => speechSupport.tts && ioMode === 'voice' && !muted;

  /**
   * Reads a reply aloud in voice mode. Replies queue so none cut another off.
   * `onStart` runs when the voice actually starts (or speaking is skipped),
   * `onProgress(fraction, spoken)` as it gets through the spoken text, and `onEnd` once it
   * has finished, been stopped or failed.
   */
  function speakReply(text, { force = false, onStart = null, onProgress = null, onEnd = null } = {}) {
    if (!speechSupport.tts || !text || (!force && !willSpeak())) {
      onStart?.();
      onEnd?.();
      return;
    }
    const gen = speechGen;
    const maxChars = mode?.key === 'staff' ? 900 : 600;
    const speakable = toSpeakable(text, maxChars);
    // Kept for the interrupt listener: Robi's own words coming back are not the person.
    recentSpeech = `${recentSpeech} ${speakable}`.slice(-1500);
    // The card's line keeps up with the voice, word by word.
    let captioned = false;
    const progress = (fraction, spoken) => {
      if (gen === speechGen) speakingNow = speechAround(spoken, fraction);
      captioned = true;
      setCaption('bot', spokenSoFar(spoken, fraction));
      onProgress?.(fraction, spoken);
    };
    speechChain = speechChain
      .then(() => {
        if (gen !== speechGen) return null;
        // A live mic never stays open while Robi talks: it would hear him.
        if (voice.listening) voice.cancelListening();
        speakingNow = speechAround(speakable, 0);
        return voice.speak(text, voiceStyle(), { onStart, onProgress: progress, maxChars });
      })
      .catch(() => null)
      .finally(() => {
        // No word timings (or no voice after all): the whole line at once.
        if (!captioned && gen === speechGen) setCaption('bot', speakable);
        onStart?.();
        onEnd?.();
      });
  }

  // Spoken replies still being revealed. All shown in full when speech stops.
  const pendingReveals = new Set();
  // The voice starts within ~2.5 s (the device's voice takes over when the
  // server's is slow); a reply never waits longer than this for it.
  const REVEAL_TIMEOUT_MS = 5000;

  /**
   * In voice mode a reply is written out as Robi says it: the typing
   * dots stay up until the voice actually starts, then the words appear in
   * step with it (word by word where the voice reports words, otherwise
   * sentence by sentence or with the clip's playback), and the full reply,
   * cards and buttons included, is there once the voice ends. A voice that
   * hasn't started within a few seconds never hides the answer.
   */
  function revealAsSpoken(turn, bubble) {
    turn.hidden = true;
    const typing = showTypingIndicator();
    messages.insertBefore(typing, turn);
    const words = prepareWordReveal(bubble, { onGrow: scrollToEnd });
    let started = false;

    const start = () => {
      if (started) return;
      started = true;
      clearTimeout(timer);
      typing.remove();
      turn.hidden = false;
      scrollToEnd();
    };
    const finish = () => {
      if (!pendingReveals.has(finish)) return;
      pendingReveals.delete(finish);
      start();
      words.finish();
      turn.querySelector('.dq-confirm .btn, .dq-plan .btn')?.focus({ preventScroll: true });
      // Nothing left to say: the "stop" listener can let go of the mic.
      syncInterrupt();
    };
    const progress = (fraction, spoken) => {
      if (!started) start();
      words.progress(fraction, spoken);
    };

    pendingReveals.add(finish);
    const timer = setTimeout(finish, REVEAL_TIMEOUT_MS);
    return { onStart: start, onProgress: progress, onEnd: finish };
  }

  function revealPendingReplies() {
    [...pendingReveals].forEach((reveal) => reveal());
  }

  function setIoMode(next, { greet = false } = {}) {
    const wanted = next === 'voice' && (speechSupport.stt || speechSupport.tts) ? 'voice' : 'text';
    if (wanted !== ioMode) silenceVoice();
    ioMode = wanted;
    // Switching to Text is one of the ways the person ends a voice conversation.
    if (ioMode === 'text') setVoiceLive(false);
    voiceError = '';
    panel.dataset.io = ioMode;
    textOption.setAttribute('aria-checked', String(ioMode === 'text'));
    voiceOption.setAttribute('aria-checked', String(ioMode === 'voice'));
    textOption.tabIndex = ioMode === 'text' ? 0 : -1;
    voiceOption.tabIndex = ioMode === 'voice' ? 0 : -1;
    if (mode) input.placeholder = ioMode === 'voice' ? mode.copy.voicePlaceholder : mode.copy.placeholder;
    saveIoPrefs({ mode: ioMode, muted });
    syncVoiceUi();
    if (greet && ioMode === 'voice' && mode?.copy.voiceGreeting) speakReply(mode.copy.voiceGreeting);
  }

  // ---------- Robi's mood and voice ----------
  function syncStatus() {
    statusText.data =
      VOICE_LABELS[currentVoice] ||
      liveToolLabel ||
      MOOD_LABELS[currentMood] ||
      MOOD_LABELS.idle;
    status.dataset.mood = currentMood || 'idle';
    status.dataset.voice = currentVoice;
  }

  function setLiveToolStatus(label = '') {
    liveToolLabel = String(label || '').trim();
    if (activeTypingRow?._labelEl) {
      activeTypingRow._labelEl.textContent = liveToolLabel;
      activeTypingRow._labelEl.hidden = !liveToolLabel;
    }
    if (liveToolLabel && currentMood === 'thinking') {
      setMood('working');
    }
    syncStatus();
  }

  /**
   * Sets the mood on every live avatar (header and launcher orbs, staff
   * trigger) and the status label. A celebration settles back to idle by itself.
   */
  function setMood(
    mood,
    { autoSettleMs = mood === 'celebrating' ? CELEBRATE_SETTLE_MS : mood === 'alert' ? ALERT_SETTLE_MS : 0 } = {}
  ) {
    const safe = ROBI_MOODS.includes(mood) ? mood : 'idle';
    clearTimeout(settleTimer);
    // One-shot moods replay for listeners that redraw (the staff trigger).
    const replay = safe === 'celebrating' || safe === 'alert';
    if (safe !== currentMood || replay) {
      currentMood = safe;
      // The orbs are drawn once; mood only changes how fast their light turns.
      headAvatar.dataset.mood = safe;
      fabMark.dataset.mood = safe;
      moodListeners.forEach((fn) => fn(safe));
    }
    syncStatus();
    if (autoSettleMs > 0) {
      settleTimer = setTimeout(() => {
        if (currentMood === safe) setMood('idle');
      }, autoSettleMs);
    }
  }

  /** 'listening' | 'speaking' | '': set on each orb's slot, so nothing redraws mid-word. */
  function setVoiceState(next) {
    if (next !== currentVoice) {
      currentVoice = next;
      panel.dataset.voice = next;
      setAvatarVoiceState(headAvatar, next);
      setAvatarVoiceState(fabMark, next);
      voiceListeners.forEach((fn) => fn(next));
    }
    syncStatus();
  }

  // ---------- Messages ----------
  function clearPriorSuggestions() {
    for (const old of messages.querySelectorAll('.dq-suggestions')) {
      old.remove();
    }
  }

  function renderSuggestions(hostBubble, suggestions) {
    if (!Array.isArray(suggestions) || !suggestions.length) return;
    clearPriorSuggestions();
    const wrap = node('div', 'dq-suggestions');
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', 'Suggested follow-up questions');
    suggestions.slice(0, 3).forEach((item) => {
      if (!item?.label || !item?.prompt) return;
      const chip = node('button', 'dq-suggestion', item.label);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        wrap.remove();
        handleUserPrompt(item.prompt);
      });
      wrap.append(chip);
    });
    if (wrap.childElementCount) hostBubble.append(wrap);
  }

  function beginStreamBubble() {
    if (activeStreamTurn) return activeStreamTurn;
    activeTypingRow?.remove();
    activeTypingRow = null;
    const turn = node('div', 'dq-turn dq-turn--bot');
    if (messages.lastElementChild?.classList?.contains('dq-turn--bot')) {
      turn.classList.add('dq-turn--grouped');
    }
    const avatar = node('span', 'dq-turn-avatar dq-orb-mark');
    avatar.setAttribute('aria-hidden', 'true');
    avatar.append(createToothOrb(document, { static: true }));
    const bubble = node('div', 'dq-bubble dq-bubble--bot dq-streaming');
    const textHost = node('div', 'dq-stream-body');
    bubble.append(textHost);
    turn.append(avatar, bubble);
    messages.append(turn);

    let accumulated = '';
    let rafId = 0;
    const flush = () => {
      rafId = 0;
      textHost.textContent = '';
      if (accumulated) renderReply(textHost, accumulated);
      scrollToEnd('auto');
    };

    activeStreamTurn = {
      turn,
      bubble,
      textHost,
      push(chunk) {
        accumulated += chunk;
        if (!rafId && typeof requestAnimationFrame === 'function') {
          rafId = requestAnimationFrame(flush);
        } else if (!rafId) {
          flush();
        }
      },
      discard() {
        if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
        turn.remove();
        if (activeStreamTurn?.turn === turn) activeStreamTurn = null;
      },
      finalize(finalText) {
        if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
        bubble.classList.remove('dq-streaming');
        bubble.textContent = '';
        if (finalText) renderReply(bubble, finalText);
        activeStreamTurn = null;
        return { turn, bubble };
      },
    };
    return activeStreamTurn;
  }

  /**
   * `quiet`: shown but never read aloud (restored history, page-move notes).
   * `record`: false keeps a passing note out of what is carried to the next page.
   */
  function addMessage(who, text, decorate = null, { suggestions = null, quiet = false, record = true } = {}) {
    if (who === 'user') clearPriorSuggestions();
    if (record && text) {
      context.transcript.push({ who, text: String(text).slice(0, 2000) });
      if (context.transcript.length > MAX_CARRIED_MESSAGES) context.transcript.shift();
    }

    // If tokens were already streaming live into a bot bubble, finalize it in place.
    if (who === 'bot' && activeStreamTurn && !willSpeak()) {
      const { bubble } = activeStreamTurn.finalize(text);
      if (typeof decorate === 'function') decorate(bubble);
      const spoken = speechOverride || text;
      speechOverride = null;
      if (record && spoken) lastBotSpeech = spoken;
      if (speechSupport.tts && spoken) {
        const tools = node('div', 'dq-bubble-tools');
        const replay = node('button', 'dq-replay');
        replay.type = 'button';
        replay.setAttribute('aria-label', 'Play this reply aloud');
        replay.append(createIcon('speaker', 14), node('span', '', 'Play'));
        replay.addEventListener('click', () => {
          stopSpeech();
          speakReply(spoken, { force: true });
        });
        tools.append(replay);
        bubble.append(tools);
      }
      renderSuggestions(bubble, suggestions);
      scrollToEnd();
      if (text) setCaption('bot', toSpeakable(text));
      return bubble;
    }
    if (activeStreamTurn) activeStreamTurn.discard();

    const turn = node('div', `dq-turn dq-turn--${who}`);
    if (who === 'bot' && messages.lastElementChild?.classList?.contains('dq-turn--bot')) {
      turn.classList.add('dq-turn--grouped');
    }
    if (who === 'bot') {
      // History stays still: each past reply carries an orb that never moves.
      const avatar = node('span', 'dq-turn-avatar dq-orb-mark');
      avatar.setAttribute('aria-hidden', 'true');
      avatar.append(createToothOrb(document, { static: true }));
      turn.append(avatar);
    }
    // Replies carry light Markdown (**bold**, bullets); show it formatted,
    // not as raw asterisks. What the user typed stays exactly as typed.
    const bubble = node('div', `dq-bubble dq-bubble--${who}`, who === 'bot' ? null : text);
    if (who === 'bot' && text) renderReply(bubble, text);
    if (typeof decorate === 'function') decorate(bubble);
    turn.append(bubble);

    if (who === 'bot') {
      // The server's speakable copy belongs to the first reply after its call.
      const spoken = speechOverride || text;
      speechOverride = null;
      if (record && spoken) lastBotSpeech = spoken;
      if (speechSupport.tts && spoken) {
        const tools = node('div', 'dq-bubble-tools');
        const replay = node('button', 'dq-replay');
        replay.type = 'button';
        replay.setAttribute('aria-label', 'Play this reply aloud');
        replay.append(createIcon('speaker', 14), node('span', '', 'Play'));
        replay.addEventListener('click', () => {
          stopSpeech();
          speakReply(spoken, { force: true });
        });
        tools.append(replay);
        bubble.append(tools);
      }
      renderSuggestions(bubble, suggestions);
      if (!quiet && willSpeak() && spoken) {
        messages.append(turn);
        speakReply(spoken, revealAsSpoken(turn, bubble));
        return bubble;
      }
      // Not read aloud: the card shows it whole.
      if (text) setCaption('bot', toSpeakable(text));
    }

    messages.append(turn);
    scrollToEnd();
    return bubble;
  }

  /** Robi, thinking, beside the typing dots and live tool status. Returns the row to remove. */
  function showTypingIndicator() {
    const row = node('div', 'dq-typing-row');
    row.setAttribute('role', 'status');
    row.setAttribute('aria-label', 'Robi is thinking');
    // Thinking: this orb's light runs fast until the reply arrives.
    const avatar = node('span', 'dq-turn-avatar dq-orb-mark');
    avatar.setAttribute('aria-hidden', 'true');
    avatar.dataset.mood = 'thinking';
    avatar.append(createToothOrb(document));
    const typing = node('div', 'dq-typing');
    typing.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) typing.append(node('span', 'dq-typing-dot'));
    const labelEl = node('span', 'dq-typing-label');
    labelEl.hidden = !liveToolLabel;
    if (liveToolLabel) labelEl.textContent = liveToolLabel;
    row._labelEl = labelEl;
    row.append(avatar, typing, labelEl);
    messages.append(row);
    scrollToEnd();
    return row;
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
    const hero = node('div', 'dq-welcome-hero');
    const mark = node('span', 'dq-welcome-mark');
    mark.setAttribute('aria-hidden', 'true');
    mark.classList.add('dq-orb-mark');
    mark.append(createToothOrb(document));
    mark.addEventListener('click', () => pokeAvatar(mark));
    const copy = node('div', 'dq-welcome-copy');
    copy.append(
      node('p', 'dq-welcome-title', mode.copy.welcomeTitle),
      node('p', 'dq-welcome-text', mode.copy.welcomeText)
    );
    hero.append(mark, copy);
    const starters = node('div', 'dq-starters');
    mode.getStarters({ role, path: location.pathname }).forEach((s) => starters.append(createStarterButton(s)));
    welcomeEl.append(hero, starters, node('p', 'dq-welcome-note', mode.copy.welcomeNote));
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
    fabSubText.textContent = fabSubCopy();
    fab.setAttribute('aria-label', `Ask Robi, ${copy.subtitle}`);
    headSub.textContent = copy.subtitle;
    input.placeholder = ioMode === 'voice' ? copy.voicePlaceholder : copy.placeholder;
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
    // An answer still on its way belongs to the old conversation: drop it.
    cancelTurn({ note: false });
    silenceVoice();
    voiceError = '';
    speechOverride = null;
    context = { conversationId: null, history: [], transcript: [] };
    consent = null;
    isBusy = false;
    setMood('idle');
    renderWelcome();
    // A voice conversation carries on into the new chat.
    syncVoiceUi();
    scrollToEnd('auto');
  }

  function applyRole(nextRole, { announce = false } = {}) {
    // An admin on the public website gets the front desk, like any visitor;
    // the staff copilot is on the dashboard pages.
    const nextFrontDesk = nextRole === 'admin' && !isStaffPage(currentPageKey(), location.pathname);
    if (nextRole === role && nextFrontDesk === frontDesk && mode) return;
    const hadConversation = context.history.length > 0;
    const signedOut = Boolean(mode) && role !== 'guest' && nextRole === 'guest';
    // The answer this switch cuts off (0 when none, or the person had already stopped it).
    roleSwitchTurn = activeTurn;
    role = nextRole;
    frontDesk = nextFrontDesk;
    mode = role === 'admin' && !frontDesk ? createStaffMode(ui) : createPatientMode(ui);
    renderModeChrome();
    startConversation();
    syncVoiceUi();
    if (announce && hadConversation && welcomeEl) {
      const notice = node(
        'p',
        'dq-welcome-note',
        signedOut ? 'You’ve been signed out, so this is a fresh conversation. ' : 'Your account changed, so this is a fresh conversation.'
      );
      if (signedOut) {
        const signIn = node('a', null, 'Sign in again');
        signIn.href = signInHref();
        notice.append(signIn);
      }
      notice.setAttribute('role', 'status');
      welcomeEl.prepend(notice);
    }
  }

  async function syncRole(opts) {
    applyRole(await resolveClientRole(), opts);
  }

  // ---------- Reading the screen and moving around the site ----------
  const currentPageKey = () => pageKeyFromPath(location.pathname);
  const currentView = () => (currentPageKey() === 'admin' ? location.hash.slice(1) || 'overview' : '');
  const findHeading = (query) => findHeadingOnPage(query, { exclude: panel });
  const scrollBehavior = () => (prefersReducedMotion() ? 'auto' : 'smooth');

  /** A signed-in admin on a staff page: Robi's hands work from what is on the screen. */
  const onStaffPage = () => role === 'admin' && isStaffPage(currentPageKey(), location.pathname);

  /**
   * What the person sees right now (never what they typed into a form), and
   * what Robi can press. On the staff pages, the whole view, scrolled or not:
   * every row of a table, every button.
   */
  function readScreen() {
    const whole = onStaffPage();
    return {
      ...scanScreen({ exclude: panel, role, view: currentView(), whole }),
      controls: describeControls({ exclude: panel, whole }),
      // Every card on the staff view with all its numbers: chart rows, legends, totals.
      cards: whole ? describeCards(readDashboardCards({ exclude: panel })) : '',
    };
  }

  /** The cards on the staff view that is open, read as data (none off the staff pages). */
  const readCards = () => (onStaffPage() ? readDashboardCards({ exclude: panel }) : []);

  function say(text) {
    addMessage('bot', text);
    return text;
  }

  /**
   * Robi has just asked "Shall I go ahead?" about a change: the person's next
   * message, if it is a yes or a no, answers it. Returns a function that takes
   * the question back (the change was tapped through, or is gone).
   */
  function askConsent(ask) {
    consent = ask;
    return () => {
      if (consent === ask) consent = null;
    };
  }

  function scrollPage(to) {
    const behavior = scrollBehavior();
    if (to === 'top') window.scrollTo({ top: 0, behavior });
    else if (to === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior });
    else window.scrollBy({ top: Math.round(window.innerHeight * 0.8) * (to === 'up' ? -1 : 1), behavior });
  }

  /**
   * Brings a section of this page into view (or selects a portal tab).
   * Returns { kind, label }, or null when this page doesn't have it.
   */
  async function showSection(section) {
    if (!section) return null;
    if (section.tab) {
      const tab = document.getElementById(section.tab);
      if (!tab || !tab.getClientRects().length) return null;
      // The portal wires its tabs once the account loads: retry briefly until one takes.
      for (let i = 0; i < 10 && tab.getAttribute('aria-selected') !== 'true'; i++) {
        tab.click();
        if (tab.getAttribute('aria-selected') !== 'true') await wait(200);
      }
      tab.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
      return { kind: 'tab', label: tab.textContent.replace(/\s+/g, ' ').trim() };
    }
    const el = locateSection(section, { exclude: panel });
    if (!el) return null;
    scrollTargetFor(el, { viewport: window.innerHeight }).scrollIntoView({ block: 'start', behavior: scrollBehavior() });
    return { kind: 'section', label: sectionLabel(el) || section.query || 'that section' };
  }

  /**
   * Says "Opening …", hands the conversation to the next page, then goes
   * there: his light spreads out from him over the page first, and the next
   * page opens under it (robi-page-move.js).
   */
  function leave(target, departure, go) {
    leaving = true;
    syncSend();
    addMessage('bot', departure, null, { quiet: true, record: false });
    saveCarryOver({
      role,
      frontDesk,
      conversationId: context.conversationId,
      history: context.history.slice(-MAX_HISTORY_TURNS),
      transcript: context.transcript.slice(-MAX_CARRIED_MESSAGES),
      target,
    });
    const coverMs = coverPage({
      from: robiSpot(),
      chat: !docked && !panel.hidden ? panel.getBoundingClientRect() : null,
      label: departure,
    });
    setTimeout(() => {
      try {
        go();
        watchDeparture();
      } catch {
        leaving = false;
        uncoverPage();
        syncSend();
      }
    }, Math.max(NAV_DELAY_MS, coverMs));
    return departure;
  }

  /** Where Robi is on screen: his face in the chat's header, or the launcher. */
  function robiSpot() {
    for (const el of [headAvatar, fabMark]) {
      const box = el.getBoundingClientRect();
      if (box.width && box.height) return box;
    }
    return null;
  }

  const pageUrl = (path) => new URL(path, document.baseURI).href;

  // ---------- Using the page for the person ----------
  /** The clinic's dentists (cached), for dentist names; never holds an action up for long. */
  async function clinicDentists() {
    const data = await Promise.race([getClinicData(), wait(1500).then(() => null)]).catch(() => null);
    return Array.isArray(data?.dentists) ? data.dentists : [];
  }

  const siteEnv = (extra = {}) => ({
    doc: document,
    win: window,
    exclude: panel,
    behavior: scrollBehavior(),
    pageKey: currentPageKey(),
    role,
    getDentists: clinicDentists,
    staff: onStaffPage(),
    showView: typeof workspace.onNavigate === 'function' ? (view) => workspace.onNavigate(view) : null,
    ...extra,
  });

  /**
   * A window Robi opened (a treatment's details, a photo) sits over the
   * whole page, chat included: the chat steps aside while it is open and
   * comes back when it closes. A voice conversation carries on meanwhile.
   */
  function stepAsideFor(dialog) {
    if (!dialog || docked || panel.hidden) return;
    panel.hidden = true;
    fab.setAttribute('aria-expanded', 'false');
    const comeBack = () => {
      if (!docked && panel.hidden) setOpen(true);
    };
    if (dialog.tagName === 'DIALOG') {
      dialog.addEventListener('close', comeBack, { once: true });
      return;
    }
    // A slide-over (the staff forms) has no close event: watch for it to go.
    const watch = setInterval(() => {
      if (openDialogEl(document, panel) === dialog) return;
      clearInterval(watch);
      comeBack();
    }, 300);
  }

  /**
   * Does something on the page for the person ("open the braces details").
   * Goes to the page it belongs on first when needed, and picks it up there.
   * Returns what Robi said. `announce: false` says only a failure (the
   * assistant's reply already said what is happening).
   */
  async function performSiteAction(action, { announce = true } = {}) {
    // "Close it" with no window open means the chat itself (a voice conversation carries on).
    if (action?.action === 'close' && !docked && !openDialogEl(document, panel)) {
      const text = voiceLive ? 'Okay. I’m still listening.' : 'Okay. Tap me or say “Hi Robi” when you need me.';
      addMessage('bot', text, null, { quiet: !voiceLive, record: false });
      setOpen(false);
      return text;
    }
    return settleSiteAction(await runSiteAction(action, siteEnv()), action, { announce });
  }

  /** Carries out what runSiteAction() decided: a move, a link, a question first, or the words to say. */
  function settleSiteAction(result, action, { announce = true } = {}) {
    if (!result) return null;
    if (result.confirm) {
      // A button that changes the clinic's records: Robi says what it will do and
      // asks first. It is pressed only on the person's yes.
      setMood('awaiting_approval');
      // The page's own "Are you sure?" window may be open: the chat steps aside for it.
      if (result.dialog) stepAsideFor(result.dialog);
      const question = say(result.text);
      askConsent({
        approve: async () => {
          setMood('working');
          const pressed = await result.confirm();
          setMood('idle');
          return settleSiteAction(pressed, action);
        },
        cancel: () => {
          setMood('idle');
          result.onDecline?.();
          return say(result.declined || 'Okay, I won’t press it.');
        },
      });
      return question;
    }
    if (result.move) {
      const page = pageByKey(result.move.page);
      if (!page) return null;
      return leave({ kind: 'action', page: page.key, action }, `Opening ${pagePhrase(page)}…`, () =>
        location.assign(pageUrl(page.route))
      );
    }
    if (result.follow) {
      return leave({ kind: 'link' }, `Opening “${result.follow.label}”…`, () => location.assign(result.follow.href));
    }
    if (result.dialog) stepAsideFor(result.dialog);
    if (!result.ok) setMood('idle');
    return announce || !result.ok ? say(result.text) : result.text;
  }

  /**
   * Carries out a navigation command (from the person's words, or the
   * assistant's navigate tool). Returns what Robi said, or null.
   * `announce: false` moves without a message (the reply already said it).
   */
  async function navigateTo(command, { announce = true } = {}) {
    const tell = (text) => (announce ? say(text) : text);
    const here = currentPageKey();

    if (command?.kind === 'scroll') {
      scrollPage(command.to);
      return tell(SCROLL_REPLIES[command.to] || SCROLL_REPLIES.down);
    }
    if (command?.kind === 'back') {
      if (window.history.length <= 1) return tell('There’s no previous page to go back to in this tab.');
      return leave({ kind: 'back' }, 'Going back to the previous page…', () => window.history.back());
    }
    if (command?.kind === 'view') {
      const view = staffViewByKey(command.view);
      if (!view) return null;
      if (here === 'admin' && typeof workspace.onNavigate === 'function') {
        const already = currentView() === view.key;
        workspace.onNavigate(view.key);
        return tell(already ? `You’re already on the ${view.label} page.` : `You’re now on the ${view.label} page.`);
      }
      return leave(command, `Opening the ${view.label} page…`, () => location.assign(pageUrl(`${ROUTES.admin}#${view.key}`)));
    }

    const page = pageByKey(command?.page);
    if (!page) return null;
    if (page.key === here) {
      if (command.kind === 'section') {
        const shown = await showSection(command.section);
        if (shown) {
          return tell(shown.kind === 'tab' ? `You’re now on the “${shown.label}” tab.` : `You’re now at “${shown.label}”.`);
        }
        return tell(`I couldn’t find “${command.section?.query || 'that'}” on this page.`);
      }
      return tell(`You’re already on ${pagePhrase(page)}.`);
    }
    return leave(command, `Opening ${pagePhrase(page)}…`, () => location.assign(pageUrl(page.route)));
  }

  /** Where the person is after a move, in one or two exact sentences. */
  async function arrivalText(target) {
    const page = pageByKey(currentPageKey());
    if (target?.kind === 'back') {
      return page ? `You’re back on ${pagePhrase(page)}.` : 'You’re back on the previous page.';
    }
    if (target?.kind === 'view') {
      const view = staffViewByKey(currentView());
      return view ? `You’re now on the ${view.label} page.` : `You’re now on ${pagePhrase(page)}.`;
    }
    if (!page) return 'You’re now on the new page.';
    const wanted = pageByKey(target?.page);
    if (wanted && wanted.key !== page.key) {
      // The page sent them on (e.g. it needs a sign-in): say where they really are.
      return page.key === 'login'
        ? `Please log in to open ${pagePhrase(wanted)}. You’re now on the Log in page.`
        : `${capitalize(pagePhrase(wanted))} isn’t available right now, so you’re on ${pagePhrase(page)}.`;
    }
    // Let the page finish laying out (cards, maps) before scrolling to, or using, the part asked for.
    const settled = async () => {
      if (document.readyState !== 'complete') {
        await new Promise((resolve) => window.addEventListener('load', resolve, { once: true }));
      }
      await wait(250);
    };
    if (target?.kind === 'action') {
      // Moved here to do something ("open the braces details"): do it now.
      await settled();
      const result = await runSiteAction(target.action, siteEnv({ arrived: true }));
      if (result?.dialog) stepAsideFor(result.dialog);
      if (result?.text) return `You’re now on ${pagePhrase(page)}. ${result.text}`;
    }
    if (target?.kind === 'section') {
      await settled();
      const shown = await showSection(target.section);
      if (shown) {
        return shown.kind === 'tab'
          ? `You’re now on ${pagePhrase(page)}, on the “${shown.label}” tab.`
          : `You’re now on ${pagePhrase(page)}, at “${shown.label}”.`;
      }
    }
    const about = pageAbout(page, role);
    return `You’re now on ${pagePhrase(page)}.${about ? ` ${about}` : ''}`;
  }

  /** Picks the conversation up on the new page and says where the person is now. */
  async function arrive(carry) {
    leaving = false;
    // The same assistant on both pages: the dashboard's staff copilot and the
    // website's front desk are separate conversations, even for one admin.
    const sameRole = carry.role === role && Boolean(carry.frontDesk) === frontDesk;
    settleWelcome();
    if (sameRole) {
      // Rebuilt from the hand-over (a page restored by "back" still shows its old chat).
      context = {
        conversationId: typeof carry.conversationId === 'string' ? carry.conversationId : null,
        history: (Array.isArray(carry.history) ? carry.history : [])
          .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string')
          .slice(-MAX_HISTORY_TURNS),
        transcript: [],
      };
      messages.textContent = '';
      (Array.isArray(carry.transcript) ? carry.transcript : [])
        .slice(-MAX_CARRIED_MESSAGES)
        .forEach((m) => {
          if ((m?.who === 'user' || m?.who === 'bot') && typeof m.text === 'string' && m.text) {
            addMessage(m.who, m.text, null, { quiet: true });
          }
        });
    }
    setOpen(true);
    const text = await arrivalText(carry.target);
    addMessage('bot', text, null, { quiet: true });
    if (sameRole) context.history.push({ role: 'assistant', content: text });
    // In voice mode, say it too (a browser may hold speech back until the next tap).
    speakReply(text);
    syncSend();
  }

  /**
   * Navigation commands and questions about the screen itself, answered
   * here. Returns the reply, or null when the assistant should answer.
   */
  async function handleScreenRequest(text) {
    // "Hi Robi" is a hello, never a command: it must not press a button that says "Robi".
    if (isCallToRobi(text)) return null;
    // "Open the braces details", "show me the dentists", "close it": done on the page itself.
    // Staff pages: "adjust lidocaine", "show low stock", "search patients for maria".
    const action = parseSiteAction(text, {
      role,
      pageKey: currentPageKey(),
      openDialog: openDialogEl(document, panel)?.id || '',
      staffPage: onStaffPage(),
    });
    // A staff command in their own words: a filter menu's option first, the moves
    // ("go to stock") next, and a button on the screen only after those.
    const guess = action?.action === 'screen';
    if (action) {
      const reply = await performSiteAction(guess ? { ...action, step: 'option' } : action);
      if (reply) return reply;
    }
    const command = parseNavigationCommand(text, { role, pageKey: currentPageKey(), findHeading });
    if (command) {
      const reply = await navigateTo(command);
      if (reply) return reply;
    }
    if (guess) {
      const reply = await performSiteAction({ ...action, step: 'control' });
      if (reply) return reply;
    }
    // "Move to spotify": not a place on this site, and not Robi's job.
    const offSite = offSiteNavigationTarget(text, { role, pageKey: currentPageKey(), findHeading });
    if (offSite) {
      setMood('idle');
      return say(offSiteNavigationReply(offSite, { role: serverRole() }));
    }
    const answer = screenQuestionReply(text, readScreen(), { role });
    return answer ? say(answer) : null;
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
    /** 'voice' while the user talks to Robi and hears the replies. */
    get channel() {
      return ioMode;
    },
    send: (prompt) => handleUserPrompt(prompt),
    /** A compact scan of the person's screen, sent with each message as page context. */
    screenContext: () => formatScreenScan(readScreen(), { maxChars: onStaffPage() ? STAFF_SCAN_CHARS : 1500 }),
    /** The staff view's cards as data, so a question about one is answered from what is shown. */
    readCards,
    /** The name of the staff view that is open ("Analytics"), or ''. */
    staffViewLabel: () => (onStaffPage() ? staffViewByKey(currentView())?.label || '' : ''),
    /** The key of the staff view that is open ('analytics'), or ''. */
    staffView: () => (onStaffPage() ? currentView() : ''),
    /** Moves the person (a command from navigator / the assistant). Resolves to what was said. */
    navigate: (command, opts) => navigateTo(command, opts),
    /** Does something on the page for the person (an action from the assistant). Resolves to what was said. */
    act: (action, opts) => performSiteAction(action, opts),
    /** Robi just asked "Shall I go ahead?": the next yes or no runs `approve()` or `cancel()`. */
    askConsent,
    /**
     * For the answer being worked on now: a check that is false once the
     * person has stopped it (or moved on), so nothing from it is shown late.
     */
    turnGuard() {
      const turn = activeTurn;
      return () => turn === activeTurn;
    },
    /** Drops the server's spoken copy of its reply (the shown words are Robi's own instead). */
    dropSpeech() {
      speechOverride = null;
    },
    /** In voice mode, says these short words for the next reply instead of reading all of it. */
    speakAs(text) {
      speechOverride = text ? String(text) : null;
    },
    /** Calls the assistant with live SSE token streaming & tool status updates. */
    async call(payload = {}, path = '') {
      const canStreamText = !path && !payload.toolCall && !willSpeak();
      // Stopped while the answer was on its way: whatever comes back is dropped.
      const turn = activeTurn;
      const callRole = role;
      const stale = () => turn !== 0 && turn !== activeTurn;
      const res = await callRobi(
        { conversationId: context.conversationId, channel: ioMode, ...payload },
        {
          path,
          roleHint: serverRole(),
          asGuest: frontDesk,
          onStatus: (label) => {
            if (!stale()) setLiveToolStatus(label);
          },
          onDelta: canStreamText
            ? (chunk) => {
                if (stale()) return;
                setLiveToolStatus('');
                beginStreamBubble().push(chunk);
              }
            : null,
        }
      );
      // The sign-in ended (turned down, and it couldn't be renewed): Robi carries
      // on as the visitor's front desk, and a patient's question is asked again there.
      if (res.error?.code === SESSION_EXPIRED) {
        activeStreamTurn?.discard();
        await syncRole({ announce: true }).catch(() => {});
        if (role !== callRole) {
          const question = askedQuestion;
          if (callRole === 'patient' && turn && roleSwitchTurn === turn && question?.turn === turn) askAgainAsVisitor(question);
          return { ...res, roleChanged: true };
        }
      }
      if (stale()) {
        if (res.ok && res.data?.conversationId && !res.data.role) context.conversationId = res.data.conversationId;
        return { ok: false, status: 0, error: null, cancelled: true };
      }
      setLiveToolStatus('');
      if (res.ok) {
        speechOverride = typeof res.data.speech === 'string' && res.data.speech ? res.data.speech : null;
        if (res.data.conversationId) context.conversationId = res.data.conversationId;
        if (res.data.role && res.data.role !== serverRole()) {
          activeStreamTurn?.discard();
          applyRole(res.data.role, { announce: true });
          return { ...res, ok: false, roleChanged: true };
        }
        return res;
      }
      activeStreamTurn?.discard();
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
  /**
   * Stops the answer Robi is working on: the typing dots go, and whatever
   * comes back for it later is dropped. `note` leaves a short "stopped" line
   * in the chat. Returns false when there was nothing to stop.
   */
  function cancelTurn({ note = true } = {}) {
    if (!activeTurn) return false;
    activeTurn = 0;
    activeTypingRow?.remove();
    activeTypingRow = null;
    activeStreamTurn?.discard();
    setLiveToolStatus('');
    isBusy = false;
    speechOverride = null;
    messages.removeAttribute('aria-busy');
    // The question went unanswered: it isn't left hanging in what the assistant sees next time.
    if (context.history[context.history.length - 1]?.role === 'user') context.history.pop();
    setMood('idle');
    if (note) addMessage('bot', 'Okay, I’ve stopped.', null, { quiet: true, record: false });
    syncVoiceUi();
    return true;
  }

  /** Shows a short reply to a control in the chat (spoken when `speak`). */
  function controlReply(text, { speak = false } = {}) {
    addMessage('bot', text, null, { quiet: !speak, record: false });
  }

  /**
   * Robi's own controls ("stop", "mute", "say that again"), run at once.
   * `source`: 'message' (typed, or a whole spoken message) or 'interrupt'
   * (heard over Robi while he talks or works): an interruption leaves only a
   * note on the voice status line, not a chat message.
   */
  /** "Cancel" and "never mind" are controls only while there is something to stop. */
  const controlApplies = ({ kind }) => kind !== 'cancel' || isTalking() || isBusy;

  let noticeTimer = 0;
  function runControl({ kind }, { source = 'message' } = {}) {
    const fromMessage = source === 'message';
    const talking = isTalking();
    const busy = isBusy;
    const notice = (text) => {
      voiceNotice = text;
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        voiceNotice = '';
        syncVoiceUi();
      }, 5000);
      syncVoiceUi();
    };
    switch (kind) {
      case 'cancel':
      case 'stop': {
        if (talking || busy) {
          stopSpeech();
          cancelTurn({ note: busy });
          notice('Stopped.');
        } else if (voiceLive) {
          // Nothing to stop: in a voice conversation, "stop" ends the listening.
          setVoiceLive(false);
          if (fromMessage) controlReply('Okay, I’ve stopped listening. Tap the mic when you need me.');
        } else if (fromMessage) {
          controlReply('Okay.');
        }
        return;
      }
      case 'wait': {
        // Hold on: stop talking (the answer being worked on still comes).
        if (talking) stopSpeech();
        notice('Take your time.');
        if (fromMessage && !talking) controlReply('Take your time. I’m here when you’re ready.');
        return;
      }
      case 'end':
      case 'bye': {
        stopSpeech();
        cancelTurn({ note: false });
        const wasLive = voiceLive;
        setVoiceLive(false);
        voiceNotice = '';
        if (kind === 'bye') controlReply('Take care, and keep smiling!', { speak: true });
        else if (fromMessage || wasLive) controlReply('Voice chat ended. Tap the mic whenever you want to talk again.');
        syncVoiceUi();
        return;
      }
      case 'text': {
        cancelTurn({ note: false });
        setIoMode('text');
        controlReply('Switched to text. Type whenever you’re ready.');
        if (!isNarrow()) input.focus({ preventScroll: true });
        return;
      }
      case 'voice': {
        if (!speechSupport.stt && !speechSupport.tts) {
          controlReply('Voice isn’t supported in this browser, so we’ll keep to text.');
          return;
        }
        setIoMode('voice', { greet: false });
        setVoiceLive(true);
        controlReply('Voice is on. I’m listening.', { speak: true });
        return;
      }
      case 'mute': {
        muted = true;
        stopSpeech();
        saveIoPrefs({ mode: ioMode, muted });
        syncMuteUi();
        notice('Muted.');
        if (fromMessage) controlReply('Muted. My replies will show as text.');
        return;
      }
      case 'unmute': {
        muted = false;
        saveIoPrefs({ mode: ioMode, muted });
        syncMuteUi();
        voiceNotice = '';
        syncVoiceUi();
        controlReply(ioMode === 'voice' ? 'My voice is back on.' : 'Voice replies are on. Switch to Voice to hear me.', {
          speak: true,
        });
        return;
      }
      case 'repeat': {
        if (!lastBotSpeech) {
          controlReply('I haven’t said anything yet. What can I help you with?');
          return;
        }
        stopSpeech();
        if (speechSupport.tts && !muted) speakReply(lastBotSpeech, { force: true });
        else controlReply(lastBotSpeech);
        return;
      }
      case 'new_chat': {
        startConversation();
        if (!isNarrow()) input.focus({ preventScroll: true });
        return;
      }
      case 'minimize': {
        setOpen(false);
        return;
      }
      case 'open': {
        const wasOpen = docked || isOpen();
        setOpen(true);
        if (fromMessage) {
          controlReply(wasOpen ? 'The chat is open. What can I help you with?' : 'Here I am. What can I help you with?', {
            speak: true,
          });
        }
        return;
      }
    }
  }

  async function handleUserPrompt(text, { heard = false } = {}) {
    if (!mode) return;
    const clean = String(text || '').trim().slice(0, mode.copy.maxChars);
    if (!clean || leaving) return;
    // "Stop", "mute", "say that again": Robi's own controls, even while an answer is coming.
    const control = parseControlCommand(clean);
    if (control && controlApplies(control)) {
      input.value = '';
      settleWelcome();
      addMessage('user', clean, null, { record: false });
      setCaption('user', clean);
      runControl(control, { source: 'message' });
      syncSend();
      return;
    }
    if (isBusy) return;
    // "Yes" or "no" straight after "Shall I go ahead?" answers it. Anything else
    // lets the question go: a later "okay" never approves a change by accident.
    const ask = consent;
    consent = null;
    const decision = ask ? parseConsentReply(clean) : null;
    // "Approve it" later on, with a plan still waiting: Robi asks about it again.
    const reask = !ask && isExplicitApproval(clean) && typeof mode.reaskConsent === 'function';
    // A new question interrupts whatever Robi was saying.
    voice.cancelListening();
    stopSpeech();
    speechOverride = null;
    voiceError = '';
    voiceNotice = '';
    recentSpeech = '';
    speakingNow = '';
    liveToolLabel = '';
    isBusy = true;
    const turn = ++turnSeq;
    activeTurn = turn;
    askedQuestion = { turn, text: clean, heard };
    settleWelcome();
    input.value = '';
    syncSend();

    addMessage('user', clean);
    setCaption('user', clean);
    const history = context.history.slice(-MAX_HISTORY_TURNS);
    const activeContext = context;
    activeContext.history.push({ role: 'user', content: clean });

    const typing = showTypingIndicator();
    activeTypingRow = typing;
    messages.setAttribute('aria-busy', 'true');
    setMood('thinking');
    // In a voice conversation, "stop" can be said while Robi works on it.
    syncVoiceUi();

    try {
      // "Open the braces details", "go to the services page", "where am I?": handled here at once;
      // anything else goes to the mode.
      const replyText = decision
        ? await (decision === 'yes' ? ask.approve() : ask.cancel())
        : ((reask ? mode.reaskConsent() : null) ??
          (await handleScreenRequest(clean)) ??
          (await mode.respond(clean, { history })));
      if (replyText && activeContext === context && turn === activeTurn) {
        context.history.push({ role: 'assistant', content: String(replyText) });
        context.history = context.history.slice(-MAX_HISTORY_TURNS);
      }
    } catch {
      if (turn === activeTurn) {
        activeStreamTurn?.discard();
        setMood('alert');
        addMessage('bot', 'I couldn’t reach the clinic just now. Please try again in a moment.');
      }
    } finally {
      typing.remove();
      if (activeTypingRow === typing) activeTypingRow = null;
      // Stopped meanwhile: the newer state already stands.
      if (turn === activeTurn) {
        activeTurn = 0;
        activeStreamTurn?.discard();
        setLiveToolStatus('');
        isBusy = false;
        speechOverride = null;
        messages.removeAttribute('aria-busy');
        if (currentMood === 'thinking') setMood('idle');
        syncVoiceUi();
      }
    }
  }

  /**
   * The person's sign-in ended while Robi worked on their question: the chat
   * is now the visitor's front desk, so Robi says why and answers it there.
   */
  function askAgainAsVisitor({ text, heard }) {
    // Once the cut-off turn has unwound.
    setTimeout(() => {
      if (role !== 'guest' || isBusy || leaving || !mode) return;
      settleWelcome();
      addMessage(
        'bot',
        'You’ve been signed out, so I’ll answer as I would for any visitor. Sign in again to see your own visits and bills.',
        (bubble) => {
          const signIn = node('a', 'dq-link', 'Sign in again');
          signIn.href = signInHref();
          signIn.append(createIcon('arrow', 16));
          bubble.append(signIn);
        },
        { quiet: true, record: false }
      );
      handleUserPrompt(text, { heard });
    }, 0);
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
      // Warm up cached website clinic data so instant answers respond in < 20 ms.
      getClinicData().catch(() => {});
      // Mic not allowed yet: the browser asks now, while the person is
      // looking at Robi, rather than out of nowhere on page load.
      if (!wakeOn && micState !== 'denied') setWakeOn(true);
      if (isNarrow()) panel.focus({ preventScroll: true });
      else input.focus({ preventScroll: true });
      // A fresh conversation opens on Robi's greeting; an ongoing one on its latest turn.
      if (welcomeEl) messages.scrollTop = 0;
      else scrollToEnd('auto');
    } else if (!voiceLive) {
      // A voice conversation keeps going with the panel closed: the
      // launcher says it is still listening, and End stops it.
      silenceVoice();
    }
    if (!open && panel.contains(document.activeElement)) {
      const back = document.querySelector('[data-robi-trigger]') || (fab.hidden ? document.querySelector('[data-robi-open]') : fab);
      back?.focus({ preventScroll: true });
    }
  }

  function syncLauncher() {
    fab.hidden = docked || launcherHidden;
  }

  function setDocked(host) {
    if (host && !docked) {
      docked = true;
      host.append(panel);
      panel.classList.add('is-docked');
      panel.setAttribute('role', 'region');
      panel.hidden = false;
      syncLauncher();
      scrollToEnd('auto');
    } else if (!host && docked) {
      if (!voiceLive) silenceVoice();
      docked = false;
      document.body.append(panel);
      panel.classList.remove('is-docked');
      panel.setAttribute('role', 'dialog');
      panel.hidden = true;
      syncLauncher();
      fab.setAttribute('aria-expanded', 'false');
    }
  }

  /** Hides the floating launcher where the page shows Robi itself; the panel still opens from there. */
  function setLauncherHidden(hidden) {
    const leavingCard = launcherHidden && !hidden;
    launcherHidden = Boolean(hidden);
    syncLauncher();
    // A voice conversation in the Today card that moves to another view ("go to
    // stock") carries on in the chat there, as on every other page.
    if (leavingCard && voiceLive && mode?.key === 'staff' && !docked && !isOpen()) setOpen(true);
  }

  fab.addEventListener('click', () => {
    pokeAvatar(fabMark);
    setOpen(!isOpen());
  });
  headAvatar.addEventListener('click', () => pokeAvatar(headAvatar));
  closeBtn.addEventListener('click', () => setOpen(false));

  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && voiceLive) {
      // First Escape ends the voice conversation; the next one closes the panel.
      event.stopPropagation();
      setVoiceLive(false);
      stopSpeech();
      return;
    }
    if (event.key === 'Escape' && voice.listening) {
      // First Escape just stops listening without sending.
      event.stopPropagation();
      voice.cancelListening();
      return;
    }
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
    if (target.closest('[data-robi-open], [data-robi-trigger]')) return;
    setOpen(false);
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value;
    input.value = '';
    // While an answer is coming, the button stops it; a new message typed meanwhile is sent instead.
    if (isBusy && !parseControlCommand(value)) {
      stopSpeech();
      cancelTurn({ note: !value.trim() });
    }
    syncSend();
    handleUserPrompt(value);
  });
  input.addEventListener('input', syncSend);

  newChatBtn.addEventListener('click', () => {
    startConversation();
    if (!isNarrow()) input.focus();
  });

  window.addEventListener('dentacare:open-robi', (event) => {
    setOpen(true);
    const prompt = event.detail?.prompt;
    if (prompt) handleUserPrompt(prompt);
  });

  // ---------- Text / voice controls ----------
  mic.addEventListener('click', () => {
    if (voice.listening) {
      voice.stopListening();
      return;
    }
    voiceError = '';
    // A tap is a fresh try: "didn't catch that" may be said again.
    missStreak = 0;
    // One recogniser at a time: hands-free waits while the mic button listens.
    wake.pause();
    interrupt?.stop();
    // In voice mode the mic starts a conversation that keeps listening.
    if (ioMode === 'voice') {
      setVoiceLive(true);
      clearTimeout(liveRearmTimer);
      liveListenAt = Date.now();
    }
    voice.listen();
  });

  [textOption, voiceOption].forEach((option) => {
    option.addEventListener('click', () => {
      if (option.dataset.io === ioMode) return;
      setIoMode(option.dataset.io, { greet: true });
      // Choosing Voice starts the conversation: Robi listens after the greeting.
      if (ioMode === 'voice') setVoiceLive(true);
      (ioMode === 'voice' && speechSupport.stt ? mic : input).focus({ preventScroll: true });
    });
  });
  // Arrow keys move between the two radio options, as in any radio group.
  ioSwitch.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const target = ioMode === 'text' ? voiceOption : textOption;
    target.click();
    target.focus({ preventScroll: true });
  });

  muteBtn.addEventListener('click', () => {
    muted = !muted;
    if (muted) stopSpeech();
    saveIoPrefs({ mode: ioMode, muted });
    syncMuteUi();
    syncVoiceUi();
  });

  stopVoiceBtn.addEventListener('click', () => {
    const busy = isBusy;
    stopSpeech();
    cancelTurn({ note: busy });
    (speechSupport.stt ? mic : input).focus({ preventScroll: true });
  });

  endVoiceBtn.addEventListener('click', () => {
    setVoiceLive(false);
    stopSpeech();
    (speechSupport.stt ? mic : input).focus({ preventScroll: true });
  });

  // A hidden tab lets go of the mic; the conversation picks up when it is back.
  document.addEventListener('visibilitychange', () => {
    if (pageHidden()) interrupt?.stop();
    if (!voiceLive) return;
    if (pageHidden()) {
      clearTimeout(liveRearmTimer);
      voice.cancelListening();
    } else {
      syncVoiceUi();
    }
  });

  if (!speechSupport.stt && !speechSupport.tts) {
    voiceOption.disabled = true;
    voiceOption.title = 'Voice isn’t supported in this browser';
  }
  if (!speechSupport.stt) mic.title = 'Voice input isn’t supported in this browser';
  syncMuteUi();

  // Render patient mode at once, then switch if Supabase says otherwise.
  applyRole('guest');
  setIoMode(ioPrefs.mode);
  // A voice conversation the person hasn't ended carries on on this page.
  if (readVoiceLive()) {
    if (ioMode === 'voice') setVoiceLive(true);
    else writeVoiceLive(false);
  }
  // Hands-free is on by default: with the mic already allowed, Robi
  // listens for "Hi Robi" from the moment the page loads, no click needed.
  // Otherwise the browser asks for the mic the first time the chat is opened.
  if (wakeSupported()) {
    watchMicrophone((state) => {
      micState = state;
      if (state === 'granted') setWakeOn(true);
      else if (state === 'denied') setWakeOn(false);
    });
  }
  // Taken now (read once), picked up once the role is known: Robi just
  // moved the person here, so the conversation carries on and says where they are.
  const arrival = takeCarryOver();
  syncRole()
    .catch(() => {})
    .then(() => {
      if (arrival) arrive(arrival);
    });
  supabase.auth.onAuthStateChange?.(() => {
    syncRole({ announce: true });
  });
  // "Go back" can restore the previous page from the browser's cache without
  // re-running this script: pick the hand-over up there too.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    leaving = false;
    syncSend();
    const carried = takeCarryOver();
    if (carried) arrive(carried);
  });

  instance = {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(docked ? true : !isOpen()),
    isOpen,
    setDocked,
    setLauncherHidden,
    send: (prompt) => handleUserPrompt(prompt),
    /**
     * 'text' or 'voice'; voice falls back to text where the browser has no
     * speech support. Voice starts a conversation that keeps listening.
     */
    setInputMode: (next) => {
      setIoMode(next);
      if (ioMode === 'voice') setVoiceLive(true);
    },
    /**
     * Starts a voice conversation that plays out in the Today card, the chat left as
     * it is: Robi greets, then listens. Without a mic to listen with, the chat
     * opens in voice mode instead.
     */
    startVoice() {
      if (!speechSupport.stt) {
        setIoMode('voice');
        setOpen(true);
        return;
      }
      if (!wakeOn && micState !== 'denied') setWakeOn(true);
      setIoMode('voice', { greet: true });
      setVoiceLive(true);
    },
    /** Ends the voice conversation (the End button, without the panel). */
    endVoice() {
      setVoiceLive(false);
      stopSpeech();
    },
    /** True while a voice conversation is on (it ends only when the person ends it). */
    get voiceLive() {
      return voiceLive;
    },
    /** Fires with true / false as a voice conversation starts and ends. */
    onLiveChange(fn) {
      liveListeners.add(fn);
      fn(voiceLive);
      return () => liveListeners.delete(fn);
    },
    /**
     * Fires with the line the Today card shows while Robi answers with the chat
     * closed: { who: 'user', text } as the person talks, { who: 'bot', text }
     * as he answers (word by word while he speaks), or null.
     */
    onCaption(fn) {
      captionListeners.add(fn);
      fn(caption);
      return () => captionListeners.delete(fn);
    },
    get inputMode() {
      return ioMode;
    },
    onMoodChange(fn) {
      moodListeners.add(fn);
      fn(currentMood);
      return () => moodListeners.delete(fn);
    },
    /** Fires with 'listening' | 'speaking' | '' as the voice state changes. */
    onVoiceChange(fn) {
      voiceListeners.add(fn);
      fn(currentVoice);
      return () => voiceListeners.delete(fn);
    },
    get voiceState() {
      return currentVoice;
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
 * Draws a tooth orb into a host outside the panel (the staff trigger, the
 * dashboard card) and keeps it on the panel's mood and voice. Drawn once:
 * mood and voice only change how fast its light turns.
 */
function mountOrb(dq, host) {
  if (!host) return;
  host.classList.add('dq-orb-mark');
  host.textContent = '';
  host.append(createToothOrb(document));
  dq.onMoodChange((mood) => {
    host.dataset.mood = mood || 'idle';
  });
  dq.onVoiceChange((voiceState) => setAvatarVoiceState(host, voiceState));
}

/**
 * Staff dashboard wiring: its live store for offline answers, an optional
 * trigger of the page's own (without one, the floating launcher stays, as on
 * the public pages), and a workspace to dock the same panel into.
 * This never decides who is staff: that is still Supabase's call.
 */
export function attachStaffWorkspace({
  getStore,
  onNavigate,
  onRefresh,
  trigger = null,
  triggerIcon = null,
} = {}) {
  const dq = mountRobi();
  dq.attachWorkspace({ getStore, onNavigate, onRefresh });

  if (trigger) {
    document.body.classList.add('dq-has-trigger');
    trigger.dataset.robiTrigger = '';
    trigger.setAttribute('aria-controls', 'robiPanel');
    trigger.addEventListener('click', () => {
      pokeAvatar(triggerIcon);
      dq.toggle();
    });
  }
  if (triggerIcon) mountOrb(dq, triggerIcon);

  return {
    toggleDrawer: () => dq.toggle(),
    closeDrawer: () => dq.close(),
    dockInto: (host) => dq.setDocked(host || null),
    /** Hides the floating launcher (the Today card is Robi's place there). */
    setLauncherHidden: (hidden) => dq.setLauncherHidden(hidden),
    /** Open the panel in text or voice mode (voice falls back to text without speech support). */
    openIn: (mode = 'text') => {
      dq.setInputMode(mode);
      dq.open();
    },
    /** Talk to Robi with the chat closed: he answers in the Today card. */
    talk: () => dq.startVoice(),
    /** End that voice conversation. */
    endTalk: () => dq.endVoice(),
    /** Fires with true / false as a voice conversation starts and ends. */
    onLiveChange: (fn) => dq.onLiveChange(fn),
    /** Fires with what the Today card shows: { who: 'user' | 'bot', text } or null. */
    onCaption: (fn) => dq.onCaption(fn),
    /** Open the panel and ask a question as if the staff member typed it. */
    ask: (prompt) => {
      dq.setInputMode('text');
      dq.open();
      dq.send(prompt);
    },
    /** Draw a live tooth orb (it follows the panel's mood and voice) into a host. */
    mountOrb: (host) => mountOrb(dq, host),
    onVoiceChange: (fn) => dq.onVoiceChange(fn),
    onMoodChange: (fn) => dq.onMoodChange(fn),
  };
}

