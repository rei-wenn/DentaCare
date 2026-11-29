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
import { browserRecognitionLikelyBroken, listeningLang, tidyTranscript } from './robi-voice.js';
import { findWakeCall } from './robi-wake.js';
import { normalizeCommand, stripFillers } from './robi-navigator.js';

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
 * `share`: how much of a longer stretch must be his words.
 */
export function isEcho(heard, spoken = '', share = 0.8) {
  const said = words(heard);
  if (!said.length) return true;
  const voice = words(spoken);
  if (!voice.length) return false;
  if (` ${voice.join(' ')} `.includes(` ${said.join(' ')} `)) return true;
  if (said.length < 3) return false;
  const vocabulary = new Set(voice);
  return said.filter((w) => vocabulary.has(w)).length / said.length >= share;
}

/**
 * Words people say around "stop" when they cut in: "no no stop", "stop stop",
 * "wait wait wait", "okay please stop". They are the person's, not Robi's
 * echo, and never make a "stop" count for less.
 */
const CUT_IN_WORDS = new Set([
  'no', 'nope', 'hey', 'ok', 'okay', 'please', 'robi', 'stop', 'wait', 'hold', 'on',
  'quiet', 'enough', 'shh', 'hush', 'um', 'uh', 'oh', 'sorry',
]);

/**
 * Share of his words a longer stretch around a command needs. Lower than for
 * telling a whole stretch is his: the recogniser often mishears his voice
 * coming back through the speakers, and a missed "stop" is the worse mistake.
 */
const AROUND_ECHO_SHARE = 0.7;

/** True when the words heard either side of a command are his echo or the person cutting in. */
function fitsAroundCommand(part, spoken) {
  const rest = part.filter((w) => !CUT_IN_WORDS.has(w));
  return !rest.length || isEcho(rest.join(' '), spoken, AROUND_ECHO_SHARE);
}

/**
 * What the microphone can be hearing of `spoken` once `fraction` of it has
 * been said: the last few sentences said and the next one or two. The voice
 * reports its place late, or only once per sentence, so it runs either side.
 */
export function speechAround(spoken, fraction = 0, { behind = 200, ahead = 160 } = {}) {
  const text = String(spoken || '');
  if (!text) return '';
  const at = Math.round(Math.max(0, Math.min(1, Number(fraction) || 0)) * text.length);
  let from = Math.max(0, at - behind);
  let to = Math.min(text.length, at + ahead);
  // Whole words only.
  while (from > 0 && /\S/.test(text[from - 1])) from--;
  while (to < text.length && /\S/.test(text[to])) to++;
  return text.slice(from, to).trim();
}

/** "Robi, what about Saturday?" / "Hey Robi, ..." over his answer: the new question. */
function questionForRobi(heard) {
  const call = findWakeCall(heard);
  if (call) return call;
  const m = tidyTranscript(heard).match(/^(?:(?:ok|okay|um|uh|so|and)[\s,]+)?robi[\s,!.]+(.{3,})$/i);
  return m ? m[1].trim().replace(/^./, (c) => c.toUpperCase()) : null;
}

/**
 * Inflections and near-homophones of interrupt words that the browser's
 * recogniser routinely hears as the interrupt word when Robi's own voice
 * comes back through the speakers (e.g. "cancelled left out" -> "cancel left out",
 * "waiting over 2 days" -> "wait", "by day" -> "bye", "low stock" -> "low stop").
 */
const ECHO_VARIANTS = {
  cancel: /^(?:cancel(?:led|ed|ling|ing|s|lation|lations)?|counsel(?:led|ed|ing|s)?)$/,
  stop: /^(?:stop(?:ped|ping|s)?|stock(?:ed|ing|s)?)$/,
  wait: /^(?:wait(?:ed|ing|s|list)?|weight(?:ed|s)?)$/,
  pause: /^(?:paus(?:ed|ing|es)?)$/,
  bye: /^(?:bye|by|buy(?:ing|s)?)$/,
  quiet: /^(?:quiet(?:ly|er|est)?|quite)$/,
  mute: /^(?:mut(?:ed|ing|es)?|commut(?:e|ed|ing|s)?)$/,
  type: /^(?:typ(?:e|ed|es|ing))$/,
  typing: /^(?:typ(?:e|ed|es|ing))$/,
  silence: /^(?:silen(?:ce|ced|cing|t|tly))$/,
  end: /^(?:end(?:ed|ing|s)?)$/,
};

const wordEchoes = (spokenWord, targetWord) =>
  spokenWord === targetWord || (ECHO_VARIANTS[targetWord]?.test(spokenWord) ?? false);

/** True when `phraseWords` appear in order in `spokenWords` (allowing echo variants). */
function saysEchoPhrase(phraseWords, spokenWords) {
  const len = phraseWords.length;
  if (!len || spokenWords.length < len) return false;
  for (let i = 0; i <= spokenWords.length - len; i++) {
    let ok = true;
    for (let j = 0; j < len; j++) {
      if (!wordEchoes(spokenWords[i + j], phraseWords[j])) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

/**
 * True when `before` and `after` appear in `spokenWords` with exactly one word
 * between them (`before <w> after`), meaning a single-word command heard in
 * that slot is almost certainly the recogniser mishearing Robi's `<w>`.
 */
function hasSandwichedWord(before, after, spokenWords) {
  if (!before || !after || spokenWords.length < 3) return false;
  for (let i = 0; i <= spokenWords.length - 3; i++) {
    if (spokenWords[i] === before && spokenWords[i + 2] === after) return true;
  }
  return false;
}

/**
 * What an interruption heard while Robi talks asks for: { kind: 'stop' |
 * 'cancel' | 'wait' | 'end' | 'bye' | 'text' | 'mute' }, { kind: 'ask', text } for a new
 * question addressed to him, or null (his own echo, or anything else).
 *
 * His voice comes back through the speakers, so a long answer arrives as a
 * long stretch of his own words with the person's "stop" somewhere in it
 * ("…the dashboard pages stop Today Appointments…"): the words before and
 * after a command may be his echo, and so may the person's own "no", "please"
 * or a second "stop". The command itself must not be his: "Stop by the front
 * desk" said by him is not the person telling him to stop, nor is a misheard
 * inflection of his own words ("cancelled left out" heard as "cancel left out").
 *
 * `now`: the part of `spoken` he is saying around now (speechAround()). A
 * "stop" heard on its own is his only if he is saying it now: a "Stop by the
 * front desk" earlier in the answer, or still to come, never mutes the
 * person's "stop". Defaults to all of `spoken`.
 */
export function matchInterrupt(heard, spoken = '', { now = spoken } = {}) {
  const said = words(heard);
  if (!said.length) return null;
  const spokenWords = words(spoken);
  const nowWords = now === spoken ? spokenWords : words(now);
  // The newest command first, the longest wording at each place ("stop listening" over "stop").
  for (let end = said.length; end >= 1; end--) {
    for (let take = Math.min(4, end); take >= 1; take--) {
      const start = end - take;
      const phraseWords = said.slice(start, end);
      const phrase = phraseWords.join(' ');
      const control = parseControlCommand(phrase);
      if (!control || !INTERRUPT_KINDS.has(control.kind)) continue;
      // His own words, with the word heard either side of them where there is one.
      const before = said[start - 1];
      const after = said[end];
      const his =
        before || after
          ? (before && saysEchoPhrase([before, ...phraseWords], spokenWords)) ||
            (after && saysEchoPhrase([...phraseWords, after], spokenWords)) ||
            (take === 1 && hasSandwichedWord(before, after, spokenWords))
          : saysEchoPhrase(phraseWords, nowWords);
      if (his) continue;
      if (fitsAroundCommand(said.slice(0, start), spoken) && fitsAroundCommand(said.slice(end), spoken)) return control;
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
 * What Robi is saying, for the echo check: `getSpoken()` may return a string
 * (all of it) or { all, now } (all of it, and the part he is saying now).
 */
function readSpoken(getSpoken) {
  const value = getSpoken();
  if (value && typeof value === 'object') {
    const all = String(value.all || '');
    return { all, now: value.now == null ? all : String(value.now) };
  }
  const all = String(value || '');
  return { all, now: all };
}

/**
 * One listener per page, switched on and off by the chat:
 *   start()  listen (does nothing if already listening)
 *   stop()   stop listening at once
 * `getSpoken()` returns what Robi is saying, for the echo check: a string, or
 * { all, now } (see matchInterrupt).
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

  function scheduleRestart() {
    clearTimeout(restartTimer);
    if (wanted && failures < MAX_FAILURES) restartTimer = setTimeout(run, RESTART_MS);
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
    // The command waiting to act: { command, index, timer }, or null. `index`
    // is the stretch of speech (result) it was heard in.
    let pending = null;
    const drop = () => {
      if (pending) clearTimeout(pending.timer);
      pending = null;
    };

    const act = (command) => {
      if (recognition !== rec) return;
      drop();
      wanted = false;
      teardown();
      onCommand?.(command);
    };

    rec.onresult = (event) => {
      if (recognition !== rec) return;
      // Hearing anything at all means the recogniser works: earlier hiccups don't count.
      failures = 0;
      const spoken = readSpoken(getSpoken);
      // Every stretch that changed, oldest first. His voice runs on after the
      // person's "stop" and the recogniser starts a new stretch for it: that new
      // stretch of his echo never cancels the "stop" heard in the one before.
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const command = matchInterrupt(result?.[0]?.transcript || '', spoken.all, { now: spoken.now });
        if (!command) {
          // The stretch the command was heard in was heard again without it ("stop" was "stock").
          if (pending?.index === i) drop();
          continue;
        }
        if (result.isFinal) {
          act(command);
          return;
        }
        if (command.kind === 'ask') {
          // A question is sent once they stop talking.
          drop();
          pending = { command, index: i, timer: setTimeout(() => act(command), ASK_PAUSE_MS) };
          continue;
        }
        // His voice keeps adding words after the person's "stop": that never
        // holds the stop back. It acts on time, or at once when the stretch ends.
        if (pending && pending.command.kind === command.kind && pending.index === i) continue;
        drop();
        pending = { command, index: i, timer: setTimeout(() => act(command), COMMAND_PAUSE_MS) };
      }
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
      // A "stop" still waiting when the session ends was heard: it still counts.
      const waiting = pending && pending.command.kind !== 'ask' ? pending.command : null;
      drop();
      recognition = null;
      if (waiting && wanted) {
        wanted = false;
        onCommand?.(waiting);
        return;
      }
      // Chrome ends a session by itself now and then: keep listening while wanted.
      scheduleRestart();
    };

    try {
      rec.start();
    } catch {
      // The microphone was still busy (the chat's own mic or "Hi Robi" letting
      // go of it): try again in a moment rather than going deaf for the whole answer.
      recognition = null;
      failures += 1;
      scheduleRestart();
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

