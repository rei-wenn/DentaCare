// "Hi Robi" hands-free, on by default: once the mic is allowed, the
// browser's speech recogniser listens in the background, and saying
// "Hi Robi" (optionally followed by a question) opens the chat and
// answers, with no click needed.
//
// Only the browser's own recogniser (Chrome, Edge, Safari) is used: hands-free
// never streams the microphone to DentaCare's server. Browsers where that
// recogniser does not work do not offer hands-free at all.

import { browserRecognitionLikelyBroken, isCallToRobi, listeningLang, tidyTranscript } from './dr-quack-voice.js';

/**
 * Silence after "Hi Robi" on its own before it is answered: long enough for
 * the breath people take before the command ("Hi Robi… add 10 boxes of gloves"),
 * so the whole sentence is heard as one.
 */
const CALL_PAUSE_MS = 800;
/** Silence that ends a question asked straight after the call. */
const QUESTION_PAUSE_MS = 1500;
/** Restarts after the recogniser stops by itself (Chrome ends sessions every minute or so). */
const RESTART_MS = 250;
const MAX_RESTART_MS = 15000;
/** Errors in a row (other than plain silence) before hands-free gives up. */
const MAX_FAILURES = 6;
/** Old speech kept while waiting for the call; keeps the transcript short. */
const MAX_HEARD_CHARS = 240;

// A greeting, then "Robi" (as tidyTranscript spells it), then anything else said.
const WAKE_RE =
  /(?:^|[\s,.!?])((?:hi|hello|helo|hallo|hey|hiya|good (?:morning|afternoon|evening|day))[\s,!.]+(?:there[\s,!.]+)?robi\b.*)$/i;

/**
 * Finds the call in what the recogniser heard: "um hey robbie what are
 * your hours" gives "Hey Robi what are your hours". Null without a call.
 * A greeting is needed, so talking *about* Robi never opens the chat.
 */
export function findWakeCall(heard) {
  const match = tidyTranscript(heard).match(WAKE_RE);
  if (!match) return null;
  const text = match[1].trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function recognitionClass() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

/** True when this browser can listen for "Hi Robi" by itself. */
export function wakeSupported(nav = typeof navigator !== 'undefined' ? navigator : null) {
  return !!recognitionClass() && !browserRecognitionLikelyBroken(nav);
}

/**
 * Reports the microphone permission ('granted' | 'denied' | 'prompt' |
 * 'unknown') now and again whenever it changes, such as when the person
 * allows the mic for the first time.
 */
export async function watchMicrophone(onChange, nav = typeof navigator !== 'undefined' ? navigator : null) {
  try {
    const status = await nav?.permissions?.query({ name: 'microphone' });
    if (!status) throw new Error('no permissions API');
    status.addEventListener?.('change', () => onChange(status.state));
    onChange(status.state);
  } catch {
    onChange('unknown');
  }
}

/**
 * One background listener per page.
 *   onWake(text)      "Hi Robi" or "Hi Robi, what are your hours?" was said
 *   onBlocked(reason) the microphone is blocked or the speech service keeps failing;
 *                     the listener has switched itself off
 *   onState(on)       true while the microphone is actually open for the call
 * `start()` switches it on, `stop()` off. `pause()` / `resume()` hold it while
 * the chat itself is listening or talking (so Robi never hears himself).
 * After a call it pauses itself: the chat resumes it once the answer is done.
 */
export function createWakeListener({ lang, onWake, onBlocked, onState } = {}) {
  const speechLang = listeningLang(lang || (typeof document !== 'undefined' ? document.documentElement.lang : ''));
  let enabled = false;
  let paused = false;
  let recognition = null;
  let restartTimer = 0;
  let restartDelay = RESTART_MS;
  let failures = 0;
  let open = false;

  const setOpen = (next) => {
    if (open === next) return;
    open = next;
    onState?.(open);
  };
  const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

  function teardown() {
    clearTimeout(restartTimer);
    const current = recognition;
    recognition = null;
    if (current) {
      current.onresult = null;
      current.onerror = null;
      current.onend = null;
      current.onstart = null;
      try {
        current.abort();
      } catch {
        // already stopped
      }
    }
    setOpen(false);
  }

  function scheduleRestart() {
    clearTimeout(restartTimer);
    if (!enabled || paused) return;
    restartTimer = setTimeout(run, restartDelay);
  }

  function giveUp(reason) {
    enabled = false;
    teardown();
    onBlocked?.(reason);
  }

  function run() {
    const Recognition = recognitionClass();
    if (!enabled || paused || recognition || hidden() || !Recognition) return;
    const rec = new Recognition();
    rec.lang = speechLang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    recognition = rec;

    let finalText = '';
    let callTimer = 0;
    let heardWords = false;
    const joinWords = (...parts) => parts.join(' ').replace(/\s+/g, ' ').trim();

    rec.onstart = () => {
      if (recognition === rec) setOpen(true);
    };
    rec.onresult = (event) => {
      if (recognition !== rec) return;
      heardWords = true;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) finalText = joinWords(finalText, piece);
        else interim = joinWords(interim, piece);
      }
      const call = findWakeCall(joinWords(finalText, interim));
      clearTimeout(callTimer);
      if (!call) {
        if (finalText.length > MAX_HEARD_CHARS) finalText = finalText.slice(-MAX_HEARD_CHARS / 2);
        return;
      }
      // Answer as soon as they stop talking: at once after the bare call,
      // after a normal pause when a question follows it.
      callTimer = setTimeout(
        () => {
          if (recognition !== rec) return;
          paused = true;
          teardown();
          onWake?.(call);
        },
        isCallToRobi(call) ? CALL_PAUSE_MS : interim ? QUESTION_PAUSE_MS + 600 : QUESTION_PAUSE_MS
      );
    };
    rec.onerror = (event) => {
      if (recognition !== rec) return;
      const error = event?.error;
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        giveUp('blocked');
        return;
      }
      // Silence and our own aborts are normal; anything else counts.
      if (error !== 'no-speech' && error !== 'aborted') failures += 1;
      if (failures >= MAX_FAILURES) giveUp('failing');
    };
    rec.onend = () => {
      if (recognition !== rec) return;
      clearTimeout(callTimer);
      recognition = null;
      setOpen(false);
      if (heardWords) failures = 0;
      // Back off while it keeps failing, so a broken service is not hammered.
      restartDelay = failures ? Math.min(MAX_RESTART_MS, RESTART_MS * 2 ** failures) : RESTART_MS;
      scheduleRestart();
    };

    try {
      rec.start();
    } catch {
      recognition = null;
      failures += 1;
      if (failures >= MAX_FAILURES) giveUp('failing');
      else scheduleRestart();
    }
  }

  const onVisibility = () => {
    if (hidden()) teardown();
    else run();
  };
  if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', onVisibility);

  return {
    start() {
      enabled = true;
      failures = 0;
      restartDelay = RESTART_MS;
      run();
    },
    stop() {
      enabled = false;
      teardown();
    },
    pause() {
      paused = true;
      teardown();
    },
    resume() {
      if (!paused) return;
      paused = false;
      run();
    },
    get enabled() {
      return enabled;
    },
    get listening() {
      return open;
    },
    destroy() {
      enabled = false;
      teardown();
      if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', onVisibility);
    },
  };
}
