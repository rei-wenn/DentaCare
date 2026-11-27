// Robi asks before he changes anything: the staff member's yes or no, by voice.
//
// A change for the clinic's records (a plan from the assistant: a restock, a
// confirmation, a payment; or a button that changes records, such as Complete)
// never runs on Robi's word. He says what he is about to do and asks "Shall I
// go ahead?". The next thing the person says answers it: "yes", "go ahead",
// "approve it" runs it; "no", "cancel" drops it. Anything else is a new
// message and lets the question go, so a later "okay" never approves anything.
// Saying "approve it" later, with a plan still waiting, makes him ask again.
// Taps still work too (the plan card's Approve and Cancel).
import { tidyTranscript } from './dr-quack-voice.js';
import { normalizeCommand } from './dr-quack-navigator.js';

/** How Robi asks. Kept short: it is heard, then answered out loud. */
export const GO_AHEAD_QUESTION = 'Shall I go ahead?';

// Whole phrases only, longest first when matched (normalizeCommand text: lower
// case, no apostrophes). Filipino staff answer in Filipino too ("oo", "sige").
const YES_PHRASES = [
  'yes',
  'yeah',
  'yep',
  'yup',
  'ya',
  'yah',
  'yes yes',
  'sure',
  'ok',
  'okay',
  'ok ok',
  'alright',
  'all right',
  'right',
  'correct',
  'thats right',
  'that is right',
  'affirmative',
  'absolutely',
  'definitely',
  'of course',
  'go',
  'go ahead',
  'go on',
  'go for it',
  'carry on',
  'proceed',
  'do it',
  'do that',
  'do so',
  'please do',
  'lets do it',
  'lets go',
  'make it so',
  'approve',
  'approved',
  'approve it',
  'approve that',
  'approve them',
  'approve all',
  'approve all of them',
  'approve everything',
  'approve the plan',
  'approve the change',
  'approve the changes',
  'confirm',
  'confirmed',
  'confirm it',
  'confirm that',
  'run it',
  'run them',
  'run the plan',
  'press it',
  'yes press it',
  'oo',
  'opo',
  'oo po',
  'sige',
  'sige po',
  'game',
  'tuloy',
  'ituloy',
  'ituloy mo',
];

const NO_PHRASES = [
  'no',
  'nope',
  'nah',
  'no no',
  'dont',
  'do not',
  'dont do it',
  'dont do that',
  'do not do it',
  'not now',
  'not yet',
  'no thanks',
  'no thank you',
  'cancel',
  'cancel it',
  'cancel that',
  'cancel the plan',
  'cancel the change',
  'cancel them',
  'reject',
  'reject it',
  'decline',
  'never mind',
  'nevermind',
  'forget it',
  'leave it',
  'skip it',
  'scrap it',
  'drop it',
  'hindi',
  'hindi po',
  'huwag',
  'huwag na',
  'wag',
  'wag na',
  'ayoko',
];

// Words that go with an answer without changing it ("yes please, Robi, go ahead now").
const FILLERS = new Set(['please', 'robi', 'and', 'then', 'now', 'thanks', 'thank', 'you', 'just', 'um', 'uh', 'so', 'well', 'oh', 'po', 'na', 'mo']);

const byLength = (list) => [...list].map((p) => p.split(' ')).sort((a, b) => b.length - a.length);
const YES = byLength(YES_PHRASES);
const NO = byLength(NO_PHRASES);

/** The phrase from `phrases` that starts at `words[at]`, as its length in words (0 when none). */
function phraseAt(words, at, phrases) {
  for (const phrase of phrases) {
    if (phrase.every((w, i) => words[at + i] === w)) return phrase.length;
  }
  return 0;
}

/**
 * The person's answer to "Shall I go ahead?": 'yes', 'no', or null when the
 * message is anything else ("yes, but make it 20", "what will that change?").
 * Only a whole message made of yes-words (or of no-words) counts, so a new
 * request is never taken for an answer.
 */
export function parseConsentReply(message) {
  const raw = String(message || '');
  if (!raw.trim() || raw.length > 80) return null;
  const words = normalizeCommand(tidyTranscript(raw)).split(' ').filter(Boolean);
  if (!words.length) return null;
  let yes = 0;
  let no = 0;
  for (let at = 0; at < words.length; ) {
    // "No" before "no thanks": both are no, so the order of the lists doesn't matter.
    const noLen = phraseAt(words, at, NO);
    const yesLen = phraseAt(words, at, YES);
    if (noLen || yesLen) {
      if (noLen >= yesLen) {
        no += 1;
        at += noLen;
      } else {
        yes += 1;
        at += yesLen;
      }
      continue;
    }
    if (FILLERS.has(words[at])) {
      at += 1;
      continue;
    }
    return null;
  }
  if (yes && !no) return 'yes';
  if (no && !yes) return 'no';
  return null;
}

/**
 * "Approve it", "go ahead", "run the plan": a yes that names the change, said
 * when no question is open (a bare "yes" or "okay" then is just conversation).
 */
export function isExplicitApproval(message) {
  if (parseConsentReply(message) !== 'yes') return false;
  return /\b(?:approv\w*|confirm\w*|run|proceed|go ahead|go for it|do it|press it|ituloy)\b/.test(normalizeCommand(tidyTranscript(message)));
}

/** A reply that asks the person something (it ends with a question). */
export const asksSomething = (text) => /\?["”’)\s]*$/.test(String(text || '').trim());

/** `text`, ending with "Shall I go ahead?" unless it already asks something. */
export function withGoAhead(text) {
  const clean = String(text || '').trim();
  if (!clean) return GO_AHEAD_QUESTION;
  return asksSomething(clean) ? clean : `${clean}\n\n${GO_AHEAD_QUESTION}`;
}
