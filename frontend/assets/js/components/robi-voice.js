// Robi — speech in and out.
//
//   listen()  speech-to-text. Two engines:
//             - the browser's recogniser (Web Speech API): live words as you talk;
//             - a recorder fallback: records the clip on the device and sends it
//               to the assistant's /transcribe route. Used where the built-in
//               recogniser does not work (Brave, Opera, Electron apps, Chromium
//               without Google's speech service: they fail with "network") and
//               switched to automatically when the recogniser fails that way.
//   speak()   text-to-speech in ONE voice, "Jarvis": a formal British (en-GB)
//             male, pitch 0.88, rate 1.06. Always the browser's own speech
//             engine (Web Speech API), never server audio, so a reply can't
//             switch voices halfway. The British voice is chosen once and kept
//             for every message (see pickAssistantVoice).
//
// The network calls themselves are injected (`server.transcribe`,
// see robi-client.js). Recordings are sent once for transcription and
// never stored. No innerHTML.

const SpeechRecognitionImpl =
  typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition || null : null;

const STT_ENGINE_KEY = 'dentacare:robi-stt-engine';

/**
 * Browsers that expose the recogniser but cannot reach a speech service, so
 * it always fails with "network". The recorder is used there from the start.
 */
export function browserRecognitionLikelyBroken(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav) return true;
  const ua = String(nav.userAgent || '');
  if (nav.brave || /\bElectron\/|\bClaude\/|\bOPR\/|\bVivaldi\b|\bDuckDuckGo\//.test(ua)) return true;
  // Chromium-based browsers report their brand; only Google Chrome and
  // Microsoft Edge ship a working speech service behind the recogniser.
  const brands = nav.userAgentData?.brands;
  if (Array.isArray(brands) && brands.length && brands.some((b) => /chromium/i.test(b.brand || ''))) {
    return !brands.some((b) => /^(Google Chrome|Microsoft Edge)$/i.test(b.brand || ''));
  }
  return false;
}

function canRecord() {
  return (
    typeof window !== 'undefined' &&
    typeof window.MediaRecorder === 'function' &&
    !!navigator.mediaDevices?.getUserMedia
  );
}

/** What this browser can do. Voice mode still works for replies when only TTS exists. */
export function getSpeechSupport() {
  // Replies are only ever spoken by the browser's own engine (the Jarvis voice).
  const tts =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance === 'function';
  return { stt: !!SpeechRecognitionImpl || canRecord(), tts };
}

/**
 * Same voice for everyone: a little lower than the device default, at a
 * brisk, crisp conversational pace (a touch quicker than the default, still
 * clear), the way Jarvis talks. Below 1.0 it dragged.
 */
export const JARVIS_VOICE = Object.freeze({ pitch: 0.88, rate: 1.06 });

/** Every style is the same Jarvis delivery, so patients and staff hear one voice. */
export const VOICE_STYLES = Object.freeze({
  cheerful: JARVIS_VOICE,
  briefing: JARVIS_VOICE,
});

const DAY_NAMES = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

const DIGIT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const sayDigits = (digits) => [...digits].map((d) => DIGIT_WORDS[Number(d)]).join(' ');

/**
 * Speech engines, British voices most of all, read a 0 as the letter "oh"
 * wherever they say digits one at a time. Each of those zeros is written as
 * the word "zero" so it can't be heard as O:
 * - phone numbers (10 or more digits), digit by digit, group by group;
 * - digits after a decimal point: "1.05" is "1 point zero five", "0.5" is "zero point five";
 * - minutes after the hour: "10:05" is "10 zero 5";
 * - digits joined to letters, as in codes and emails: "B205", "clinic01@gmail.com";
 * - any other number that starts with 0: "0", "0917".
 * Whole amounts, times on the hour and dates ("800 pesos", "9:00 AM",
 * "2026-01-05") are left as they are.
 */
export function speakZeros(input) {
  return String(input ?? '')
    .replace(/(?<![\w+])(\+?\(?\d[\d ()-]{8,}\d)(?!\w)/g, (match) => {
      const groups = match.split(/\D+/).filter(Boolean);
      if (groups.join('').length < 10) return match;
      return `${match.startsWith('+') ? 'plus ' : ''}${groups.map(sayDigits).join(', ')}`;
    })
    // Decimals, but not dates or versions with more than one dot ("29.11.2026", "1.2.3").
    .replace(/(?<![\d.])(\d+)\.(\d+)(?!\.?\d)/g, (match, whole, fraction) =>
      whole.startsWith('0') || fraction.includes('0')
        ? `${whole.startsWith('0') ? sayDigits(whole) : whole} point ${sayDigits(fraction)}`
        : match
    )
    .replace(/(?<![\d:])(\d{1,2}):0([1-9])(?![\d:])/g, (_m, hour, minute) => `${hour} zero ${minute}`)
    .replace(/(?<=\p{L})\d+/gu, (digits, at, text) =>
      digits.includes('0') ? ` ${sayDigits(digits)}${/\p{L}/u.test(text[at + digits.length] ?? '') ? ' ' : ''}` : digits
    )
    .replace(/(?<![\d.:,/-])0\d*(?![\d:/]|[.-]\d)/g, sayDigits);
}

/**
 * Mirrors the server's toSpeechText(): strip markdown, links, bullets and
 * symbols so the reply sounds natural. Used when the server sent no `speech`
 * (offline answers, local confirmations).
 */
export function toSpeakable(input, maxChars = 600) {
  let text = String(input ?? '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[*_`#>~|]+/g, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/₱\s?([\d,]+(?:\.\d+)?)/g, (_m, n) => `${n} pesos`)
    .replace(/\bP(?:HP|hp)\s?([\d,]+(?:\.\d+)?)/g, (_m, n) => `${n} pesos`)
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/(\d|[AP]M)\s*–\s*(\d)/g, '$1 to $2')
    .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s*[–-]\s*(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g, '$1 to $2')
    .replace(/\s+[–—]\s+/g, ', ')
    .replace(/\bAsia\/Manila\b/g, 'Manila time')
    .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g, (d) => DAY_NAMES[d])
    .replace(/\s+·\s+/g, '. ');
  text = speakZeros(text);

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[•\-–·]\s*|\d+[.)]\s+)/, '').trim())
    .filter(Boolean)
    .map((line) => (/[.!?:,;]$/.test(line) ? line : `${line}.`));
  text = lines.join(' ').replace(/\s{2,}/g, ' ').replace(/\s+([.,!?;:])/g, '$1').trim();

  if (text.length > maxChars) {
    const cut = text.slice(0, maxChars);
    const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    text = `${(stop > 80 ? cut.slice(0, stop + 1) : cut).trim()} The rest is on your screen.`;
  }
  return text;
}

/** How long a sentence waits for word timings before it is shown whole. */
const SENTENCE_FALLBACK_MS = 600;
/** How long the first reply waits for the browser to list its voices (Chrome loads them late). */
const VOICE_WAIT_MS = 1000;

/**
 * Splits a reply into a short lead (the first sentence or two, at least
 * `minLead` characters) and the rest. The lead is voiced first, so sound
 * starts quickly, while the rest is generated as the lead plays.
 */
export function splitLead(text, minLead = 40) {
  const sentences = splitForSpeech(text, 1);
  if (sentences.length < 2) return sentences.length ? [String(text).trim()] : [];
  let lead = '';
  let i = 0;
  while (i < sentences.length && lead.length < minLead) lead = lead ? `${lead} ${sentences[i++]}` : sentences[i++];
  const rest = sentences.slice(i).join(' ');
  return rest ? [lead, rest] : [lead];
}

// ---------- Transcripts ----------

// How "Robi" comes out of speech recognisers when people say it:
// "Robbie", "Roby", "Robie", "Robee", "Rowby"…
const ROBI_HEARD = String.raw`ro[we]?b+(?:i|ie|y|ee|ey)`;
const ROBI_RE = new RegExp(String.raw`\b${ROBI_HEARD}\b`, 'gi');

/**
 * Tidies what the recogniser heard so the chat shows what the person said:
 * "robbie", "roby" or "rowby" is "Robi", "dr casalme" is "Dr. Casalme",
 * "doctor" before a name is "Dr.", and "doctor" on its own stays "doctor".
 * Never adds words of its own.
 */
export function tidyTranscript(input) {
  let text = String(input ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  text = text
    .replace(ROBI_RE, 'Robi')
    // "Doctor Casalme" / "doktor Casalme": the title before a capitalised name.
    // (No `i` flag: it would let \p{Lu} match lower case too.)
    .replace(/\b[Dd](?:octor|octer|oktor|okter|aktor|akter)\s+(?=\p{Lu})/gu, 'Dr. ')
    // The bare abbreviation is always the title, and a name follows it: "dr kasal me" is "Dr. Kasal me".
    .replace(/\bdr\b\.?\s*(\p{L})/giu, (_m, first) => `Dr. ${first.toUpperCase()}`)
    // Any other mis-spelling of the plain word: "docter", "dakter".
    .replace(/\b(?:docter|dokter|daktor|dakter)\b/gi, (m) => (/^\p{Lu}/u.test(m) ? 'Doctor' : 'doctor'))
    .replace(/\s+([,.!?])/g, '$1');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * True when the whole message just calls Robi: "Hi Robi", "hey
 * robbie", "Good morning, Robi", "Robi?". Nothing else is
 * coming, so it is sent (and answered) without the usual pause.
 */
export function isCallToRobi(input) {
  return /^((hi|hello|helo|hallo|hey|hiya|yo|good (morning|afternoon|evening|day))[\s,!.]+(there[\s,!.]+)?)?robi[\s,!.?~]*$/i.test(
    tidyTranscript(input)
  );
}

/** Length of the word starting at `index` (for engines that omit charLength). */
export function wordLengthAt(text, index) {
  const m = String(text).slice(index).match(/^\S+/);
  return m ? m[0].length : 0;
}

/**
 * Names the speech engine says wrong, spelled the way they should sound:
 * read as English, "Casalme" lost its last syllable ("casalm").
 */
export const SAY_NAMES_AS = Object.freeze({ casalme: 'Casal-me' });
const SAY_NAMES_RE = new RegExp(`\\b(?:${Object.keys(SAY_NAMES_AS).join('|')})\\b`, 'gi');

/**
 * The words handed to the speech engine, with the names in SAY_NAMES_AS
 * respelled. The shown text keeps the real spelling; `toShown` maps a place in
 * the respelled words back to the same place in the original, so the words on
 * screen still keep up with the voice.
 */
export function respellForSpeech(input) {
  const text = String(input ?? '');
  const shifts = [];
  let extra = 0;
  const said = text.replace(SAY_NAMES_RE, (word, at) => {
    const say = SAY_NAMES_AS[word.toLowerCase()];
    extra += say.length - word.length;
    shifts.push([at + word.length + extra, extra]);
    return say;
  });
  const toShown = (index) => {
    let back = 0;
    for (const [from, by] of shifts) if (index >= from) back = by;
    return Math.min(Math.max(0, index - back), text.length);
  };
  return { said, toShown };
}

/** Long utterances get cut off in some browsers; speak sentence-sized pieces instead. */
export function splitForSpeech(text, maxLen = 180) {
  // "Dr. De Guzman", "9 a.m. today", "e.g. braces": not the end of a sentence.
  // Nor is a dot with no space after it: "1234.05 pesos" or "gmail.com" stays
  // in one piece, so "05" is never said on its own as "oh five".
  const sentences = [];
  for (const piece of String(text || '').match(/(?:[^.!?]|[.!?](?=\S))+[.!?]*\s*/g) || []) {
    const prev = sentences[sentences.length - 1];
    if (prev && /(?:\b(?:dr|dra|mr|mrs|ms|st|vs|no|a\.m|p\.m|e\.g|i\.e)|\b[a-z])\.\s*$/i.test(prev)) {
      sentences[sentences.length - 1] = prev + piece;
    } else {
      sentences.push(piece);
    }
  }
  // Chrome's network voices silently stop if a single utterance runs past ~15s
  // (~220+ characters). Break unusually long sentences at clause boundaries.
  const clauses = [];
  for (const s of sentences) {
    if (s.length <= 220) {
      clauses.push(s);
      continue;
    }
    let rest = s;
    while (rest.length > 220) {
      const slice = rest.slice(0, 220);
      const cut = Math.max(slice.lastIndexOf('; '), slice.lastIndexOf(': '), slice.lastIndexOf(', '));
      const at = cut >= 60 ? cut + 2 : slice.lastIndexOf(' ') + 1;
      if (at <= 0) break;
      clauses.push(rest.slice(0, at));
      rest = rest.slice(at);
    }
    if (rest) clauses.push(rest);
  }
  const chunks = [];
  let current = '';
  for (const s of clauses) {
    if ((current + s).length > maxLen && current) {
      chunks.push(current.trim());
      current = '';
    }
    current += s;
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

const FEMALE_NAMES = /(emily|moira|sonia|libby|maisie|hollie|abbie|bella|olivia|amy|serena|kate|fiona|aria|jenny|ava|emma|michelle|natasha|clara|samantha|karen|tessa|zira|rosa|female|google uk english female)/i;
const MALE_NAMES = /(connor|david|mark|guy|james|daniel|george|ryan|thomas|william|eric|roger|christopher|andrew|brian|alfie|elliot|ethan|noah|oliver|arthur|\bmale\b)/i;

/** The voices Jarvis should be, in order, when the device has them. */
const JARVIS_NAMES = /\b(daniel|george|arthur)\b/i;

const isBritish = (v) => {
  const lang = String(v?.lang || '').toLowerCase().replace('_', '-');
  return lang === 'en-gb' || lang === 'en-uk' || /\buk\b|british|united kingdom/i.test(`${v?.name || ''} ${v?.voiceURI || ''}`);
};

/**
 * How well a voice fits Jarvis: 3 = Daniel, George or Arthur in British
 * English; 2 = another British male voice (Ryan, Thomas, "UK English Male");
 * 1 = a British voice that doesn't say it is female; 0 = not Jarvis.
 */
export function jarvisTier(v) {
  if (!v || !isBritish(v)) return 0;
  const name = `${v.name || ''} ${v.voiceURI || ''}`;
  // Female first: "Female" contains "male".
  if (FEMALE_NAMES.test(name)) return 0;
  if (JARVIS_NAMES.test(name)) return 3;
  if (MALE_NAMES.test(name)) return 2;
  return 1;
}

/**
 * Picks the Jarvis voice: strictly a British English male voice when the
 * device has one (Daniel, George, Arthur first), natural or neural over
 * robotic within the same tier. Only a device with no British male voice at
 * all gets the closest other English voice, a male one wherever one exists.
 */
export function pickAssistantVoice(voices, lang = 'en-PH') {
  const list = Array.from(voices || []).filter((v) => /^en([-_]|$)/i.test(v.lang || ''));
  if (!list.length) return null;
  const quality = (v) =>
    (/natural|neural|online|enhanced|premium/i.test(`${v.name || ''} ${v.voiceURI || ''}`) ? 2 : 0) + (v.localService ? 0.5 : 0);
  const british = list.filter((v) => jarvisTier(v) > 0);
  if (british.length) {
    return british.slice().sort((a, b) => jarvisTier(b) - jarvisTier(a) || quality(b) - quality(a))[0];
  }
  // No British voice on this device: the nearest match, so there is still a voice.
  const wanted = String(lang).toLowerCase().replace('_', '-');
  const score = (v) => {
    const name = `${v.name || ''} ${v.voiceURI || ''}`;
    const vLang = String(v.lang || '').toLowerCase().replace('_', '-');
    let s = quality(v) * 2;
    if (vLang === 'en-ie' || vLang === 'en-au' || vLang === 'en-nz') s += 3;
    else if (vLang === wanted) s += 2;
    else if (/^en-(us|ph)/.test(vLang)) s += 1;
    if (vLang === 'en-gb') s += 9;
    if (FEMALE_NAMES.test(name)) s -= 8;
    else if (MALE_NAMES.test(name)) s += 6;
    return s;
  };
  return list.slice().sort((a, b) => score(b) - score(a))[0];
}

/** @deprecated kept for older imports; same ranking as pickAssistantVoice. */
export const pickFriendlyVoice = pickAssistantVoice;

/** The recorder format this browser can produce that the server accepts. */
export function pickRecorderMime(isTypeSupported = (t) => window.MediaRecorder?.isTypeSupported?.(t)) {
  const candidates = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg'];
  return candidates.find((t) => {
    try {
      return isTypeSupported(t);
    } catch {
      return false;
    }
  }) || '';
}

const ERROR_MESSAGES = {
  'not-allowed': 'Microphone access is blocked. Allow it in your browser’s site settings, or type instead.',
  'service-not-allowed': 'Voice input isn’t allowed on this page. You can type instead.',
  'audio-capture': 'I can’t find a microphone. Check it’s plugged in, or type instead.',
  'no-speech': 'I didn’t catch that. Tap the mic and try again.',
  network: 'Voice input couldn’t reach the speech service. You can type instead.',
  'language-not-supported': 'Voice input isn’t available in this language here. You can type instead.',
};

/** Recogniser failures the recorder engine can work around. */
const SWITCH_TO_RECORDER = new Set(['network', 'service-not-allowed', 'language-not-supported']);
/** Silence after speech that ends a spoken message. */
const PAUSE_AFTER_SPEECH_MS = 1500;
/** Silence after "Hi Robi" on its own: a call, answered soon, after the breath before a command. */
const PAUSE_AFTER_CALL_MS = 800;
/**
 * Below this the recogniser is guessing: treated as not caught rather than
 * sent. Low on purpose (Chrome's real words sit around 0.6 to 0.95); a
 * confidence of 0 means the browser doesn't report one, and is ignored.
 */
const MIN_CONFIDENCE = 0.2;

function readStickyEngine() {
  try {
    return sessionStorage.getItem(STT_ENGINE_KEY);
  } catch {
    return null;
  }
}

function writeStickyEngine(value) {
  try {
    sessionStorage.setItem(STT_ENGINE_KEY, value);
  } catch {
    // storage blocked: the choice lasts for this page only
  }
}

/**
 * One controller per panel.
 *   onInterim(text)  live partial transcript while listening ('' to clear)
 *   onFinal(text)    the finished transcript (non-empty)
 *   onState(state)   { listening, speaking, transcribing }
 *   onError(message) a friendly message for the status line
 *   onNothingHeard() listening ended with nothing usable to send: the person
 *                    tapped the mic and said nothing, or made a sound the
 *                    recogniser couldn't turn into words (or barely trusted).
 *                    Never after cancelListening() (End, Escape, "stop"), nor
 *                    when the person closed the mic themselves without a sound.
 *   server           { transcribe(blob, mimeType) -> { ok, text } | { ok: false, unavailable? } }
 *                    Speech out never uses the server: always the browser's Jarvis voice.
 */
/**
 * The language to listen in. A bare "en" (the page's lang) makes Chrome and
 * Edge use US English, which mishears Philippine accents and Filipino names
 * ("Casalme", "De Guzman"); Philippine English hears them far better.
 */
export function listeningLang(lang) {
  const value = String(lang || '').trim();
  return !value || /^en$/i.test(value) ? 'en-PH' : value;
}

export function createVoiceIO({ lang, onInterim, onFinal, onState, onError, onNothingHeard, server = null } = {}) {
  const support = getSpeechSupport();
  const synth =
    typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function'
      ? window.speechSynthesis
      : null;
  const speechLang = listeningLang(lang || document.documentElement.lang);
  // What the browser's recogniser listens in (falls back to en-US if it lacks en-PH).
  let recognitionLang = speechLang;

  let listening = false;
  let speaking = false;
  let transcribing = false;
  let deviceVoice = null;
  let speakToken = 0;
  // Utterances handed to the engine that haven't ended yet. The engine's own
  // `speaking` / `pending` flags can read false while a voice is still loading
  // (network voices), so stopping never relies on them alone.
  const queued = new Set();
  let listenToken = 0;
  // The listen the person closed with the mic button (stopListening).
  let stopAskedToken = -1;
  let recognition = null;
  let recorder = null; // { stop(send), abort() }
  let serverSttOff = !server?.transcribe;
  let sttFailures = 0;

  const emit = () => onState?.({ listening, speaking, transcribing });

  /**
   * Listening ended with nothing to send. Silence stays quiet when the person
   * closed the mic themselves, or when Robi opened it by himself
   * (`quietIfSilent`: a voice conversation waiting for them to talk);
   * anything heard but not understood is always said.
   */
  function missed(token, opts, heardSound) {
    onInterim?.('');
    if (!heardSound && (opts.quietIfSilent || token === stopAskedToken)) return;
    onNothingHeard?.();
  }

  // Once a British (Jarvis) voice is chosen it is kept for every message.
  // The browser can re-list its voices (new objects, same voices), so the
  // chosen one is found again by its id rather than re-ranked.
  function refreshVoice() {
    if (!synth) return;
    const voices = synth.getVoices();
    if (deviceVoice && jarvisTier(deviceVoice) > 0) {
      const same = voices.find((v) => v.voiceURI === deviceVoice.voiceURI && v.name === deviceVoice.name);
      if (same) {
        deviceVoice = same;
        return;
      }
    }
    deviceVoice = pickAssistantVoice(voices, speechLang) || deviceVoice;
  }
  if (synth) {
    refreshVoice();
    synth.addEventListener?.('voiceschanged', refreshVoice);
  }

  /**
   * Chrome lists its voices a moment after the page loads; speaking before
   * then uses the default (often American) voice. The first reply waits
   * briefly for the list so it is Jarvis too.
   */
  function voiceReady() {
    refreshVoice();
    if (!synth || deviceVoice) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        synth.removeEventListener?.('voiceschanged', done);
        refreshVoice();
        resolve();
      };
      const timer = setTimeout(done, VOICE_WAIT_MS);
      synth.addEventListener?.('voiceschanged', done);
    });
  }

  function sttEngine() {
    const recorderOk = canRecord() && !serverSttOff;
    if (!SpeechRecognitionImpl) return recorderOk ? 'recorder' : null;
    if (recorderOk && (readStickyEngine() === 'recorder' || browserRecognitionLikelyBroken())) return 'recorder';
    return 'browser';
  }

  // ---------- Speech-to-text ----------
  /**
   * `quietIfSilent`: when nothing is said, stop without an "I didn't catch
   * that" (used when Robi opens the mic by himself after a greeting).
   */
  function listen({ quietIfSilent = false } = {}) {
    if (listening || transcribing) return true;
    stopSpeaking();
    const engine = sttEngine();
    if (engine === 'recorder') return listenWithRecorder({ quietIfSilent });
    if (engine === 'browser') return listenWithBrowser({ quietIfSilent });
    onError?.('Voice input isn’t supported in this browser. You can still type, and I’ll talk back.');
    return false;
  }

  function listenWithBrowser(opts = {}) {
    const token = ++listenToken;
    recognition = new SpeechRecognitionImpl();
    recognition.lang = recognitionLang;
    recognition.interimResults = true;
    // Left to itself the recogniser stops at the first short pause, cutting
    // people off mid-sentence. Keep it open and stop after a real pause
    // instead (not on Android, where continuous mode repeats words).
    const keepListening = !/Android/i.test(typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
    recognition.continuous = keepListening;
    recognition.maxAlternatives = 1;

    let finalText = '';
    let lastInterim = '';
    let failed = false;
    let heardAnything = false;
    // Any sound at all reached the recogniser (it may still find no words).
    let heardSound = false;
    let bestConfidence = 0;
    let switching = false;
    let retryInUsEnglish = false;
    let pauseTimer = 0;
    const joinWords = (...parts) => parts.join(' ').replace(/\s+/g, ' ').trim();
    recognition.onresult = (event) => {
      heardAnything = true;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          finalText = joinWords(finalText, piece);
          bestConfidence = Math.max(bestConfidence, Number(event.results[i][0]?.confidence) || 0);
        } else interim = joinWords(interim, piece);
      }
      lastInterim = interim;
      const heard = tidyTranscript(joinWords(finalText, interim));
      onInterim?.(heard);
      if (keepListening) {
        // Mid-word (interim) waits longer than after a finished phrase, and
        // "Hi Robi" on its own hardly waits at all.
        clearTimeout(pauseTimer);
        const current = recognition;
        pauseTimer = setTimeout(
          () => {
            if (token === listenToken && current === recognition) current?.stop();
          },
          isCallToRobi(heard) ? PAUSE_AFTER_CALL_MS : interim ? PAUSE_AFTER_SPEECH_MS + 600 : PAUSE_AFTER_SPEECH_MS
        );
      }
    };
    recognition.onsoundstart = () => {
      heardSound = true;
    };
    recognition.onspeechstart = () => {
      heardSound = true;
    };
    recognition.onerror = (event) => {
      if (event.error === 'aborted') return;
      // Nothing came through: not a failure; onend says it wasn't caught.
      if (event.error === 'no-speech') return;
      failed = true;
      if (event.error === 'language-not-supported' && recognitionLang !== 'en-US' && !heardAnything) {
        // This browser has no Philippine English: listen in US English instead.
        recognitionLang = 'en-US';
        retryInUsEnglish = true;
        return;
      }
      if (SWITCH_TO_RECORDER.has(event.error) && !heardAnything && canRecord() && !serverSttOff) {
        // The built-in recogniser can't work here: use the recorder from now on.
        writeStickyEngine('recorder');
        switching = true;
        return;
      }
      onError?.(ERROR_MESSAGES[event.error] || 'Voice input stopped unexpectedly. Please try again or type.');
    };
    recognition.onend = () => {
      clearTimeout(pauseTimer);
      if (token !== listenToken) return;
      listening = false;
      recognition = null;
      emit();
      if (retryInUsEnglish) {
        listenWithBrowser(opts);
        return;
      }
      if (switching) {
        listenWithRecorder(opts);
        return;
      }
      // Stopped before the last words were finalised: keep what was heard.
      const text = tidyTranscript(joinWords(finalText, lastInterim));
      // Every finished phrase barely trusted (and nothing still in progress): not caught.
      const unsure = !lastInterim && bestConfidence > 0 && bestConfidence < MIN_CONFIDENCE;
      if (failed) return;
      if (text && !unsure) onFinal?.(text);
      else missed(token, opts, heardSound || heardAnything);
    };

    try {
      recognition.start();
      listening = true;
      emit();
      return true;
    } catch {
      recognition = null;
      if (canRecord() && !serverSttOff) return listenWithRecorder(opts);
      onError?.('Voice input couldn’t start. Please try again or type.');
      return false;
    }
  }

  function listenWithRecorder(opts = {}) {
    const token = ++listenToken;
    listening = true;
    emit();
    onInterim?.('');

    startRecording({
      isCurrent: () => token === listenToken,
      onDone: async (result) => {
        if (token !== listenToken) return;
        recorder = null;
        listening = false;
        if (result.error) {
          emit();
          if (result.error === 'no-speech') missed(token, opts, !!result.heardSound);
          else onError?.(ERROR_MESSAGES[result.error] || 'Voice input stopped unexpectedly. Please try again or type.');
          return;
        }
        if (!result.blob) {
          emit();
          return;
        }
        transcribing = true;
        emit();
        let res;
        try {
          res = await server.transcribe(result.blob, result.mimeType);
        } catch {
          res = { ok: false };
        }
        if (token !== listenToken) return;
        transcribing = false;
        emit();
        const text = tidyTranscript(res?.text);
        if (res?.ok && text) {
          sttFailures = 0;
          onFinal?.(text);
        } else if (res?.ok) {
          // Something was said (the level meter heard it), but no words came back.
          missed(token, opts, true);
        } else {
          // Out of quota or down: after two failures, go back to the browser's recogniser.
          if (res?.unavailable || ++sttFailures >= 2) serverSttOff = true;
          onError?.(
            res?.unavailable
              ? 'Voice input isn’t available in this browser yet. You can type instead.'
              : 'I couldn’t make that out. Please try again or type.'
          );
        }
      },
    }).then(
      (handle) => {
        if (token !== listenToken) handle?.abort();
        else recorder = handle;
      },
      () => {}
    );
    return true;
  }

  /**
   * Records until the speaker pauses (voice-activity detection on the mic
   * level), the user taps the mic again, or a hard cap is hit.
   */
  async function startRecording({ isCurrent, onDone }) {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      const name = err?.name || '';
      onDone({ error: name === 'NotAllowedError' || name === 'SecurityError' ? 'not-allowed' : 'audio-capture' });
      return null;
    }
    if (!isCurrent()) {
      stream.getTracks().forEach((t) => t.stop());
      return null;
    }

    const mimeType = pickRecorderMime();
    let mr;
    try {
      mr = mimeType ? new window.MediaRecorder(stream, { mimeType }) : new window.MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      onDone({ error: 'audio-capture' });
      return null;
    }

    const chunks = [];
    let send = true;
    let errorCode = null;
    let heardSpeech = false;
    let finished = false;
    let rafId = 0;
    let ctx = null;
    const startedAt = performance.now();
    let lastVoiceAt = startedAt;
    const MAX_MS = 30000;
    const SILENCE_MS = 1400;
    const NO_SPEECH_MS = 8000;

    const cleanup = () => {
      cancelAnimationFrame(rafId);
      stream.getTracks().forEach((t) => t.stop());
      ctx?.close?.().catch?.(() => {});
    };
    const stop = (shouldSend = true) => {
      if (finished) return;
      send = shouldSend;
      if (mr.state !== 'inactive') mr.stop();
      else finish();
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      cleanup();
      const type = (mr.mimeType || mimeType || 'audio/webm').split(';')[0];
      if (errorCode) return onDone({ error: errorCode });
      if (!send) return onDone({ blob: null });
      if (!heardSpeech) return onDone({ error: 'no-speech' });
      const blob = new Blob(chunks, { type });
      onDone(blob.size > 1000 ? { blob, mimeType: type } : { error: 'no-speech', heardSound: true });
    };

    mr.ondataavailable = (e) => {
      if (e.data?.size) chunks.push(e.data);
    };
    mr.onstop = finish;
    mr.onerror = () => {
      errorCode = 'audio-capture';
      finish();
    };

    // Voice-activity detection: adapt to the room's noise floor, then send
    // once the speaker has been quiet for a moment.
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      let floor = 0.01;
      const tick = () => {
        if (finished) return;
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length);
        const now = performance.now();
        if (now - startedAt < 300) floor = Math.max(floor, rms);
        const threshold = Math.max(0.018, floor * 2.2);
        if (rms > threshold) {
          heardSpeech = true;
          lastVoiceAt = now;
        }
        if (heardSpeech && now - lastVoiceAt > SILENCE_MS) return stop(true);
        if (!heardSpeech && now - startedAt > NO_SPEECH_MS) return stop(true);
        if (now - startedAt > MAX_MS) return stop(true);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    } catch {
      // No Web Audio: record until tapped or capped, and send whatever came.
      heardSpeech = true;
      setTimeout(() => stop(true), MAX_MS);
    }

    mr.start(250);
    return { stop, abort: () => stop(false) };
  }

  /** Stops listening; whatever was heard so far is still sent. */
  function stopListening() {
    if (listening) stopAskedToken = listenToken;
    if (recognition && listening) recognition.stop();
    if (recorder && listening) recorder.stop(true);
  }

  /** Stops listening and throws away what was heard. */
  function cancelListening() {
    listenToken++;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition.onsoundstart = null;
      recognition.onspeechstart = null;
      try {
        recognition.abort();
      } catch {
        // already stopped
      }
      recognition = null;
    }
    recorder?.abort();
    recorder = null;
    const wasActive = listening || transcribing;
    listening = false;
    transcribing = false;
    onInterim?.('');
    if (wasActive) emit();
  }

  // ---------- Text-to-speech ----------
  /**
   * The Jarvis voice, one sentence per utterance. Every sentence is queued
   * with the engine up front, so it goes straight from one to the next with
   * no wait in between. Where the engine
   * reports word boundaries, progress follows each word as it is said;
   * where it doesn't, each sentence counts as said the moment it starts, so
   * the text still appears sentence by sentence in step with the voice.
   */
  function speakWithDevice(spoken, style, token, started, progress, from = 0) {
    if (!synth) return Promise.resolve(false);
    refreshVoice();
    const { pitch, rate } = VOICE_STYLES[style] || VOICE_STYLES.cheerful;
    const chunks = splitForSpeech(spoken.slice(from), 1);
    const total = spoken.length || 1;
    let boundaries = false;
    if (!chunks.length) return Promise.resolve(true);
    return new Promise((resolve) => {
      let finished = false;
      const settle = (ok) => {
        if (finished) return;
        finished = true;
        resolve(ok);
      };
      let offset = from;
      chunks.forEach((chunk, index) => {
        const last = index === chunks.length - 1;
        const start = Math.max(spoken.indexOf(chunk, offset), offset);
        const end = start + chunk.length;
        offset = end;
        // The engine hears names respelled to sound right; timings map back to the shown spelling.
        const { said, toShown } = respellForSpeech(chunk);
        const utterance = new window.SpeechSynthesisUtterance(said);
        if (deviceVoice) utterance.voice = deviceVoice;
        // Without a chosen voice, asking for British English still steers the engine to one.
        utterance.lang = deviceVoice?.lang || 'en-GB';
        utterance.pitch = pitch;
        utterance.rate = rate;
        let fallback = 0;
        utterance.onstart = () => {
          if (token !== speakToken) return;
          started();
          // Engines that report words send the first one just after start.
          // If none comes, show the whole sentence while it is being said.
          if (!boundaries) fallback = setTimeout(() => !boundaries && progress(end / total), SENTENCE_FALLBACK_MS);
        };
        utterance.onboundary = (event) => {
          if (event.name && event.name !== 'word') return;
          boundaries = true;
          clearTimeout(fallback);
          const wordEnd = start + toShown(event.charIndex + (event.charLength || wordLengthAt(said, event.charIndex)));
          progress(Math.min(wordEnd, end) / total);
        };
        utterance.onend = () => {
          queued.delete(utterance);
          clearTimeout(fallback);
          if (token !== speakToken) return settle(false);
          progress(end / total);
          if (last) settle(true);
        };
        utterance.onerror = () => {
          queued.delete(utterance);
          clearTimeout(fallback);
          // A sentence failed: drop the rest of the queue too, so the voice and the text stay together.
          if (!finished && token === speakToken) {
            queued.clear();
            synth.cancel();
          }
          settle(false);
        };
        queued.add(utterance);
        synth.speak(utterance);
      });
    });
  }

  /**
   * Speaks a reply. `onStart` fires once, the moment sound starts (or when
   * it turns out nothing can be played), so the shell can show the reply's
   * text at the same time the voice begins.
   */
  async function speak(text, style = 'cheerful', { onStart, onProgress, maxChars } = {}) {
    let startedOnce = false;
    const started = () => {
      if (startedOnce) return;
      startedOnce = true;
      try {
        onStart?.();
      } catch {
        // the caller's problem, never the voice's
      }
    };
    const spoken = toSpeakable(text, maxChars);
    if (!spoken) {
      started();
      return false;
    }
    stopSpeaking();
    const token = ++speakToken;
    const markSpeaking = () => {
      if (token !== speakToken) return;
      started();
      if (!speaking) {
        speaking = true;
        emit();
      }
    };
    // How much of the reply has been said, 0 to 1. Never goes backwards.
    let said = 0;
    const report = (fraction) => {
      if (token !== speakToken || !(fraction > said)) return;
      said = Math.min(1, fraction);
      try {
        onProgress?.(said, spoken);
      } catch {
        // the caller's problem, never the voice's
      }
    };

    await voiceReady();
    if (token !== speakToken) return started(), false;
    const ok = await speakWithDevice(spoken, style, token, markSpeaking, report);

    started();
    if (token !== speakToken) return false;
    speaking = false;
    emit();
    return !!ok;
  }

  function stopSpeaking() {
    speakToken++;
    if (synth && (queued.size || synth.speaking || synth.pending)) {
      queued.clear();
      synth.cancel();
    }
    if (speaking) {
      speaking = false;
      emit();
    }
  }

  function destroy() {
    cancelListening();
    stopSpeaking();
    synth?.removeEventListener?.('voiceschanged', refreshVoice);
  }

  return {
    support,
    listen,
    stopListening,
    cancelListening,
    speak,
    stopSpeaking,
    destroy,
    get listening() {
      return listening;
    },
    get speaking() {
      return speaking;
    },
    get transcribing() {
      return transcribing;
    },
  };
}
