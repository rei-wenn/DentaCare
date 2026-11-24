// Dr. Quack — speech in and out.
//
//   listen()  speech-to-text. Two engines:
//             - the browser's recogniser (Web Speech API): live words as you talk;
//             - a recorder fallback: records the clip on the device and sends it
//               to the assistant's /transcribe route. Used where the built-in
//               recogniser does not work (Brave, Opera, Electron apps, Chromium
//               without Google's speech service: they fail with "network") and
//               switched to automatically when the recogniser fails that way.
//   speak()   text-to-speech in the assistant's voice: a refined British AI
//             butler (male, measured, formal, slightly low), rendered by the
//             assistant's /speak route so it sounds the same everywhere. Falls
//             back to the best matching voice installed on the device (British
//             English male, pitched a little lower and a little slower).
//
// The network calls themselves are injected (`server.transcribe/synthesize`,
// see dr-quack-client.js). Recordings are sent once for transcription and
// never stored. No innerHTML.

const SpeechRecognitionImpl =
  typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition || null : null;

const STT_ENGINE_KEY = 'dentacare:dr-quack-stt-engine';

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
  const tts =
    typeof window !== 'undefined' &&
    (typeof window.Audio === 'function' ||
      ('speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function'));
  return { stt: !!SpeechRecognitionImpl || canRecord(), tts };
}

/**
 * Same voice for everyone, a little lower than the device default and
 * unhurried: patients get a measured pace, staff a brisker briefing.
 */
export const VOICE_STYLES = Object.freeze({
  cheerful: { pitch: 0.9, rate: 0.95 },
  briefing: { pitch: 0.9, rate: 1.02 },
});

const DAY_NAMES = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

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
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/(\d|[AP]M)\s*–\s*(\d)/g, '$1 to $2')
    .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s*[–-]\s*(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g, '$1 to $2')
    .replace(/\s+[–—]\s+/g, ', ')
    .replace(/\bAsia\/Manila\b/g, 'Manila time')
    .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g, (d) => DAY_NAMES[d])
    .replace(/\s+·\s+/g, '. ');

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
/**
 * The server voice must start within this long, or the device's own voice
 * says the reply instead: a reply is never left waiting on audio.
 */
const FIRST_CLIP_DEADLINE_MS = 2500;
/** How long the rest of a reply may keep the listener waiting after its first sentence. */
const NEXT_CLIP_DEADLINE_MS = 3000;
/** Slow starts in a row before the device voice is used for the rest of the visit. */
const MAX_SLOW_STARTS = 2;
const TIMED_OUT = Symbol('timed out');

function withDeadline(promise, ms) {
  if (!Number.isFinite(ms)) return promise;
  let timer = 0;
  return Promise.race([promise, new Promise((resolve) => (timer = setTimeout(() => resolve(TIMED_OUT), ms)))]).finally(
    () => clearTimeout(timer)
  );
}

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

// How "Dr." and "Dr. Quack" come out of speech recognisers when people say them.
const DOCTOR_HEARD = String.raw`(?:doctor|docter|doktor|dokter|daktor|dakter|dok|doc|dock|dark|dr)`;
const QUACK_HEARD = String.raw`(?:qu?ack|quak|quac|kwa+c?k|kuak|cuak|quake|quark|wh?ack|crack|duck|quack)s?`;
const DR_QUACK_RE = new RegExp(String.raw`\b${DOCTOR_HEARD}\.?\s*-?\s*${QUACK_HEARD}\b`, 'gi');

/**
 * Tidies what the recogniser heard so the chat shows what the person said:
 * "doctor quack", "dr quack" or "dock quack" is "Dr. Quack", "dr casalme" is
 * "Dr. Casalme", "doctor" before a name is "Dr.", and "doctor" on its own stays
 * "doctor". Never adds words of its own.
 */
export function tidyTranscript(input) {
  let text = String(input ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  text = text
    .replace(DR_QUACK_RE, 'Dr. Quack')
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

/** Length of the word starting at `index` (for engines that omit charLength). */
export function wordLengthAt(text, index) {
  const m = String(text).slice(index).match(/^\S+/);
  return m ? m[0].length : 0;
}

/** Long utterances get cut off in some browsers; speak sentence-sized pieces instead. */
export function splitForSpeech(text, maxLen = 180) {
  // "Dr. De Guzman", "9 a.m. today", "e.g. braces": not the end of a sentence.
  const sentences = [];
  for (const piece of String(text || '').match(/[^.!?]+[.!?]*\s*/g) || []) {
    const prev = sentences[sentences.length - 1];
    if (prev && /(?:\b(?:dr|dra|mr|mrs|ms|st|vs|no|a\.m|p\.m|e\.g|i\.e)|\b[a-z])\.\s*$/i.test(prev)) {
      sentences[sentences.length - 1] = prev + piece;
    } else {
      sentences.push(piece);
    }
  }
  const chunks = [];
  let current = '';
  for (const s of sentences) {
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

/**
 * Ranks installed voices for the assistant's sound: a British English male
 * voice first (Ryan, Thomas, George, Daniel, "UK English Male"), natural or
 * neural over robotic, and a male voice over a female one wherever one exists.
 */
export function pickAssistantVoice(voices, lang = 'en-PH') {
  const list = Array.from(voices || []).filter((v) => /^en([-_]|$)/i.test(v.lang || ''));
  if (!list.length) return null;
  const wanted = String(lang).toLowerCase().replace('_', '-');
  const score = (v) => {
    const name = `${v.name || ''} ${v.voiceURI || ''}`;
    const vLang = String(v.lang || '').toLowerCase().replace('_', '-');
    let s = 0;
    if (vLang === 'en-gb' || /\buk\b|british|united kingdom/i.test(name)) s += 9;
    else if (vLang === 'en-ie' || vLang === 'en-au' || vLang === 'en-nz') s += 3;
    else if (vLang === wanted) s += 2;
    else if (/^en-(us|ph)/.test(vLang)) s += 1;
    if (/natural|neural|online|enhanced|premium/i.test(name)) s += 4;
    // Female first: "Female" contains "male".
    if (FEMALE_NAMES.test(name)) s -= 8;
    else if (MALE_NAMES.test(name)) s += 6;
    if (v.localService) s += 0.5;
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
 *   server           { transcribe(blob, mimeType) -> { ok, text } | { ok: false, unavailable? },
 *                      synthesize(text, style)    -> { ok, blob }  | { ok: false, unavailable? } }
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

export function createVoiceIO({ lang, onInterim, onFinal, onState, onError, server = null } = {}) {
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
  let listenToken = 0;
  let recognition = null;
  let recorder = null; // { stop(send), abort() }
  let audioEl = null;
  let audioDone = null;
  let serverSttOff = !server?.transcribe;
  let serverTtsOff = !server?.synthesize;
  let ttsFailures = 0;
  let sttFailures = 0;
  let slowStarts = 0;
  const audioCache = new Map();

  const emit = () => onState?.({ listening, speaking, transcribing });

  function refreshVoice() {
    if (!synth) return;
    deviceVoice = pickAssistantVoice(synth.getVoices(), speechLang) || deviceVoice;
  }
  if (synth) {
    refreshVoice();
    synth.addEventListener?.('voiceschanged', refreshVoice);
  }

  function sttEngine() {
    const recorderOk = canRecord() && !serverSttOff;
    if (!SpeechRecognitionImpl) return recorderOk ? 'recorder' : null;
    if (recorderOk && (readStickyEngine() === 'recorder' || browserRecognitionLikelyBroken())) return 'recorder';
    return 'browser';
  }

  // ---------- Speech-to-text ----------
  function listen() {
    if (listening || transcribing) return true;
    stopSpeaking();
    const engine = sttEngine();
    if (engine === 'recorder') return listenWithRecorder();
    if (engine === 'browser') return listenWithBrowser();
    onError?.('Voice input isn’t supported in this browser. You can still type, and I’ll talk back.');
    return false;
  }

  function listenWithBrowser() {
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
    let switching = false;
    let retryInUsEnglish = false;
    let pauseTimer = 0;
    const joinWords = (...parts) => parts.join(' ').replace(/\s+/g, ' ').trim();
    recognition.onresult = (event) => {
      heardAnything = true;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) finalText = joinWords(finalText, piece);
        else interim = joinWords(interim, piece);
      }
      lastInterim = interim;
      onInterim?.(tidyTranscript(joinWords(finalText, interim)));
      if (keepListening) {
        // Mid-word (interim) waits longer than after a finished phrase.
        clearTimeout(pauseTimer);
        const current = recognition;
        pauseTimer = setTimeout(() => {
          if (token === listenToken && current === recognition) current?.stop();
        }, interim ? PAUSE_AFTER_SPEECH_MS + 600 : PAUSE_AFTER_SPEECH_MS);
      }
    };
    recognition.onerror = (event) => {
      if (event.error === 'aborted') return;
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
        listenWithBrowser();
        return;
      }
      if (switching) {
        listenWithRecorder();
        return;
      }
      // Stopped before the last words were finalised: keep what was heard.
      const text = tidyTranscript(joinWords(finalText, lastInterim));
      if (text && !failed) onFinal?.(text);
      else if (!failed) onInterim?.('');
    };

    try {
      recognition.start();
      listening = true;
      emit();
      return true;
    } catch {
      recognition = null;
      if (canRecord() && !serverSttOff) return listenWithRecorder();
      onError?.('Voice input couldn’t start. Please try again or type.');
      return false;
    }
  }

  function listenWithRecorder() {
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
          onError?.(ERROR_MESSAGES[result.error] || 'Voice input stopped unexpectedly. Please try again or type.');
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
          onError?.(ERROR_MESSAGES['no-speech']);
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
      onDone(blob.size > 1000 ? { blob, mimeType: type } : { error: 'no-speech' });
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
  async function fetchServerAudio(spoken, style) {
    const key = `${style}|${spoken}`;
    if (audioCache.has(key)) return audioCache.get(key);
    let res;
    try {
      res = await server.synthesize(spoken, style);
    } catch {
      res = { ok: false };
    }
    if (!res?.ok || !res.blob) {
      if (res?.unavailable || ++ttsFailures >= 3) serverTtsOff = true;
      return null;
    }
    ttsFailures = 0;
    const url = URL.createObjectURL(res.blob);
    audioCache.set(key, url);
    if (audioCache.size > 6) {
      const [oldKey, oldUrl] = audioCache.entries().next().value;
      audioCache.delete(oldKey);
      URL.revokeObjectURL(oldUrl);
    }
    return url;
  }

  /**
   * Plays the server's clip. One clip has no word timings, so progress is
   * how far playback has got (read every animation frame while it plays).
   */
  function playUrl(url, token, started, progress) {
    return new Promise((resolve) => {
      if (token !== speakToken) return resolve(false);
      const el = new window.Audio(url);
      audioEl = el;
      let frame = 0;
      const tick = () => {
        if (token !== speakToken || el.paused || el.ended) return;
        if (el.duration > 0 && Number.isFinite(el.duration)) progress(el.currentTime / el.duration);
        frame = requestAnimationFrame(tick);
      };
      const done = (value) => {
        cancelAnimationFrame(frame);
        resolve(value);
      };
      audioDone = () => done(false);
      el.onplaying = () => {
        started();
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(tick);
      };
      el.onended = () => {
        progress(1);
        done(true);
      };
      el.onerror = () => done(null);
      el.play().catch(() => done(null));
    });
  }

  /**
   * The device's own voice, one sentence per utterance. Where the engine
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
    return new Promise((resolve) => {
      let index = 0;
      let offset = from;
      const next = () => {
        if (token !== speakToken) return resolve(false);
        if (index >= chunks.length) return resolve(true);
        const chunk = chunks[index++];
        const start = Math.max(spoken.indexOf(chunk, offset), offset);
        const end = start + chunk.length;
        offset = end;
        const utterance = new window.SpeechSynthesisUtterance(chunk);
        if (deviceVoice) utterance.voice = deviceVoice;
        utterance.lang = deviceVoice?.lang || speechLang;
        utterance.pitch = pitch;
        utterance.rate = rate;
        let fallback = 0;
        utterance.onstart = () => {
          started();
          // Engines that report words send the first one just after start.
          // If none comes, show the whole sentence while it is being said.
          if (!boundaries) fallback = setTimeout(() => !boundaries && progress(end / total), SENTENCE_FALLBACK_MS);
        };
        utterance.onboundary = (event) => {
          if (event.name && event.name !== 'word') return;
          boundaries = true;
          clearTimeout(fallback);
          const wordEnd = start + event.charIndex + (event.charLength || wordLengthAt(chunk, event.charIndex));
          progress(Math.min(wordEnd, end) / total);
        };
        utterance.onend = () => {
          clearTimeout(fallback);
          progress(end / total);
          next();
        };
        utterance.onerror = () => resolve(false);
        synth.speak(utterance);
      };
      next();
    });
  }

  /**
   * The server's voice, lead sentence first: both clips are requested at
   * once, the short lead comes back fastest and plays while the rest is
   * still being made. Returns true (said), false (stopped), or
   * { from } when the device voice must take over from character `from`
   * (server too slow, failed, or playback refused).
   */
  async function speakWithServer(spoken, style, token, started, progress) {
    const parts = splitLead(spoken);
    const total = spoken.length || 1;
    const clips = parts.map((part) => fetchServerAudio(part, style));
    let offset = 0;
    for (let i = 0; i < parts.length; i++) {
      const start = Math.max(spoken.indexOf(parts[i], offset), offset);
      const end = start + parts[i].length;
      offset = end;
      // Without a device voice to fall back on, waiting is the only option.
      const deadline = synth ? (i === 0 ? FIRST_CLIP_DEADLINE_MS : NEXT_CLIP_DEADLINE_MS) : Infinity;
      const url = await withDeadline(clips[i], deadline);
      if (token !== speakToken) return false;
      if (url === TIMED_OUT && i === 0 && ++slowStarts >= MAX_SLOW_STARTS) serverTtsOff = true;
      if (!url || url === TIMED_OUT) return { from: start };
      if (i === 0) slowStarts = 0;
      const played = await playUrl(url, token, started, (f) => progress((start + f * (end - start)) / total));
      if (played === null) return { from: start };
      if (!played) return false;
    }
    return true;
  }

  /**
   * Speaks a reply. `onStart` fires once, the moment sound starts (or when
   * it turns out nothing can be played), so the shell can show the reply's
   * text at the same time the voice begins.
   */
  async function speak(text, style = 'cheerful', { onStart, onProgress } = {}) {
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
    const spoken = toSpeakable(text);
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

    let ok = null;
    let from = 0;
    if (!serverTtsOff) {
      const res = await speakWithServer(spoken, style, token, markSpeaking, report);
      if (token !== speakToken) return started(), false;
      if (typeof res === 'boolean') ok = res;
      else from = res.from;
    }
    // No server voice in time (not configured, slow, failed, or autoplay
    // refused): the device's voice says the rest, so the reply never stalls.
    if (ok === null && token === speakToken) ok = await speakWithDevice(spoken, style, token, markSpeaking, report, from);

    started();
    if (token !== speakToken) return false;
    speaking = false;
    audioEl = null;
    emit();
    return !!ok;
  }

  function stopSpeaking() {
    speakToken++;
    if (audioEl) {
      audioEl.pause();
      audioEl.onended = null;
      audioEl.onerror = null;
      audioEl = null;
    }
    audioDone?.();
    audioDone = null;
    if (synth && (synth.speaking || synth.pending)) synth.cancel();
    if (speaking) {
      speaking = false;
      emit();
    }
  }

  function destroy() {
    cancelListening();
    stopSpeaking();
    synth?.removeEventListener?.('voiceschanged', refreshVoice);
    for (const url of audioCache.values()) URL.revokeObjectURL(url);
    audioCache.clear();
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
