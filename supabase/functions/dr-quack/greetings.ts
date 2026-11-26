// Greetings said back the way they were given. "Hello good evening" gets
// "Hello, good evening!", and "Good evening po, who is in today?" gets
// "Good evening!" in front of the answer. Mirrors splitGreeting in
// frontend/assets/js/components/dr-quack-instant.js.

const HELLO_HEAD_RE = /^(hi|hello|helo|hallo|hey|hiya|yo|kumusta|musta)\b/;
const TIME_GREETING_HEAD_RE = /^good (morning|afternoon|evening|day)\b/;
// Words that ride along with a greeting: "hello po", "hi there", "good evening, Dr. Quack".
const GREETING_FILLER_HEAD_RE = /^(there|po|doc|doctor|everyone|dr\.? ?quack|quack)\b/;
const HELLO_WORDS: Record<string, string> = {
  hi: 'Hi',
  hiya: 'Hi',
  yo: 'Hi',
  kumusta: 'Hi',
  musta: 'Hi',
  hey: 'Hey',
  hello: 'Hello',
  helo: 'Hello',
  hallo: 'Hello',
};

/**
 * Splits an opening greeting off a message. `greeting` is what to say back
 * (null when there is none) and `rest` is the question that follows ('' when
 * the whole message is a greeting).
 */
export function splitGreeting(text: string): { greeting: string | null; rest: string } {
  const original = String(text ?? '').trim();
  let rest = original;
  let hello: string | null = null;
  let time: string | null = null;
  for (;;) {
    const lower = rest.toLowerCase();
    let m: RegExpMatchArray | null = null;
    if (!hello && (m = lower.match(HELLO_HEAD_RE))) hello = m[1];
    else if (!time && (m = lower.match(TIME_GREETING_HEAD_RE))) time = m[1];
    else if ((hello || time) && (m = lower.match(GREETING_FILLER_HEAD_RE))) {
      // "po", "doc", "Dr. Quack": part of the greeting, not the question.
    } else break;
    rest = rest.slice(m[0].length).replace(/^[\s,!.?~-]+/, '');
  }
  if (!hello && !time) return { greeting: null, rest: original };
  const word = hello ? HELLO_WORDS[hello] : null;
  const greeting = time ? (word ? `${word}, good ${time}` : `Good ${time}`) : word;
  return { greeting, rest };
}

/** Puts a greeting in front of a reply: "Good evening! Today (Thursday)…". */
export function withGreeting(reply: string, greeting: string | null): string {
  if (!greeting || !reply) return reply;
  // "Good evening! Sure! …" reads oddly; the greeting already does that job.
  const body = reply.replace(/^(sure|certainly|yes|okay|ok|of course|absolutely|great|right away)[!,.]\s+/i, '');
  return `${greeting}! ${body.charAt(0).toUpperCase()}${body.slice(1)}`;
}
