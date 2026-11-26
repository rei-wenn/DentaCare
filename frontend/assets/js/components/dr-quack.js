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
//
// Text or voice: the user picks how to talk. Voice mode adds a mic
// (speech-to-text) and reads each reply aloud in the assistant's voice, a
// calm, crisp AI with a soft Irish lilt (text-to-speech), while every reply
// is still shown in the chat. See dr-quack-voice.js: the browser's recogniser
// where it works, otherwise a recorded clip transcribed by the server; the
// voice comes from the server, or the device's closest match. Chat messages
// are tagged channel: 'voice' so replies come back short and spoken. Voice
// never approves or confirms anything: that always takes a tap on screen.
//
// Eyes and hands (dr-quack-navigator.js): Dr. Quack reads the screen the
// person is looking at, so "where am I?" and "explain this part" are answered
// from the real page, and every message to the assistant carries that scan.
// "Go to the services page", "open the FAQ", "scroll to the top" move the
// person there; a move to another page hands the conversation over, and the
// panel reopens there saying where they are now.
// Strict DOM construction: createElement/textContent only.
import { getProfile, getSession } from '../core/auth.js';
import { getClinicData } from '../core/clinic-data.js';
import { ROUTES } from '../core/routes.js';
import { supabase } from '../core/supabase.js';
import { callDrQuack, transcribeSpeech } from './dr-quack-client.js';
import { DR_QUACK_MOODS, createDuckSvg, pokeDuck, setDuckVoiceState } from './dr-quack-avatar.js';
import { createPatientMode } from './dr-quack-patient.js';
import { renderReply } from './dr-quack-format.js';
import { prepareWordReveal } from './dr-quack-reveal.js';
import { createStaffMode } from './dr-quack-staff.js';
import { createVoiceIO, getSpeechSupport, isCallToDrQuack, listeningLang } from './dr-quack-voice.js';
import { createWakeListener, wakeSupported, watchMicrophone } from './dr-quack-wake.js';
import { correctDentistNames } from './dr-quack-names.js';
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
} from './dr-quack-navigator.js';

export { DR_QUACK_MOODS, createDuckSvg, pokeDuck, setDuckVoiceState };

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_HISTORY_TURNS = 12;
// Messages re-shown after Dr. Quack moves the person to another page.
const MAX_CARRIED_MESSAGES = 16;
// Long enough to read "Opening the Services page…" before the page changes.
const NAV_DELAY_MS = 450;
const SCROLL_REPLIES = {
  top: 'You’re at the top of the page.',
  bottom: 'You’re at the bottom of the page.',
  up: 'Scrolled up.',
  down: 'Scrolled down.',
};
const capitalize = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const NARROW_QUERY = '(max-width: 640px)';
const IO_PREFS_KEY = 'dentacare:dr-quack-io';
// How long the celebration plays before Dr. Quack settles back to idle.
const CELEBRATE_SETTLE_MS = 3600;
// "Heads up" is a moment's warning, not a state: it clears by itself (or on the next message).
const ALERT_SETTLE_MS = 8000;
// The header label says in words what the duck shows, so no state is motion-only.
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
  keyboard: 'M3 5.5h14v9H3zM6 8.5h.01M8.7 8.5h.01M11.3 8.5h.01M14 8.5h.01M6.5 11.5h7',
  speaker: 'M3.5 7.8h2.8L10 4.6v10.8l-3.7-3.2H3.5zM13.2 7.4a3.6 3.6 0 010 5.2M15.4 5.2a6.7 6.7 0 010 9.6',
  speakerOff: 'M3.5 7.8h2.8L10 4.6v10.8l-3.7-3.2H3.5zM13 8l4 4M17 8l-4 4',
  stop: 'M6.5 6.5h7v7h-7z',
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
  newChatBtn.title = 'New chat';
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
  ioSwitch.setAttribute('aria-label', 'How to talk to Dr. Quack');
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
  stopVoiceBtn.setAttribute('aria-label', 'Stop Dr. Quack talking');
  const muteBtn = node('button', 'dq-voice-btn dq-voice-mute');
  muteBtn.type = 'button';
  voiceTools.append(stopVoiceBtn, muteBtn);
  ioBar.append(ioSwitch, voiceTools);
  const composerActions = node('div', 'dq-composer-actions');
  composerActions.append(mic, send);
  const composerTools = node('div', 'dq-composer-tools');
  composerTools.append(ioBar, composerActions);
  composer.append(input, composerTools);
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
  // `transcript` is what the chat shows (text only), carried to the next page on a move.
  let context = { conversationId: null, history: [], transcript: [] };
  let isBusy = false;
  // True between "Opening the … page" and the page actually changing.
  let leaving = false;
  let welcomeEl = null;
  let docked = false;
  let currentMood = null;
  let currentVoice = '';
  let liveToolLabel = '';
  let settleTimer = 0;
  let activeTypingRow = null;
  let activeStreamTurn = null;
  const moodListeners = new Set();
  const voiceListeners = new Set();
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
  // Hands-free ("Hi Dr. Quack"): on wherever the browser can listen and the
  // mic is allowed. `wake` is the background listener.
  let wakeOn = false;
  let micState = 'unknown';
  let wake = null;
  let wakeRearmTimer = 0;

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
    send.disabled = isBusy || leaving || voice.listening || voice.transcribing || !input.value.trim();
    send.setAttribute('aria-label', isBusy ? 'Sending message' : 'Send message');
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
    mic.setAttribute('aria-label', listening ? 'Stop listening and send' : 'Start speaking');
    composer.classList.toggle('is-listening', listening || transcribing);
    input.readOnly = listening || transcribing;
    stopVoiceBtn.hidden = !speaking;
    setVoiceState(listening || transcribing ? 'listening' : speaking ? 'speaking' : '');
    if (listening) setVoiceStatus('Listening… I’ll send it when you pause.', 'live');
    else if (transcribing) setVoiceStatus('Got it. Working out what you said…', 'live');
    else if (speaking) setVoiceStatus('Dr. Quack is talking. Tap Stop to interrupt.', 'live');
    else if (voiceError) setVoiceStatus(voiceError, 'error');
    else setVoiceStatus(idleVoiceHint());
    syncSend();
    syncWake();
  }

  // ---------- Hands-free: "Hi Dr. Quack" ----------
  const chatIsQuiet = () =>
    !isBusy && !leaving && !voice.listening && !voice.speaking && !voice.transcribing;

  /**
   * The background listener runs only while hands-free is on and the chat is
   * quiet: never while Dr. Quack talks (he would hear himself) or while the
   * chat's own mic is open (one recogniser at a time).
   */
  function syncWake() {
    if (!wake) return;
    clearTimeout(wakeRearmTimer);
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

  function syncWakeUi() {
    fab.classList.toggle('is-wake', wakeOn);
    if (mode) fabSubText.textContent = wakeOn ? 'Say “Hi Dr. Quack”' : mode.copy.fabSub;
  }

  function setWakeOn(on) {
    if (on && !wakeSupported()) return;
    wakeOn = on;
    syncWakeUi();
    syncWake();
  }

  /** "Hi Dr. Quack" was said: open the chat and answer out loud. */
  async function answerCall(text) {
    if (!mode || isBusy || leaving) {
      syncWake();
      return;
    }
    if (!docked && !isOpen()) {
      pokeDuck(fabMark);
      setOpen(true);
    }
    if (ioMode !== 'voice') setIoMode('voice');
    await handleUserPrompt(text);
    // A bare "Hi Dr. Quack" ends on "What can I do for you?": listen for the answer.
    if (!isCallToDrQuack(text)) return;
    await speechChain;
    if (isOpen() && ioMode === 'voice' && speechSupport.stt && chatIsQuiet()) {
      wake?.pause();
      voiceError = '';
      // Nothing said back? Then nothing more happens: no "I didn't catch that".
      voice.listen({ quietIfSilent: true });
    }
  }

  function syncMuteUi() {
    muteBtn.textContent = '';
    muteBtn.append(createIcon(muted ? 'speakerOff' : 'speaker', 16));
    muteBtn.setAttribute('aria-pressed', String(muted));
    muteBtn.setAttribute('aria-label', muted ? 'Unmute Dr. Quack’s voice' : 'Mute Dr. Quack’s voice');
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
      // No `synthesize`: Dr. Quack always speaks in the browser's Jarvis voice, never server audio.
    },
    onInterim(text) {
      if (voice.listening || !text) input.value = text;
      syncSend();
    },
    async onFinal(text) {
      input.value = '';
      // "Hi Dr. Quack" names no dentist: answer it without waiting for clinic data.
      handleUserPrompt(isCallToDrQuack(text) ? text : await spellHeardNames(text));
    },
    onState: (state) => syncVoiceUi(state),
    onError(message) {
      voiceError = message;
      syncVoiceUi();
    },
  });

  wake = createWakeListener({
    onWake: (text) => answerCall(text),
    // Mic blocked or the speech service is down: hands-free quietly stays off.
    onBlocked: () => setWakeOn(false),
  });

  /** Stops anything being said now or queued to be said next. */
  function stopSpeech() {
    speechGen += 1;
    speechChain = Promise.resolve();
    voice.stopSpeaking();
    revealPendingReplies();
  }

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
    speechChain = speechChain
      .then(() => (gen === speechGen ? voice.speak(text, voiceStyle(), { onStart, onProgress }) : null))
      .catch(() => null)
      .finally(() => {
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
   * In voice mode a reply is written out as Dr. Quack says it: the typing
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

  // ---------- Dr. Quack's mood and voice ----------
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

  /** Draws a fresh duck in a live avatar slot, keeping the current voice state. */
  function mountDuck(slot, size, mood) {
    slot.dataset.mood = mood;
    slot.textContent = '';
    slot.append(createDuckSvg(size, mood, document, { voice: currentVoice }));
  }

  /**
   * Sets the mood on every live duck (header, launcher, staff trigger) and the
   * status label. A celebration settles back to idle by itself.
   */
  function setMood(
    mood,
    { autoSettleMs = mood === 'celebrating' ? CELEBRATE_SETTLE_MS : mood === 'alert' ? ALERT_SETTLE_MS : 0 } = {}
  ) {
    const safe = DR_QUACK_MOODS.includes(mood) ? mood : 'idle';
    clearTimeout(settleTimer);
    // Redrawing restarts the pose: one-shot moods replay, steady ones carry on.
    const replay = safe === 'celebrating' || safe === 'alert';
    if (safe !== currentMood || replay) {
      currentMood = safe;
      mountDuck(headAvatar, 38, safe);
      mountDuck(fabMark, 40, safe);
      moodListeners.forEach((fn) => fn(safe));
    }
    syncStatus();
    if (autoSettleMs > 0) {
      settleTimer = setTimeout(() => {
        if (currentMood === safe) setMood('idle');
      }, autoSettleMs);
    }
  }

  /** 'listening' | 'speaking' | '': switched in place, so the duck never redraws mid-word. */
  function setVoiceState(next) {
    if (next !== currentVoice) {
      currentVoice = next;
      panel.dataset.voice = next;
      setDuckVoiceState(headAvatar, next);
      setDuckVoiceState(fabMark, next);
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
    const avatar = node('span', 'dq-turn-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    avatar.append(createDuckSvg(28, 'idle', document, { static: true }));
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
      return bubble;
    }
    if (activeStreamTurn) activeStreamTurn.discard();

    const turn = node('div', `dq-turn dq-turn--${who}`);
    if (who === 'bot' && messages.lastElementChild?.classList?.contains('dq-turn--bot')) {
      turn.classList.add('dq-turn--grouped');
    }
    if (who === 'bot') {
      // History stays still. A reply keeps the outcome it came with (a
      // success or a heads-up); every other reply shows the resting duck.
      const turnMood = currentMood === 'celebrating' || currentMood === 'alert' ? currentMood : 'idle';
      const avatar = node('span', 'dq-turn-avatar');
      avatar.setAttribute('aria-hidden', 'true');
      avatar.append(createDuckSvg(28, turnMood, document, { static: true }));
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
    }

    messages.append(turn);
    scrollToEnd();
    return bubble;
  }

  /** Dr. Quack, thinking, beside the typing dots and live tool status. Returns the row to remove. */
  function showTypingIndicator() {
    const row = node('div', 'dq-typing-row');
    row.setAttribute('role', 'status');
    row.setAttribute('aria-label', 'Dr. Quack is thinking');
    const avatar = node('span', 'dq-turn-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    avatar.append(createDuckSvg(28, 'thinking'));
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
    // Waves hello each time the panel opens on a fresh conversation.
    mark.append(createDuckSvg(72, 'idle', document, { welcome: true }));
    mark.addEventListener('click', () => pokeDuck(mark));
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
    fabSubText.textContent = wakeOn ? 'Say “Hi Dr. Quack”' : copy.fabSub;
    fab.setAttribute('aria-label', `Ask Dr. Quack, ${copy.subtitle}`);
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
    silenceVoice();
    voiceError = '';
    speechOverride = null;
    context = { conversationId: null, history: [], transcript: [] };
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
    syncVoiceUi();
    if (announce && hadConversation && welcomeEl) {
      const notice = node('p', 'dq-welcome-note', 'Your account changed, so this is a fresh conversation.');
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

  /** What the person sees right now (never what they typed into a form). */
  function readScreen() {
    return scanScreen({ exclude: panel, role, view: currentView() });
  }

  function say(text) {
    addMessage('bot', text);
    return text;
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

  /** Says "Opening …", hands the conversation to the next page, then goes there. */
  function leave(target, departure, go) {
    leaving = true;
    syncSend();
    addMessage('bot', departure, null, { quiet: true, record: false });
    saveCarryOver({
      role,
      conversationId: context.conversationId,
      history: context.history.slice(-MAX_HISTORY_TURNS),
      transcript: context.transcript.slice(-MAX_CARRIED_MESSAGES),
      target,
    });
    setTimeout(() => {
      try {
        go();
      } catch {
        leaving = false;
        syncSend();
      }
    }, NAV_DELAY_MS);
    return departure;
  }

  const pageUrl = (path) => new URL(path, document.baseURI).href;

  /**
   * Carries out a navigation command (from the person's words, or the
   * assistant's navigate tool). Returns what Dr. Quack said, or null.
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
    if (target?.kind === 'section') {
      // Let the page finish laying out (cards, maps) before scrolling to the part asked for.
      if (document.readyState !== 'complete') {
        await new Promise((resolve) => window.addEventListener('load', resolve, { once: true }));
      }
      await wait(250);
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
    const sameRole = carry.role === role;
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
    const command = parseNavigationCommand(text, { role, pageKey: currentPageKey(), findHeading });
    if (command) {
      const reply = await navigateTo(command);
      if (reply) return reply;
    }
    // "Move to spotify": not a place on this site, and not Dr. Quack's job.
    const offSite = offSiteNavigationTarget(text, { role, pageKey: currentPageKey(), findHeading });
    if (offSite) {
      setMood('idle');
      return say(offSiteNavigationReply(offSite, { role }));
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
    /** 'voice' while the user talks to Dr. Quack and hears the replies. */
    get channel() {
      return ioMode;
    },
    send: (prompt) => handleUserPrompt(prompt),
    /** A compact scan of the person's screen, sent with each message as page context. */
    screenContext: () => formatScreenScan(readScreen()),
    /** Moves the person (a command from navigator / the assistant). Resolves to what was said. */
    navigate: (command, opts) => navigateTo(command, opts),
    /** Calls the assistant with live SSE token streaming & tool status updates. */
    async call(payload = {}, path = '') {
      const canStreamText = !path && !payload.toolCall && !willSpeak();
      const res = await callDrQuack(
        { conversationId: context.conversationId, channel: ioMode, ...payload },
        {
          path,
          roleHint: role,
          onStatus: (label) => setLiveToolStatus(label),
          onDelta: canStreamText
            ? (chunk) => {
                setLiveToolStatus('');
                beginStreamBubble().push(chunk);
              }
            : null,
        }
      );
      setLiveToolStatus('');
      if (res.ok) {
        speechOverride = typeof res.data.speech === 'string' && res.data.speech ? res.data.speech : null;
        if (res.data.conversationId) context.conversationId = res.data.conversationId;
        if (res.data.role && res.data.role !== role) {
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
  async function handleUserPrompt(text) {
    if (!mode) return;
    const clean = String(text || '').trim().slice(0, mode.copy.maxChars);
    if (!clean || isBusy || leaving) return;
    // A new question interrupts whatever Dr. Quack was saying.
    voice.cancelListening();
    stopSpeech();
    speechOverride = null;
    voiceError = '';
    liveToolLabel = '';
    isBusy = true;
    settleWelcome();
    input.value = '';
    syncSend();

    addMessage('user', clean);
    const history = context.history.slice(-MAX_HISTORY_TURNS);
    const activeContext = context;
    activeContext.history.push({ role: 'user', content: clean });

    const typing = showTypingIndicator();
    activeTypingRow = typing;
    messages.setAttribute('aria-busy', 'true');
    setMood('thinking');

    try {
      // "Go to the services page", "where am I?": handled here at once; anything else goes to the mode.
      const replyText = (await handleScreenRequest(clean)) ?? (await mode.respond(clean, { history }));
      if (replyText && activeContext === context) {
        context.history.push({ role: 'assistant', content: String(replyText) });
        context.history = context.history.slice(-MAX_HISTORY_TURNS);
      }
    } catch {
      activeStreamTurn?.discard();
      setMood('alert');
      addMessage('bot', 'I couldn’t reach the clinic just now. Please try again in a moment.');
    } finally {
      typing.remove();
      if (activeTypingRow === typing) activeTypingRow = null;
      activeStreamTurn?.discard();
      setLiveToolStatus('');
      isBusy = false;
      speechOverride = null;
      messages.removeAttribute('aria-busy');
      if (currentMood === 'thinking') setMood('idle');
      syncVoiceUi();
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
      // Warm up cached website clinic data so instant answers respond in < 20 ms.
      getClinicData().catch(() => {});
      // Mic not allowed yet: the browser asks now, while the person is
      // looking at Dr. Quack, rather than out of nowhere on page load.
      if (!wakeOn && micState !== 'denied') setWakeOn(true);
      if (isNarrow()) panel.focus({ preventScroll: true });
      else input.focus({ preventScroll: true });
      // A fresh conversation opens on Dr. Quack's greeting; an ongoing one on its latest turn.
      if (welcomeEl) messages.scrollTop = 0;
      else scrollToEnd('auto');
    } else {
      silenceVoice();
    }
    if (!open && panel.contains(document.activeElement)) {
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
      silenceVoice();
      docked = false;
      document.body.append(panel);
      panel.classList.remove('is-docked');
      panel.setAttribute('role', 'dialog');
      panel.hidden = true;
      fab.hidden = false;
      fab.setAttribute('aria-expanded', 'false');
    }
  }

  fab.addEventListener('click', () => {
    pokeDuck(fabMark);
    setOpen(!isOpen());
  });
  headAvatar.addEventListener('click', () => pokeDuck(headAvatar));
  closeBtn.addEventListener('click', () => setOpen(false));

  panel.addEventListener('keydown', (event) => {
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

  // ---------- Text / voice controls ----------
  mic.addEventListener('click', () => {
    if (voice.listening) {
      voice.stopListening();
      return;
    }
    voiceError = '';
    // One recogniser at a time: hands-free waits while the mic button listens.
    wake.pause();
    voice.listen();
  });

  [textOption, voiceOption].forEach((option) => {
    option.addEventListener('click', () => {
      if (option.dataset.io === ioMode) return;
      setIoMode(option.dataset.io, { greet: true });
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
    stopSpeech();
    (speechSupport.stt ? mic : input).focus({ preventScroll: true });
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
  // Hands-free is on by default: with the mic already allowed, Dr. Quack
  // listens for "Hi Dr. Quack" from the moment the page loads, no click needed.
  // Otherwise the browser asks for the mic the first time the chat is opened.
  if (wakeSupported()) {
    watchMicrophone((state) => {
      micState = state;
      if (state === 'granted') setWakeOn(true);
      else if (state === 'denied') setWakeOn(false);
    });
  }
  // Taken now (read once), picked up once the role is known: Dr. Quack just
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
    send: (prompt) => handleUserPrompt(prompt),
    /** 'text' or 'voice'; voice falls back to text where the browser has no speech support. */
    setInputMode: (next) => setIoMode(next),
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
    trigger.addEventListener('click', () => {
      pokeDuck(triggerIcon);
      dq.toggle();
    });
  }
  if (triggerIcon) {
    dq.onMoodChange((mood) => {
      triggerIcon.dataset.mood = mood;
      triggerIcon.textContent = '';
      triggerIcon.append(createDuckSvg(28, mood, document, { voice: dq.voiceState }));
    });
    dq.onVoiceChange((voiceState) => setDuckVoiceState(triggerIcon, voiceState));
  }

  return {
    toggleDrawer: () => dq.toggle(),
    closeDrawer: () => dq.close(),
    dockInto: (host) => dq.setDocked(host || null),
    /** Open the panel in text or voice mode (voice falls back to text without speech support). */
    openIn: (mode = 'text') => {
      dq.setInputMode(mode);
      dq.open();
    },
    /** Open the panel and ask a question as if the staff member typed it. */
    ask: (prompt) => {
      dq.setInputMode('text');
      dq.open();
      dq.send(prompt);
    },
    /** Draw a live duck (same moods and voice state as the panel) into a host. */
    mountDuck: (host, size = 64) => {
      if (!host) return;
      dq.onMoodChange((mood) => {
        host.dataset.mood = mood;
        host.textContent = '';
        host.append(createDuckSvg(size, mood, document, { voice: dq.voiceState }));
      });
      dq.onVoiceChange((voiceState) => setDuckVoiceState(host, voiceState));
    },
    onVoiceChange: (fn) => dq.onVoiceChange(fn),
    onMoodChange: (fn) => dq.onMoodChange(fn),
  };
}

