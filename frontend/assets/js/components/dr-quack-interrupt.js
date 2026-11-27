// Robi — interrupting him, and his own controls.
//
// parseControlCommand(): "stop", "wait", "mute", "say that again", "end the
// voice chat", "switch to text", "new chat", "close the chat". These run Robi
// himself, so they are answered in the browser at once, never sent to the
// assistant, and they work even while a reply is still coming.
//
// createInterruptListener(): while Robi talks (or works on an answer in a
// voice conversation) the chat's own mic is closed, so he never hears himself.
// This listener keeps an ear open just for an interruption: "stop", "wait",
// "be quiet", "stop listening", or a new question addressed to him ("Robi,
// what about Saturday?"). What he is saying is checked against what it hears,
// so his own voice coming back through the speakers never counts.
//
// Only the browser's own recogniser is used, as for "Hi Robi", and only on
// desktop browsers: on phones, opening a recogniser cuts the voice off.
import { browserRecognitionLikelyBroken, listeningLang, tidyTranscript } from './dr-quack-voice.js';
import { findWakeCall } from './dr-quack-wake.js';
import { normalizeCommand, stripFillers } from './dr-quack-navigator.js';

// Patterns run on normalizeCommand() text: lower case, no apostrophes ("thats", "im").
const CONTROL_PATTERNS = [
  [
    'end',
    /^(?:stop listening|stop the (?:voice )?(?:chat|conversation)|end (?:the |this |our )?(?:voice )?(?:chat|conversation|call|session)|end voice(?: chat| mode)?|hang up|turn off (?:the |your )?(?:mic|microphone))$/,
  ],
  // "Goodbye": a goodbye back, and a voice conversation ends with it.
  ['bye', /^(?:(?:good ?)?bye(?: bye)?|see you(?: later| soon)?|thats all(?: for(?: now| today)?| i need)?|im done(?: talking)?|were done)$/],
  // ("let me type" reaches here as "type": the lead-in is dropped first.)
  ['text', /^(?:switch|change|go back|go) to (?:text|typing|text mode|the keyboard)$|^(?:type|typing|text mode)$/],
  ['voice', /^(?:switch|change|go) to voice(?: mode)?$|^(?:turn on (?:the |your )?(?:mic|microphone)|use (?:your )?voice|voice mode)$/],
  ['mute', /^(?:mute|mute (?:yourself|your voice|the voice|robi)|go silent|stop reading (?:aloud|out loud)|no more voice)$/],
  ['unmute', /^(?:unmute|unmute (?:yourself|your voice|the voice|robi)|speak out loud|read (?:it )?(?:aloud|out loud)|turn (?:the |your )?(?:voice|sound) (?:back )?on)$/],
  ['repeat', /^(?:repeat|repeat (?:that|it|yourself|the answer|your answer|what you said)|say (?:that|it) again|come again|what did you (?:just )?say|pardon(?: me)?|sorry what)$/],
  ['new_chat', /^(?:new chat|start (?:a )?new (?:chat|conversation)|clear (?:the |this )?(?:chat|conversation)|start over|reset (?:the )?chat)$/],
  ['minimize', /^(?:close|hide|minimi[sz]e) (?:the |this |your )?(?:chat|chat window|chat panel|chat box|panel|assistant|robi)$|^(?:close yourself|go away)$/],
  // "Open the chat" (or "Robi, open", which arrives as "open"): the chat panel, never opening hours.
  [
    'open',
    /^(?:open|open up|(?:open|show|bring up|bring back|pull up|maximi[sz]e) (?:me )?(?:the |this |your )?(?:chat|chat window|chat panel|chat box|panel|assistant|conversation)|come back|show yourself)$/,
  ],
  ['stop', /^(?:stop|stop it|stop there|stop talking|stop speaking|stop reading|no stop|quiet|be quiet|quiet please|silence|shush|hush|shh+|shut up|enough|thats enough)$/],
  // Like "stop", but only while there is something to stop: otherwise "cancel"
  // or "never mind" is a reply in the conversation ("cancel" my visit).
  ['cancel', /^(?:cancel|cancel that|never ?mind|forget it|forget about it|no thanks|thats it)$/],
  [
    'wait',
    /^(?:wait|wait wait|wait a (?:sec|second|moment|minute)|hold on|hold up|hang on|pause|one (?:sec|second|moment)|just a (?:sec|second|moment|minute)|give me a (?:sec|second|moment|minute))$/,
  ],
];

/** Robi's controls an interruption may carry out while he is talking or thinking. */
const INTERRUPT_KINDS = new Set(['stop', 'cancel', 'wait', 'end', 'bye', 'text', 'mute']);

/**
 * The control in a message ("stop", "say that again", "end the voice chat"),
 * as { kind }, or null when it isn't one. Only the whole message counts, so
 * "stop the bleeding" or "how do I end my booking" are never controls.
 */
export function parseControlCommand(message) {
  const raw = String(message || '');
  if (raw.length > 60) return null;
  const q = stripFillers(normalizeCommand(tidyTranscript(raw)).replace(/^robi\s+/, ''));
  if (!q) return null;
  for (const [kind, pattern] of CONTROL_PATTERNS) {
    if (pattern.test(q)) return { kind };
  }
  return null;
}

const words = (text) => normalizeCommand(text).split(' ').filter(Boolean);

/**
 * True when what was heard is Robi's own voice coming back through the
 * speakers: its words appear, in order, in what he is saying (or almost all
 * of a longer stretch do, allowing for words the recogniser got wrong).
 */
export function isEcho(heard, spoken = '') {
  const said = words(heard);
  if (!said.length) return true;
  const voice = words(spoken);
  if (!voice.length) return false;
  if (` ${voice.join(' ')} `.includes(` ${said.join(' ')} `)) return true;
  if (said.length < 3) return false;
  const vocabulary = new Set(voice);
  return said.filter((w) => vocabulary.has(w)).length / said.length >= 0.8;
}

/** "Robi, what about Saturday?" / "Hey Robi, ..." over his answer: the new question. */
function questionForRobi(heard) {
  const call = findWakeCall(heard);
  if (call) return call;
  const m = tidyTranscript(heard).match(/^(?:(?:ok|okay|um|uh|so|and)[\s,]+)?robi[\s,!.]+(.{3,})$/i);
  return m ? m[1].trim().replace(/^./, (c) => c.toUpperCase()) : null;
}

/** True when `phrase` (normalised words) is said, word for word, somewhere in `spoken`. */
const saysPhrase = (phrase, spoken) => ` ${words(spoken).join(' ')} `.includes(` ${phrase} `);

/**
 * What an interruption heard while Robi talks asks for: { kind: 'stop' |
 * 'cancel' | 'wait' | 'end' | 'bye' | 'text' | 'mute' }, { kind: 'ask', text } for a new
 * question addressed to him, or null (his own echo, or anything else).
 *
 * His voice comes back through the speakers, so a long answer arrives as a
 * long stretch of his own words with the person's "stop" somewhere in it
 * ("…the dashboard pages stop Today Appointments…"): the words before and
 * after a command may be his echo. The command itself must not be his: "Stop
 * by the front desk" said by him is not the person telling him to stop.
 */
export function matchInterrupt(heard, spoken = '') {
  const said = words(heard);
  if (!said.length) return null;
  const echo = (part) => !part.length || isEcho(part.join(' '), spoken);
  // The newest command first, the longest wording at each place ("stop listening" over "stop").
  for (let end = said.length; end >= 1; end--) {
    for (let take = Math.min(4, end); take >= 1; take--) {
      const start = end - take;
      const phrase = said.slice(start, end).join(' ');
      const control = parseControlCommand(phrase);
      if (!control || !INTERRUPT_KINDS.has(control.kind)) continue;
      // His own words, with the word heard either side of them where there is one.
      const before = said[start - 1];
      const after = said[end];
      const his =
        before || after
          ? (before && saysPhrase(`${before} ${phrase}`, spoken)) || (after && saysPhrase(`${phrase} ${after}`, spoken))
          : saysPhrase(phrase, spoken);
      if (his) continue;
      if (echo(said.slice(0, start)) && echo(said.slice(end))) return control;
    }
  }
  if (isEcho(heard, spoken)) return null;
  const question = questionForRobi(heard);
  if (question) return { kind: 'ask', text: question };
  return null;
}

/** True where Robi can listen for an interruption while he talks. */
export function interruptSupported(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (typeof window === 'undefined' || !(window.SpeechRecognition || window.webkitSpeechRecognition)) return false;
  if (!nav || browserRecognitionLikelyBroken(nav)) return false;
  const ua = String(nav.userAgent || '');
  // Phones and tablets switch the audio to "recording" and cut the voice off.
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return false;
  if (/Macintosh/.test(ua) && Number(nav.maxTouchPoints) > 1) return false;
  return true;
}

/** Silence after a question addressed to Robi before it is sent. */
const ASK_PAUSE_MS = 1300;
/** How soon a heard "stop" acts: just long enough to know it isn't "stop it, and…". */
const COMMAND_PAUSE_MS = 180;
const RESTART_MS = 300;
const MAX_FAILURES = 5;

/**
 * One listener per page, switched on and off by the chat:
 *   start()  listen (does nothing if already listening)
 *   stop()   stop listening at once
 * `getSpoken()` returns what Robi is saying now, for the echo check.
 * `onCommand(command)` gets what matchInterrupt() found; the listener stops
 * itself after each command, and the chat starts it again when needed.
 */
export function createInterruptListener({ lang, getSpoken = () => '', onCommand } = {}) {
  const Recognition = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
  const speechLang = listeningLang(lang || (typeof document !== 'undefined' ? document.documentElement.lang : ''));
  let wanted = false;
  let recognition = null;
  let restartTimer = 0;
  let failures = 0;

  function teardown() {
    clearTimeout(restartTimer);
    const current = recognition;
    recognition = null;
    if (!current) return;
    current.onresult = null;
    current.onerror = null;
    current.onend = null;
    try {
      current.abort();
    } catch {
      // already stopped
    }
  }

  function run() {
    if (!wanted || recognition || !Recognition) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const rec = new Recognition();
    rec.lang = speechLang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    recognition = rec;
    let actTimer = 0;
    // The control already waiting to act ('' when none).
    let pending = '';

    const act = (command) => {
      if (recognition !== rec) return;
      wanted = false;
      teardown();
      onCommand?.(command);
    };

    rec.onresult = (event) => {
      if (recognition !== rec) return;
      // Only the newest stretch of speech: earlier ones were heard and let go.
      const latest = event.results[event.results.length - 1];
      const heard = latest?.[0]?.transcript || '';
      const command = matchInterrupt(heard, getSpoken());
      if (!command) {
        clearTimeout(actTimer);
        pending = '';
        return;
      }
      if (command.kind === 'ask') {
        clearTimeout(actTimer);
        pending = '';
        // A question is sent once they stop talking.
        if (latest.isFinal) act(command);
        else actTimer = setTimeout(() => act(command), ASK_PAUSE_MS);
        return;
      }
      // His voice keeps adding words after the person's "stop": that never
      // holds the stop back. It acts on time, or at once when the stretch ends.
      if (pending === command.kind && !latest.isFinal) return;
      clearTimeout(actTimer);
      pending = command.kind;
      actTimer = setTimeout(() => act(command), latest.isFinal ? 0 : COMMAND_PAUSE_MS);
    };
    rec.onerror = (event) => {
      if (recognition !== rec) return;
      const error = event?.error;
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        wanted = false;
        teardown();
        return;
      }
      if (error !== 'no-speech' && error !== 'aborted') failures += 1;
    };
    rec.onend = () => {
      if (recognition !== rec) return;
      clearTimeout(actTimer);
      recognition = null;
      // Chrome ends a session by itself now and then: keep listening while wanted.
      if (wanted && failures < MAX_FAILURES) restartTimer = setTimeout(run, RESTART_MS);
    };

    try {
      rec.start();
    } catch {
      recognition = null;
      failures += 1;
    }
  }

  return {
    start() {
      if (wanted && recognition) return;
      wanted = true;
      failures = 0;
      run();
    },
    stop() {
      wanted = false;
      teardown();
    },
    get listening() {
      return !!recognition;
    },
  };
}

