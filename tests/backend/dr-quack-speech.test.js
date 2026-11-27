// Robi server speech: /transcribe and /speak work for every role, are
// validated and rate limited, fall back cleanly without a model key, and the
// voice is the calm, Irish-accented assistant on both server and device.
import test from 'node:test';
import assert from 'node:assert/strict';

import { handler } from '../../supabase/functions/dr-quack/index.ts';
import { resetRateLimitMemory } from '../../supabase/functions/_shared/rate-limit.ts';
import {
  VOICE_PERSONA_STYLE,
  base64ToBytes,
  cleanTranscript,
  findAudioPayload,
  normalizeAudioMime,
  toPlayableAudio,
} from '../../supabase/functions/_shared/speech.ts';
import {
  browserRecognitionLikelyBroken,
  pickAssistantVoice,
  VOICE_STYLES,
  pickRecorderMime,
} from '../../frontend/assets/js/components/dr-quack-voice.js';

function createClient({ user = null, role = 'patient' } = {}) {
  const chain = (table) => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      limit: () => builder,
      insert: () => builder,
      update: () => builder,
      single: async () => resolve(table),
      maybeSingle: async () => resolve(table),
      then: (ok, fail) => Promise.resolve(resolve(table)).then(ok, fail),
    };
    return builder;
  };
  const resolve = (table) => {
    if (table === 'profiles') {
      return user
        ? { data: { id: user.id, role, username: 'u', full_name: 'User X', email: user.email }, error: null }
        : { data: null, error: { code: 'PGRST116' } };
    }
    return { data: [], error: null };
  };
  return {
    auth: {
      async getUser() {
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'No user' } };
      },
    },
    async rpc() {
      return { data: [], error: null };
    },
    from: chain,
  };
}

function post(pathname, body, headers = {}) {
  return new Request(`https://fn.local/dr-quack${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

const GEMINI = { provider: 'gemini', key: 'test-key' };
const WAV_B64 = Buffer.from('RIFF' + 'x'.repeat(200)).toString('base64');

function stubFetch(responder) {
  const calls = [];
  const fn = async (url, init) => {
    const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : init?.body;
    calls.push({ url: String(url), body });
    const { status = 200, json } = responder(String(url), body);
    return new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });
  };
  return { fn, calls };
}

test('dr-quack speech: a guest clip is transcribed through Gemini 3.5 Transcribe and comes back as text', async () => {
  resetRateLimitMemory();
  const fetch = stubFetch(() => ({
    json: { steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Transcript: "What are your clinic hours?"' }] }] },
  }));
  const res = await handler(
    post('/transcribe', { audio: Buffer.from('a'.repeat(3000)).toString('base64'), mimeType: 'audio/webm;codecs=opus' }),
    { userClient: createClient(), serviceClient: null, speechConfig: GEMINI, speechFetch: fetch.fn }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.text, 'What are your clinic hours?');
  assert.match(fetch.calls[0].url, /\/v1beta\/interactions$/);
  assert.equal(fetch.calls[0].body.model, 'gemini-3.5-transcribe');
  assert.equal(fetch.calls[0].body.input[0].type, 'audio');
  assert.equal(fetch.calls[0].body.input[0].mime_type, 'audio/webm');
});

test('dr-quack speech: replies are spoken in the assistant voice: a formal, lower-pitched British style', async () => {
  resetRateLimitMemory();
  const fetch = stubFetch(() => ({
    json: { steps: [{ type: 'model_output', content: [{ type: 'audio', mime_type: 'audio/wav', data: WAV_B64 }] }] },
  }));
  const res = await handler(
    post('/speak', { text: 'We open at **9:00 AM**.\n• Cleaning — ₱1,500', style: 'briefing' }, { Authorization: 'Bearer jwt' }),
    {
      userClient: createClient({ user: { id: 'admin-1', email: 'a@example.com' }, role: 'admin' }),
      serviceClient: null,
      speechConfig: GEMINI,
      speechFetch: fetch.fn,
    }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.mimeType, 'audio/wav');
  assert.equal(body.audio, WAV_B64);

  const sent = fetch.calls[0].body;
  assert.match(fetch.calls[0].url, /\/interactions$/);
  const content = sent.input[0].content[0];
  assert.doesNotMatch(content.text, /[*•₱]/, 'the voice reads plain speech, not markdown');
  assert.match(content.annotations[0].style, /British accent/);
  assert.match(content.annotations[0].style, /pitched slightly low/);
  assert.equal(sent.generation_config.speech_config[0].voice, 'Charon');
  assert.equal(content.annotations[0].style, VOICE_PERSONA_STYLE.briefing);
  assert.ok(sent.generation_config.speech_config[0].voice);
});

test('dr-quack speech: without a model key both routes say so, so the browser uses its own engines', async () => {
  resetRateLimitMemory();
  for (const path of ['/speak', '/transcribe']) {
    const res = await handler(post(path, { text: 'Hello', audio: 'AAAA', mimeType: 'audio/webm' }), {
      userClient: createClient(),
      serviceClient: null,
      speechConfig: { provider: null, key: null },
    });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error.code, 'VOICE_UNAVAILABLE');
  }
});

test('dr-quack speech: bad clips are refused and provider outages become a clean 502', async () => {
  resetRateLimitMemory();
  const deps = { userClient: createClient(), serviceClient: null, speechConfig: GEMINI };
  let res = await handler(post('/transcribe', { audio: 'AAAA', mimeType: 'video/mp4' }), deps);
  assert.equal(res.status, 400);
  res = await handler(post('/transcribe', { audio: 'not base64!!', mimeType: 'audio/webm' }), deps);
  assert.equal(res.status, 400);
  res = await handler(post('/transcribe', { audio: 'A'.repeat(2_800_004), mimeType: 'audio/webm' }), deps);
  assert.equal(res.status, 413);
  res = await handler(post('/speak', { text: '   ' }), deps);
  assert.equal(res.status, 400);

  const down = stubFetch(() => ({ status: 500, json: { error: 'boom' } }));
  res = await handler(post('/speak', { text: 'Hello' }), { ...deps, speechFetch: down.fn });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error.code, 'VOICE_PROVIDER_ERROR');
});

test('dr-quack speech: older TTS models get the generateContent shape and raw PCM becomes WAV', async () => {
  resetRateLimitMemory();
  const pcm = Buffer.alloc(400).toString('base64');
  const fetch = stubFetch((url) =>
    url.endsWith('/interactions')
      ? { status: 404, json: { error: 'not found' } }
      : { json: { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm } }] } }] } }
  );
  const res = await handler(post('/speak', { text: 'Hello there.' }), {
    userClient: createClient(),
    serviceClient: null,
    speechConfig: GEMINI,
    speechFetch: fetch.fn,
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.mimeType, 'audio/wav');
  const bytes = base64ToBytes(body.audio);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
  assert.equal(bytes.length, 44 + 400);
  assert.deepEqual(fetch.calls[1].body.generationConfig.responseModalities, ['AUDIO']);
});

test('dr-quack speech helpers: mime types, transcripts and audio payloads', () => {
  assert.equal(normalizeAudioMime('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMime('audio/ogg'), 'audio/ogg');
  assert.equal(normalizeAudioMime('text/html'), null);
  assert.equal(cleanTranscript('  Transcription:  “Hi   there” '), 'Hi there');
  assert.equal(findAudioPayload({ output_audio: { data: 'x'.repeat(100), mime_type: 'audio/wav' } }).mimeType, 'audio/wav');
  assert.equal(findAudioPayload({ text: 'no audio' }), null);
  assert.equal(toPlayableAudio({ audioBase64: WAV_B64, mimeType: 'audio/mpeg' }).mimeType, 'audio/mpeg');
});

test('dr-quack voice (browser): device fallback prefers a British male voice, a little lower', () => {
  const voices = [
    { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true },
    { name: 'Microsoft Rosa Online (Natural) - English (Philippines)', lang: 'en-PH' },
    { name: 'Google UK English Female', lang: 'en-GB' },
    { name: 'Google UK English Male', lang: 'en-GB' },
    { name: 'Microsoft Sonia Online (Natural) - English (United Kingdom)', lang: 'en-GB' },
    { name: 'Microsoft Ryan Online (Natural) - English (United Kingdom)', lang: 'en-GB' },
  ];
  assert.match(pickAssistantVoice(voices, 'en-PH').name, /Ryan/);
  assert.match(pickAssistantVoice(voices.slice(0, 4), 'en-PH').name, /UK English Male/, '"Female" is not read as male');
  assert.match(pickAssistantVoice([{ name: 'Moira', lang: 'en-IE' }, { name: 'Daniel', lang: 'en-GB' }]).name, /Daniel/);
  assert.match(pickAssistantVoice(voices.slice(0, 3), 'en-PH').name, /David/, 'a male voice wins over a female one');
  assert.ok(VOICE_STYLES.cheerful.pitch < 1, 'a little lower');
  assert.ok(VOICE_STYLES.cheerful.rate >= 1 && VOICE_STYLES.cheerful.rate <= 1.15, 'brisk, never dragging, still clear');
});

test('dr-quack voice (browser): broken recognisers use the recorder, which picks a format the server takes', () => {
  assert.equal(browserRecognitionLikelyBroken({ userAgent: 'Mozilla/5.0 Chrome/140 Safari/537.36' }), false);
  assert.equal(browserRecognitionLikelyBroken({ userAgent: 'Mozilla/5.0 Chrome/140 Electron/38.0.0' }), true);
  assert.equal(browserRecognitionLikelyBroken({ userAgent: 'Mozilla/5.0 Chrome/140', brave: {} }), true);
  assert.equal(browserRecognitionLikelyBroken({ userAgent: 'Mozilla/5.0 Chrome/140 OPR/120' }), true);
  assert.equal(browserRecognitionLikelyBroken({ userAgent: 'Mozilla/5.0 Claude/6.2 Chrome/156 Safari/537.36' }), true);
  const brands = (...names) => names.map((brand) => ({ brand, version: '140' }));
  assert.equal(browserRecognitionLikelyBroken({ userAgent: 'x', userAgentData: { brands: brands('Chromium', 'Google Chrome') } }), false);
  assert.equal(browserRecognitionLikelyBroken({ userAgent: 'x', userAgentData: { brands: brands('Chromium', 'Microsoft Edge') } }), false);
  assert.equal(browserRecognitionLikelyBroken({ userAgent: 'x', userAgentData: { brands: brands('Chromium', 'Not=A?Brand') } }), true);

  assert.equal(pickRecorderMime((t) => t === 'audio/webm;codecs=opus'), 'audio/webm;codecs=opus');
  assert.equal(pickRecorderMime((t) => t === 'audio/mp4'), 'audio/mp4');
  assert.equal(normalizeAudioMime(pickRecorderMime((t) => t === 'audio/ogg;codecs=opus')), 'audio/ogg');
});

test('dr-quack offline: "Hi, what are your hours?" is answered as a question, not a bare hello', async () => {
  resetRateLimitMemory();
  const noModel = async ({ model }) => ({ text: null, toolCalls: [], provider: 'fallback', model });
  const ask = async (message) => {
    const res = await handler(post('', { message }), {
      userClient: createClient(),
      serviceClient: null,
      llmCompletion: noModel,
    });
    return (await res.json()).reply;
  };
  assert.doesNotMatch(await ask('Hi, what are your clinic hours?'), /What can I do for you\?/);
  assert.match(await ask('Hello there!'), /What can I do for you\?/);
});

test('dr-quack never quacks: prompts forbid it, offline replies skip it, and model output is filtered', async () => {
  const { removeDuckNoises } = await import('../../supabase/functions/dr-quack/voice.ts');
  assert.equal(removeDuckNoises("Hi! Quack! I'm Robi, the front desk."), "Hi! I'm Robi, the front desk.");
  assert.equal(removeDuckNoises('Take care! Quack quack!'), 'Take care!');
  // The old name, copied from a saved conversation, comes out as Robi.
  assert.equal(
    removeDuckNoises("I'm Dr. Quack, the staff copilot. Ask me about today's schedule."),
    "I'm Robi, the staff copilot. Ask me about today's schedule."
  );
  assert.equal(removeDuckNoises('Ask Dr Quack or doctor quack anything.'), 'Ask Robi or Robi anything.');

  const { buildPatientSystemPrompt } = await import('../../supabase/functions/dr-quack/patient/prompt.ts');
  const { buildStaffSystemPrompt } = await import('../../supabase/functions/dr-quack/admin/prompt.ts');
  for (const prompt of [
    buildPatientSystemPrompt({ role: 'guest', firstName: null, now: new Date() }),
    buildStaffSystemPrompt({ firstName: null, now: new Date() }),
  ]) {
    assert.match(prompt, /You are Robi/);
    assert.doesNotMatch(prompt, /Quack|duck/);
  }

  resetRateLimitMemory();
  const quacky = async ({ model }) => ({ text: 'Quack! We open at 9 AM. Quack!', toolCalls: [], provider: 'gemini', model });
  const res = await handler(post('', { message: 'When do you open?' }), {
    userClient: createClient(),
    serviceClient: null,
    llmCompletion: quacky,
  });
  assert.equal((await res.json()).reply, 'We open at 9 AM.');
});

test('dr-quack offline: a second greeting gets a greeting back, not the introduction again', async () => {
  resetRateLimitMemory();
  const noModel = async ({ model }) => ({ text: null, toolCalls: [], provider: 'fallback', model });
  const res = await handler(
    post('', {
      message: 'good morning',
      history: [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: "Hi! I'm Robi, the clinic's virtual front desk." },
      ],
    }),
    { userClient: createClient(), serviceClient: null, llmCompletion: noModel }
  );
  assert.equal((await res.json()).reply, 'Good morning! What can I help you with?');
});

test('mic: listens in Philippine English and tells the transcriber the clinic names', async () => {
  const { listeningLang } = await import('../../frontend/assets/js/components/dr-quack-voice.js');
  assert.equal(listeningLang('en'), 'en-PH', 'a bare "en" would mean US English in Chrome');
  assert.equal(listeningLang(''), 'en-PH');
  assert.equal(listeningLang('fil-PH'), 'fil-PH');

  const { transcribeAudio, vocabularyHint } = await import('../../supabase/functions/_shared/speech.ts');
  assert.equal(vocabularyHint([]), '');
  let sent = null;
  const fetchImpl = async (_url, init) => {
    sent = JSON.parse(String(init.body));
    return new Response(
      JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Who is Dr. Casalme?' }] }] }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  };
  const text = await transcribeAudio({
    audioBase64: 'AAAA',
    mimeType: 'audio/webm',
    vocabulary: ['Dr. Jade Jagger M. Casalme', 'Teeth Whitening'],
    config: { provider: 'gemini', key: 'k' },
    fetchImpl,
  });
  assert.equal(text, 'Who is Dr. Casalme?');
  assert.equal(sent.model, 'gemini-3.5-transcribe');
  assert.ok(sent.generation_config.transcription_config.custom_vocabulary.includes('Dr. Jade Jagger M. Casalme'));
  assert.ok(sent.generation_config.transcription_config.custom_vocabulary.includes('Teeth Whitening'));
});
