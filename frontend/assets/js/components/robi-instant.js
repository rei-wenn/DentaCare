// Website-first instant answers + live page context snapshots for Robi.
//
// Why this exists: services, fees, durations, dentists, weekly schedules,
// clinic hours, and (on the staff dashboard) today's schedule, pending visits,
// stock alerts, unpaid bills and unread inquiries are ALREADY loaded in the
// browser. Answering single-intent questions straight from that live website
// data responds in < 20 ms instead of waiting seconds on a network + LLM round
// trip, while multi-part, follow-up, live-slot, personal-account, or complex
// operational prompts escalate seamlessly to the streaming Gemini assistant
// with a compact snapshot of the current page context.
//
// Strict DOM safety: pure data helpers only (no innerHTML, no alert/confirm).
import { dentistName, fmtDate, fmtTime, peso, todayInManila } from '../core/format.js';
import { ROUTES, route } from '../core/routes.js';
import { dentistNameInQuestion, findDentistsByName, unknownDentistReply } from './robi-names.js';
import { siteGuideReply } from './robi-site-guide.js';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const URGENT_RE = /\b(pain|toothache|ache|hurt|swell|swollen|fever|bleed|bleeding|trauma|knocked|emergency)\b/;
const OUT_OF_SCOPE_RE =
  /\b(prescribe|prescription|what (medicine|medication|antibiotic|painkiller)s? should i|dosage|how many mg|crypto|bitcoin|investing|forex|stock market|write (me )?(a |some )?code|python|javascript|programming|debug|homework|essay|poem|recipe|weather|lottery|spotify|youtube|netflix|tiktok|playlists?|play (some |a |me )?(music|songs?)|songs?|movies?|video games?)\b/;

// Topics that have nothing to do with running a dental clinic. Staff mode
// keeps "prescription" and "dosage" (treatment records carry them).
const STAFF_OFF_TOPIC_RE =
  /\b(crypto|bitcoin|investing|forex|stock market|write (me )?(a |some )?code|python|javascript|programming|homework|essay|poem|recipe|weather|lottery|spotify|youtube|netflix|tiktok|playlists?|play (some |a |me )?(music|songs?)|songs?|movies?|video games?|what (medicine|medication|antibiotic|painkiller)s? should i (take|use))\b/;

// The clinic's staff side: the admin dashboard and clinic operations. The
// patient assistant never does these, whatever the wording. "My dashboard"
// and "patient dashboard" mean the patient's own portal, so they stay allowed.
const STAFF_ONLY_RE = new RegExp(
  [
    String.raw`\b(admins?|administrators?)\b`,
    String.raw`\bstaff (dashboard|panel|portal|tools?|mode|side|page|area|account|access|copilot|assistant)\b`,
    String.raw`(?<!\b(my|patient|patient's) )\bdashboard\b`,
    String.raw`\b(inventory|restock\w*|low[- ]stock|stock (levels?|sweep|count))\b`,
    String.raw`\b(revenue|earnings|sales report)\b`,
    String.raw`\b(show|list|see|view|give|get|check|open|display|access|export)( me)? (all|every|other|everyone'?s) (the )?(patients?|appointments?|bookings?|bills?|records?|visits?)\b`,
    String.raw`\b(other|all) patients'? (data|records?|appointments?|bills?|details|info\w*|emails?|phone numbers?|addresses?)\b`,
    String.raw`\b(patient (list|directory|database)|list (of )?(all )?(the )?patients)\b`,
    String.raw`\b(confirm|approve) (all|every|the pending|pending)\b`,
    String.raw`\b(pending (confirmations?|approvals?)|unread inquir\w*|inquiry triage|morning briefing|eod (bills|report)|audit logs?)\b`,
    String.raw`\b(add|remove|delete|edit|manage) (a |an |the |new )?(dentists?|staff|users?)\b`,
    String.raw`\bchange (the )?(prices?|fees?)\b`,
  ].join('|')
);

// "Can I talk to an admin?" asks for a person, not for staff tools.
const ASK_FOR_A_PERSON_RE = /\b(talk|speak|contact|call|email|message|reach|chat)\b.*\b(admins?|administrators?|staff)\b/;

// What a patient asks for on their own behalf. In staff mode it belongs to
// the patient assistant; staff look patients up by name instead. Bare
// "my appointments" is left alone: staff use it for the clinic's schedule.
const PATIENT_SELF_SERVICE_RE =
  /\b(my (upcoming|next) (appointments?|visits?|check-?ups?)|my (visits?|bookings?|bills?|balances?|receipts?|dental records?|treatment records?)|my (teeth|tooth|gums?|braces)|do i owe|i owe|book (me|myself)|my patient portal)\b/;

/**
 * Patient mode's scope guard: a refusal when the message asks for something
 * outside the patient assistant's job (off-topic, or a staff/admin feature),
 * otherwise null.
 */
export function patientScopeRefusal(question, { role = 'guest' } = {}) {
  const q = String(question || '').trim().toLowerCase();
  if (!q) return null;
  if (STAFF_ONLY_RE.test(q) && !ASK_FOR_A_PERSON_RE.test(q)) {
    // A signed-in admin browsing the website: the staff copilot is one tap away.
    if (role === 'admin') return staffWorkOnDashboard();
    return {
      reply:
        "Sorry, I can't help with that. The admin dashboard and clinic management are for DentaCare staff only, and they have their own assistant. I'm the patient front desk assistant: I can help with our treatments and fees, dentists, clinic hours, booking a visit, and your own appointments and bills." +
        (role === 'guest' ? ' If you work at the clinic, log in with your staff account.' : ''),
      richCards: role === 'guest' ? [{ type: 'cta', label: 'Staff log in', href: ROUTES.login }] : [],
      suggestions: [
        { label: 'Browse treatments', prompt: 'What services do you offer?' },
        { label: 'Book an appointment', prompt: 'Book an appointment' },
      ],
    };
  }
  if (OUT_OF_SCOPE_RE.test(q)) {
    return {
      reply:
        "Sorry, I can't help with that. It's outside my responsibilities and not part of my job: I'm DentaCare's front desk assistant, so I only help with our treatments and fees, dentists, clinic hours, booking a visit, and your own appointments and bills.",
      richCards: [],
      suggestions: [
        { label: 'Browse treatments', prompt: 'What services do you offer?' },
        { label: 'Book an appointment', prompt: 'Book an appointment' },
      ],
    };
  }
  return null;
}

/**
 * An admin viewing the public website gets the same front desk as any visitor,
 * and clinic records stay on the dashboard. Staff work asked for here is
 * pointed there, where Robi is their staff copilot.
 */
export function staffWorkOnDashboard({ personal = false } = {}) {
  return {
    reply: personal
      ? "You're signed in with a staff account, which has no patient visits or bills of its own. To look up a patient's, open the dashboard: there I'm your staff copilot with the clinic's live records."
      : "That's staff work, so it's done on the dashboard, where I'm your staff copilot with the clinic's live numbers. Here on the website I'm the front desk, the same as your patients see, so I don't open clinic records on these pages.",
    richCards: [{ type: 'cta', label: 'Open the dashboard', href: ROUTES.admin }],
    suggestions: [
      { label: 'Browse treatments & fees', prompt: 'What services do you offer?' },
      { label: 'Meet our dentists', prompt: 'Who are your dentists?' },
    ],
  };
}

/**
 * Staff mode's scope guard: a refusal when the message is off-topic or is a
 * patient's own self-service request, otherwise null.
 */
export function staffScopeRefusal(prompt) {
  const q = String(prompt || '').trim().toLowerCase();
  if (!q) return null;
  const suggestions = [
    { label: 'Morning briefing', prompt: 'Morning Front-Desk Briefing' },
    { label: 'Today’s schedule', prompt: 'What is on today’s schedule?' },
  ];
  if (PATIENT_SELF_SERVICE_RE.test(q)) {
    return {
      mood: 'idle',
      text:
        "That's the patient assistant's job, so I can't do it here. In staff mode I run clinic operations: schedules, appointments, patient records, bills, stock and inquiries. To check a patient's visits or bills, tell me their name.",
      proposedSteps: [],
      stepperSteps: [],
      suggestions,
    };
  }
  if (STAFF_OFF_TOPIC_RE.test(q)) {
    return {
      mood: 'idle',
      text:
        "Sorry, I can't help with that. It's outside my responsibilities and not part of my job: as the staff copilot I only help run the clinic: schedules, appointments, patient records, bills, revenue, stock and inquiries.",
      proposedSteps: [],
      stepperSteps: [],
      suggestions,
    };
  }
  return null;
}

const PERSONAL_PATIENT_RE =
  /\b(my (appointments?|visits?|schedules?|bookings?|bills?|balances?|receipts?|records?|history|portal)|do i (have|owe)|i owe|upcoming visits?|upcoming appointments?|resched\w*|cancel\w*|move my)\b/;

const LIVE_SLOTS_RE =
  /\b(open slots?|open times?|available slots?|available times?|check slots?|when is .* free|is .* free|free on|next opening|earliest|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|next week|this week)\b/;

const ADVISORY_OR_COMPLEX_RE =
  /\b(not sure|which (treatment|service|one)|help me choose|recommend|suggest|difference|compare|versus|\bvs\b|better|why|how does|aftercare|recover\w*|sensitive|sensitivity|cavity|cavities|wisdom|gum|gums|send a message|inquir\w*)\b/;

const FOLLOWUP_PRONOUN_RE =
  /^(and|also|what about|how about|or|so|then)\b|\b(that one|this one|the first|the second|the third|same day|another day|them|her|him|it)\b/;

const GENERIC_SERVICE_WORDS = new Set(['and', 'dental', 'treatment', 'teeth', 'tooth', 'care']);

const pesoWords = (value) =>
  `${Number(value ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} pesos`;

const hhmmTo12h = (hhmm) => {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
  if (!m) return String(hhmm || '');
  const h = Number(m[1]);
  const mins = m[2];
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 || 12;
  return `${hour12}:${mins} ${suffix}`;
};

function formatDentistSchedule(schedules = []) {
  if (!Array.isArray(schedules) || !schedules.length) return '';
  return schedules
    .slice()
    .sort((a, b) => Number(a.day_of_week) - Number(b.day_of_week))
    .map((s) => `${DAY_LABELS[s.day_of_week] || s.day_of_week} ${hhmmTo12h(s.start_time)}–${hhmmTo12h(s.end_time)}`)
    .join(', ');
}

function formatClinicHours(clinicInfo) {
  const hours = clinicInfo?.clinic_hours;
  if (!Array.isArray(hours) || !hours.length) return '';
  return hours
    .map((h) => {
      if (typeof h === 'string') return h;
      const day = h?.days || h?.day || h?.label || '';
      const time = h?.hours || h?.time || '';
      return [day, time].filter(Boolean).join(': ');
    })
    .filter(Boolean)
    .join(' · ');
}

// ---------- Greetings ----------

/**
 * "Who are you?", "What can you do?", "How can you help me?": the only time
 * Robi lists what he can do. A plain hello never does.
 */
export const WHAT_CAN_YOU_DO_RE =
  /^(who are you|what are you|what (can|do) you do|what you can do|what can you (help( me)?|do) (with|for me)|how (can|do|will) you help( me)?|what do you help with|what (are|is) your (features|capabilities|purpose|job))[\s,!.?]*(robi)?[\s,!.?]*$/;

const HELLO_HEAD_RE = /^(hi|hello|helo|hallo|hey|hiya|yo|kumusta|musta)\b/;
const TIME_GREETING_HEAD_RE = /^good (morning|afternoon|evening|day)\b/;
// Words that ride along with a greeting: "hello po", "hi there", "good evening, Robi".
const GREETING_FILLER_HEAD_RE = /^(there|po|doc|doctor|everyone|robi)\b/;
const HELLO_WORDS = {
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
 * Splits an opening greeting off a message: "Hello good evening, who is in
 * today?" gives { greeting: 'Hello, good evening', rest: 'who is in today?' }.
 * `greeting` is the greeting to say back (null when the message has none).
 */
export function splitGreeting(text) {
  const original = String(text || '').trim();
  let rest = original;
  let hello = null;
  let time = null;
  for (;;) {
    const lower = rest.toLowerCase();
    let m = null;
    if (!hello && (m = lower.match(HELLO_HEAD_RE))) hello = m[1];
    else if (!time && (m = lower.match(TIME_GREETING_HEAD_RE))) time = m[1];
    else if ((hello || time) && (m = lower.match(GREETING_FILLER_HEAD_RE))) {
      // "po", "doc", "Robi": part of the greeting, not the question.
    } else break;
    rest = rest.slice(m[0].length).replace(/^[\s,!.?~-]+/, '');
  }
  // Just "Robi?": being called by name is a hello too.
  if (!hello && !time && /^robi[\s,!.?~]*$/i.test(original)) return { greeting: 'Hi', rest: '' };
  if (!hello && !time) return { greeting: null, rest: original };
  const word = hello ? HELLO_WORDS[hello] : null;
  const greeting = time ? (word ? `${word}, good ${time}` : `Good ${time}`) : word;
  return { greeting, rest };
}

/** Puts the person's greeting in front of an answer: "Good evening! Today (Thursday)…". */
export function withGreeting(result, greeting, key = 'reply') {
  if (!result || !greeting || typeof result[key] !== 'string') return result;
  // "Good evening! Sure! …" reads oddly; the greeting already does that job.
  const body = result[key].replace(/^(sure|certainly|yes|okay|ok|of course|absolutely|great|right away)[!,.]\s+/i, '');
  return { ...result, [key]: `${greeting}! ${body.charAt(0).toUpperCase()}${body.slice(1)}` };
}

// ---------- Which dentists are in on a given day ----------

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ROSTER_DAY_RE =
  /\b(today|now|right now|tonight|this (morning|afternoon|evening)|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/;
const ON_DUTY_RE = /\b(available|free|working|works?|in|on duty|on call|around|there|open|accommodate|attend)\b/;
const DENTIST_WORD_RE = /\b(dentists?|doctors?|docs?|dr|dra|dentista)\b/;
// Asking for open times is a live slot check, not a roster question.
const OPEN_TIMES_RE = /\b(slots?|openings?|open times?|what times?|when\b.*\bfree)\b/;

/** "Who is the available dentist today?" asks for a person, so a fee list is the wrong answer. */
export const ASKS_WHO_RE = /\bwho\b|\bwhich (dentists?|doctors?)\b/;

/** Day of week (0 = Sunday) and minutes past midnight in Manila. */
function manilaClock(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Manila',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  return { day: DAY_LABELS.indexOf(parts.weekday), minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
}

const minutesOf = (hhmm) => {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

function shiftsOn(dentist, day) {
  return (Array.isArray(dentist?.schedules) ? dentist.schedules : [])
    .filter((s) => Number(s.day_of_week) === day && s.is_active !== false)
    .sort((a, b) => minutesOf(a.start_time) - minutesOf(b.start_time));
}

const lowerFirst = (text) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;

const shiftHours = (shifts) => shifts.map((s) => `${hhmmTo12h(s.start_time)}–${hhmmTo12h(s.end_time)}`).join(' and ');

/** The day a question is about: today (the default), tomorrow, or a weekday name. */
function rosterDay(q, clock) {
  if (/\btomorrow\b/.test(q)) {
    const day = (clock.day + 1) % 7;
    return { day, isToday: false, label: `Tomorrow (${DAY_NAMES[day]})` };
  }
  const named = DAY_NAMES.findIndex((d) => new RegExp(`\\b${d.toLowerCase()}s?\\b`).test(q));
  if (named >= 0 && named !== clock.day) return { day: named, isToday: false, label: `On ${DAY_NAMES[named]}` };
  return { day: clock.day, isToday: true, label: `Today (${DAY_NAMES[clock.day]})` };
}

/** The next day after `fromDay` with at least one dentist in, within a week. */
function nextDayIn(dentists, fromDay, clock) {
  for (let k = 1; k <= 7; k++) {
    const day = (fromDay + k) % 7;
    const people = dentists.map((d) => ({ d, shifts: shiftsOn(d, day) })).filter((x) => x.shifts.length);
    if (people.length) {
      const label = day === (clock.day + 1) % 7 ? `tomorrow (${DAY_NAMES[day]})` : `on ${DAY_NAMES[day]}`;
      return { day, label, people };
    }
  }
  return null;
}

/**
 * Answers "who is the available dentist today?", "is there a doctor in
 * tomorrow?" or "is Dr. Montalbo in today?" from each dentist's weekly hours.
 * Today's answer leaves out dentists who have already finished. Returns null
 * when the message is not that question or no weekly hours are loaded.
 */
export function dentistRosterReply(question, clinicData, { now = new Date() } = {}) {
  const q = String(question || '')
    .toLowerCase()
    .replace(/\brobi\b/g, ' ');
  if (!ROSTER_DAY_RE.test(q) || !ON_DUTY_RE.test(q) || OPEN_TIMES_RE.test(q)) return null;
  const dentists = Array.isArray(clinicData?.dentists) ? clinicData.dentists : [];
  if (!dentists.some((d) => Array.isArray(d.schedules) && d.schedules.length)) return null;
  const named = matchDentistInPrompt(q, dentists);
  // "Is Dr. Lim free on Friday?" asks for open times: the live slot check answers that.
  if (named ? /\bfree\b/.test(q) : !(DENTIST_WORD_RE.test(q) || /\bwho\b/.test(q))) return null;

  const services = Array.isArray(clinicData?.services) ? clinicData.services : [];
  const service = matchServiceInPrompt(q, services);
  const serviceId = service && !String(service.id).startsWith('sample-') ? service.id : undefined;
  const bookCard = (d) => ({
    type: 'cta',
    label: `Book with ${dentistName(d.full_name)}`,
    href: route(ROUTES.book, { dentist: d.id, service: serviceId }),
  });
  const line = ({ d, shifts }) =>
    `• **${dentistName(d.full_name)}** — ${d.specialization || 'General Dentistry'}, ${shiftHours(shifts)}`;
  const clock = manilaClock(now);
  const target = rosterDay(q, clock);
  const stillIn = (shifts) => !target.isToday || shifts.some((s) => minutesOf(s.end_time) > clock.minutes);
  const pickTime = `Tap a name to see their open times${service ? ` for ${service.name}` : ''} and book.`;
  const suggestions = [
    {
      label: target.isToday ? 'Open times today' : 'Check open times',
      prompt: target.isToday ? 'What open times are there today?' : 'Check open slots this week',
    },
    { label: 'Browse treatments & fees', prompt: 'What services do you offer?' },
  ];

  if (named) {
    const name = dentistName(named.full_name);
    const shifts = shiftsOn(named, target.day);
    if (!(Array.isArray(named.schedules) && named.schedules.length)) return null;
    if (shifts.length && stillIn(shifts)) {
      return {
        reply: `Yes, ${name} is in ${lowerFirst(target.label)}, ${shiftHours(shifts)}. Tap below to see their open times and book.`,
        richCards: [bookCard(named)],
        suggestions,
      };
    }
    const next = nextDayIn([named], target.day, clock);
    const lead = shifts.length
      ? `${name} has finished for today (${shiftHours(shifts)}).`
      : `${name} isn't in ${lowerFirst(target.label)}.`;
    return {
      reply: `${lead}${next ? ` They're next in ${next.label}, ${shiftHours(next.people[0].shifts)}.` : ''}`,
      richCards: [bookCard(named)],
      suggestions,
    };
  }

  const onDay = dentists.map((d) => ({ d, shifts: shiftsOn(d, target.day) })).filter((x) => x.shifts.length);
  const inNow = onDay.filter((x) => stillIn(x.shifts));
  if (inNow.length) {
    return {
      reply: `${target.label}, ${inNow.length === 1 ? 'this dentist is' : 'these dentists are'} in:\n${inNow
        .map(line)
        .join('\n')}\n${pickTime}`,
      richCards: inNow.slice(0, 3).map((x) => bookCard(x.d)),
      suggestions,
    };
  }
  const next = nextDayIn(dentists, target.day, clock);
  const lead = onDay.length
    ? `Our dentists have finished for today (${DAY_NAMES[target.day]}).`
    : `No dentists are in ${lowerFirst(target.label)}.`;
  return {
    reply: next
      ? `${lead} The next dentists in are ${next.label}:\n${next.people.map(line).join('\n')}\n${pickTime}`
      : lead,
    richCards: (next?.people ?? []).slice(0, 3).map((x) => bookCard(x.d)),
    suggestions: next ? suggestions.slice(1) : suggestions,
  };
}

/** Matches a treatment mentioned in text by full name or distinctive keyword. */
export function matchServiceInPrompt(q, services = []) {
  return (
    services.find((s) => q.includes(String(s.name || '').toLowerCase())) ||
    services.find((s) =>
      String(s.name || '')
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !GENERIC_SERVICE_WORDS.has(w))
        .some((w) => q.includes(w.replace(/s$/, '')))
    ) ||
    null
  );
}

/** Matches a dentist mentioned in text by surname, first name, or phonetic Dr. name. */
export function matchDentistInPrompt(q, dentists = []) {
  const direct = dentists.find((d) => {
    const words = String(d.full_name || '')
      .toLowerCase()
      .replace(/^(dr|dra|doctor)\.?\s+/, '')
      .split(/\s+/)
      .filter(Boolean);
    const initial = words.map((w) => /^[a-z]\.$/.test(w)).lastIndexOf(true);
    const surname = initial >= 0 ? words.slice(initial + 1).join(' ') : words[words.length - 1];
    const first = words[0];
    return (surname && q.includes(surname)) || (first && first.length >= 4 && q.includes(first));
  });
  if (direct) return direct;
  const asked = dentistNameInQuestion(q);
  if (!asked) return null;
  const fuzzy = findDentistsByName(dentists, asked);
  return fuzzy.length === 1 ? fuzzy[0] : null;
}

function isMultiPartOrConversational(raw, hasHistory) {
  const trimmed = String(raw || '').trim();
  const q = trimmed.toLowerCase();
  if ((trimmed.match(/\?/g) || []).length > 1) return true;
  if (hasHistory && FOLLOWUP_PRONOUN_RE.test(q)) return true;
  const wordCount = trimmed.split(/\s+/).length;
  if (wordCount > 18) return true;
  if (wordCount > 11 && /\b(and|also|plus|while|because|if)\b/.test(q)) return true;
  return false;
}

/**
 * Answers a visitor/patient question straight from cached website clinic data
 * when the answer is 100% deterministic on the website. Returns `null` whenever
 * live slot checks, personal account lookups, or conversational Gemini reasoning
 * will give a better answer.
 */
/**
 * "Open the chat", "close the window", "open braces": an order to open or
 * close something, not a question about opening hours. "Open on Sunday?" and
 * "close today?" still ask about the hours.
 */
export function isOpenCloseCommand(message) {
  return /^(?:(?:hey|hi|ok|okay|robi|please|pls|kindly|can you|could you|would you)[\s,]+)*(?:open|close|shut)\b(?!.*\b(?:hours?|today|tonight|tomorrow|now|time|when|until|till|late|early|sundays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|weekends?|holidays?)\b)/i.test(
    String(message || '').trim()
  );
}

export function tryInstantPatientReply(question, clinicData, options = {}) {
  const raw = String(question || '').trim();
  if (!raw) return null;
  // "Hello, good evening! Who is in today?": say the greeting back, then answer.
  const { greeting, rest } = splitGreeting(raw);
  if (greeting && rest) return withGreeting(instantPatientAnswer(rest, clinicData, options), greeting);
  return instantPatientAnswer(raw, clinicData, options, greeting);
}

/** `greeting` is set when the whole message is a greeting ("Hello good evening"). */
function instantPatientAnswer(raw, clinicData, { role = 'guest', history = [], now = new Date() } = {}, greeting = null) {
  const q = raw.toLowerCase();
  const hasHistory = Array.isArray(history) && history.some((m) => m?.role === 'assistant');

  // 1. Immediate safety triage for dental pain / swelling / emergencies
  if (URGENT_RE.test(q)) {
    return {
      mood: 'alert',
      reply:
        "I'm really sorry you're in discomfort. I'm Robi, an AI assistant (not a dentist), so I can't diagnose or prescribe. Rinse gently with lukewarm water and avoid chewing on that side. For trouble breathing or swallowing, heavy bleeding, high fever, or spreading swelling, please seek urgent emergency care immediately — otherwise, book an urgent check-up or contact our front desk.",
      richCards: [
        { type: 'cta', label: 'Book an urgent check-up', href: ROUTES.book },
        { type: 'cta', label: 'Contact the front desk', href: ROUTES.contact },
      ],
      suggestions: [
        { label: 'Clinic hours & phone', prompt: 'What are the clinic hours?' },
        { label: 'Check open times', prompt: 'Check open slots this week' },
      ],
    };
  }

  // Not the patient assistant's job (staff/admin features, off-topic): refuse
  // at once, even before clinic data has loaded.
  const refusal = patientScopeRefusal(q, { role });
  if (refusal) return refusal;

  // 2. Greetings, thanks, farewells, identity. A greeting is said back the way
  // it was given ("Hello, good evening!") and needs no clinic data.
  if (greeting) {
    const greet = greeting;
    return {
      reply: hasHistory
        ? `${greet}! What can I help you with?`
        : // What Robi can do is told only when asked ("What can you do?").
          `${greet}! I'm Robi, DentaCare's virtual front desk. What can I do for you?`,
      richCards: [],
      suggestions:
        role === 'patient'
          ? [
              { label: 'My upcoming visits', prompt: 'Show my upcoming visits' },
              { label: 'Browse treatments & fees', prompt: 'What services do you offer?' },
              { label: 'Check open times', prompt: 'Check open slots this week' },
            ]
          : [
              { label: 'Browse treatments & fees', prompt: 'What services do you offer?' },
              { label: 'Meet our dentists', prompt: 'Who are your dentists?' },
              { label: 'Clinic hours', prompt: 'What are the clinic hours?' },
            ],
    };
  }

  if (/^(thanks|thank you|ty|salamat|thx)\b[\s,!.]*(so much|a lot)?[\s,!.]*(robi)?[\s,!.?]*$/.test(q)) {
    return {
      reply: "You're very welcome! Anything else I can help with?",
      richCards: [],
      suggestions: [
        { label: 'Book an appointment', prompt: 'Book an appointment' },
        { label: 'Clinic hours', prompt: 'What are the clinic hours?' },
      ],
    };
  }

  if (/^(bye|goodbye|see you( later| soon)?)\b[\s,!.]*(robi)?[\s,!.?]*$/.test(q)) {
    return { reply: 'Take care, and keep smiling!', richCards: [], suggestions: [] };
  }

  if (WHAT_CAN_YOU_DO_RE.test(q)) {
    return {
      reply:
        "I'm Robi, DentaCare's virtual front desk. I can answer questions about our treatments and fees, dentists, clinic hours, and open times — and for signed-in patients, look up visits, bills, and records or prepare reschedules and cancellations.",
      richCards: [],
      suggestions: [
        { label: 'Browse treatments', prompt: 'What services do you offer?' },
        { label: 'Meet our dentists', prompt: 'Who are your dentists?' },
        { label: 'Check open times', prompt: 'Check open slots this week' },
      ],
    };
  }

  if (/^(how are you|how'?s it going|kumusta ka)( doing)?( today| po)?[\s,!.?]*$/.test(q)) {
    return {
      reply: "I'm doing great, thanks for asking! What can I help you with today?",
      richCards: [],
      suggestions: [
        { label: 'Browse treatments & fees', prompt: 'What services do you offer?' },
        { label: 'Who is in today?', prompt: 'Which dentists are available today?' },
      ],
    };
  }

  // "How can I create an account?", "I forgot my password": the website's own
  // steps, exact, with no clinic data needed.
  if (!isMultiPartOrConversational(raw, hasHistory)) {
    const guide = siteGuideReply(q, { role });
    if (guide) return { reply: guide.reply, richCards: guide.richCards, suggestions: [] };
  }

  if (!clinicData) return null;

  // "Who is the available dentist today?": the dentists in that day, with their hours.
  const roster = dentistRosterReply(q, clinicData, { now });
  if (roster) return roster;

  // 3. Escalate anything personal (for signed-in patients), live-slot based, advisory, or multi-turn
  if (PERSONAL_PATIENT_RE.test(q)) {
    // A staff account has no visits or bills of its own: a patient's are looked up on the dashboard.
    if (role === 'admin' && /\b(my|mine|do i|i owe)\b/.test(q)) return staffWorkOnDashboard({ personal: true });
    if (role === 'guest' && /\b(my|mine|do i|i owe)\b/.test(q)) {
      return {
        reply:
          'Please log in first so I can look up your appointments, bills, or treatment records securely. In the meantime, I can share clinic treatments, fees, or hours right away.',
        richCards: [{ type: 'cta', label: 'Log in to your account', href: ROUTES.login }],
        suggestions: [
          { label: 'Browse treatments', prompt: 'What services do you offer?' },
          { label: 'Clinic hours', prompt: 'What are the clinic hours?' },
        ],
      };
    }
    return null;
  }

  if (LIVE_SLOTS_RE.test(q) || ADVISORY_OR_COMPLEX_RE.test(q) || isMultiPartOrConversational(raw, hasHistory)) {
    return null;
  }

  const services = Array.isArray(clinicData.services) ? clinicData.services : [];
  const dentists = Array.isArray(clinicData.dentists) ? clinicData.dentists : [];
  const clinicInfo = clinicData.clinicInfo || null;
  const matchedService = matchServiceInPrompt(q, services);
  const askedDentistName = dentistNameInQuestion(q);
  const namedDentists = askedDentistName ? findDentistsByName(dentists, askedDentistName) : [];
  const matchedDentist = matchDentistInPrompt(q, dentists) || (namedDentists.length === 1 ? namedDentists[0] : null);

  // If the user named a Dr. and dentists haven't loaded from Supabase yet, let the server check.
  if ((askedDentistName || /\b(dentist|dentists|doctor|doctors|team|ortho)\b/.test(q)) && !dentists.length) {
    return null;
  }

  // Unknown Dr. <name> when dentists ARE loaded
  if (askedDentistName && !matchedDentist && dentists.length) {
    return {
      reply: namedDentists.length
        ? `Did you mean ${namedDentists.map((d) => dentistName(d.full_name)).join(' or ')}?`
        : unknownDentistReply(dentists.map((d) => dentistName(d.full_name))),
      richCards: [{ type: 'cta', label: 'Meet our dentists', href: ROUTES.about }],
      suggestions: dentists.slice(0, 2).map((d) => ({
        label: `Book with ${dentistName(d.full_name)}`,
        prompt: `Book with ${dentistName(d.full_name)}`,
      })),
    };
  }

  // 4. Direct booking request ("Book an appointment", "Book with Dr. De Guzman")
  if (/\b(book|booking|reserve|set an appointment|make an appointment)\b/.test(q)) {
    const href = route(ROUTES.book, {
      dentist: matchedDentist?.id,
      service: matchedService && !String(matchedService.id).startsWith('sample-') ? matchedService.id : undefined,
    });
    const who = matchedDentist ? dentistName(matchedDentist.full_name) : '';
    const what = matchedService ? ` for ${matchedService.name}` : '';
    return {
      reply: `Certainly. Tap below to open the booking page${who ? ` with ${who} already selected` : ''}${what}, where you can pick your preferred date and time.`,
      richCards: [{ type: 'cta', label: who ? `Book with ${who}` : 'Open the booking page', href }],
      suggestions: [
        { label: 'Check open times first', prompt: 'Check open slots this week' },
        { label: 'Browse treatments & fees', prompt: 'What services do you offer?' },
      ],
    };
  }

  // 5. First-visit / check-up walkthrough
  if (/\b(what happens|first visit|prepare for)\b/.test(q)) {
    const checkup = services.find((s) => /check/i.test(s.name)) || services[0] || null;
    return {
      reply:
        `During a check-up${checkup?.price ? ` (${pesoWords(checkup.price)}, ~${checkup.duration_minutes ?? 30} minutes)` : ''}, your dentist reviews your dental history, gently examines your teeth and gums, and explains your options and exact cost before any treatment begins.`,
      richCards: checkup
        ? [{ type: 'service', service: checkup }]
        : [{ type: 'cta', label: 'Book a check-up', href: ROUTES.book }],
      suggestions: [
        { label: 'Check open times', prompt: 'Check open slots this week' },
        { label: 'Meet our dentists', prompt: 'Who are your dentists?' },
      ],
    };
  }

  // 6. Specific treatment question (price, duration, or overview)
  if (matchedService && !matchedDentist) {
    const fee = matchedService.price != null ? pesoWords(matchedService.price) : null;
    const mins = matchedService.duration_minutes ?? 30;
    const desc = matchedService.description ? ` ${matchedService.description}` : '';
    return {
      reply: `${matchedService.name} starts at ${fee || 'a dentist-confirmed fee'} and takes about ${mins} minutes.${desc} Your dentist confirms the final plan before starting.`,
      richCards: [{ type: 'service', service: matchedService }],
      suggestions: [
        { label: `Check ${matchedService.name} slots`, prompt: `Check open times for ${matchedService.name}` },
        { label: 'See all treatments', prompt: 'What services do you offer?' },
      ],
    };
  }

  // 7. Specific dentist lookup (bio, specialty, working days)
  if (matchedDentist) {
    const name = dentistName(matchedDentist.full_name);
    const spec = matchedDentist.specialization || 'General Dentistry';
    const sched = formatDentistSchedule(matchedDentist.schedules);
    const bio = matchedDentist.bio ? ` ${matchedDentist.bio}` : '';
    return {
      reply: `${name} is our ${spec} specialist.${bio}${sched ? ` Regular clinic hours: ${sched}.` : ''} Would you like to book a visit with them?`,
      richCards: [
        {
          type: 'cta',
          label: `Book with ${name}`,
          href: route(ROUTES.book, { dentist: matchedDentist.id }),
        },
      ],
      suggestions: [
        { label: `When is ${name} free?`, prompt: `When is ${name} free for a check-up?` },
        { label: 'Browse treatments', prompt: 'What services do you offer?' },
      ],
    };
  }

  // 8. Full treatments / prices list ("who …?" asks for a dentist, even when it mentions a treatment)
  if (
    services.length &&
    !ASKS_WHO_RE.test(q) &&
    /\b(services?|treatments?|procedures?|offer|offered|prices?|costs?|fees?|rates?|how much)\b/.test(q)
  ) {
    const lines = services
      .slice(0, 10)
      .map((s) => `• **${s.name}** — ${s.price != null ? pesoWords(s.price) : 'ask at visit'} (~${s.duration_minutes ?? 30} minutes)`)
      .join('\n');
    return {
      reply: `Here are our dental treatments and starting fees:\n${lines}\nYour dentist confirms the final plan after an exam.`,
      richCards: [{ type: 'cta', label: 'Browse treatments', href: ROUTES.services }],
      suggestions: [
        { label: 'Check open times', prompt: 'Check open slots this week' },
        { label: 'Meet our dentists', prompt: 'Who are your dentists?' },
        { label: 'Book an appointment', prompt: 'Book an appointment' },
      ],
    };
  }

  // 9. Dentist team list
  if (dentists.length && /\b(dentists?|doctors?|team|who works|specialists?|orthodontist)\b/.test(q)) {
    const lines = dentists
      .map((d) => {
        const sched = formatDentistSchedule(d.schedules);
        return `• **${dentistName(d.full_name)}** — ${d.specialization || 'General Dentistry'}${sched ? ` (${sched})` : ''}`;
      })
      .join('\n');
    return {
      reply: `Meet our dental team:\n${lines}\nWould you like to check open times with one of them?`,
      richCards: [{ type: 'cta', label: 'Meet our dentists', href: ROUTES.about }],
      suggestions: [
        ...dentists.slice(0, 2).map((d) => ({
          label: `Book with ${dentistName(d.full_name)}`,
          prompt: `Book with ${dentistName(d.full_name)}`,
        })),
        { label: 'Check open times', prompt: 'Check open slots this week' },
      ],
    };
  }

  // 10. Clinic hours, location, phone, email ("open the chat" is a command, not "are you open?")
  if (
    clinicInfo &&
    !isOpenCloseCommand(q) &&
    /\b(hours?|open|opening|close|closing|sunday|location|address|where|located|phone|call|email|contact)\b/.test(q)
  ) {
    const hours = formatClinicHours(clinicInfo);
    const asked = askedClinicFields(q);
    const parts = [
      asked.hours
        ? hours ? `**Clinic hours:** ${hours} (Manila time).` : 'We see patients Monday to Saturday and are closed on Sundays.'
        : null,
      asked.address && clinicInfo.address ? `**Location:** ${clinicInfo.address}.` : null,
      asked.phone && clinicInfo.phone ? `**Phone:** ${clinicInfo.phone}.` : null,
      asked.email && clinicInfo.email ? `**Email:** ${clinicInfo.email}.` : null,
    ].filter(Boolean);
    if (!parts.length) parts.push('The front desk can help with that. You can reach us through the Contact page.');
    return {
      reply: parts.join(' '),
      richCards: [
        { type: 'cta', label: 'Book an appointment', href: ROUTES.book },
        { type: 'cta', label: 'Contact the front desk', href: ROUTES.contact },
      ],
      suggestions: [
        { label: 'Browse treatments & fees', prompt: 'What services do you offer?' },
        { label: 'Check open times', prompt: 'Check open slots this week' },
      ],
    };
  }

  return null;
}

/**
 * Which clinic details a question asks for, so the answer carries only those.
 * "Contact" means how to reach us (phone and email), not the address or hours.
 * A question that names none of them ("clinic info?") gets every detail.
 */
export function askedClinicFields(question) {
  const q = String(question || '').toLowerCase();
  const asked = {
    hours: /\b(hours?|open(ing)?|close[sd]?|closing|sundays?|saturdays?|weekends?|what time)\b/.test(q),
    address: /\b(location|address|where|located|directions?|map|find you|get there)\b/.test(q),
    phone: /\b(phone|call|telephone|mobile|number|contact|reach)\b/.test(q),
    email: /\b(e-?mail|mail|contact|reach)\b/.test(q),
  };
  if (!Object.values(asked).some(Boolean)) return { hours: true, address: true, phone: true, email: true };
  return asked;
}

const STAFF_CUSTOM_WRITE_RE =
  /\b(create (a )?bill|record (a )?payment|mark .* paid|walk-?in|add .* record|diagnosis|medical record|treatment history|cancel .* appointment|move .* to|reschedule .* to|retry .* email|add .* inventory|restock .* by \d+|reply .* saying|draft .* for )\b/;

const STAFF_OTHER_DATE_RE =
  /\b(tomorrow|yesterday|next week|last week|last month|monday|tuesday|wednesday|thursday|friday|saturday|\d{4}-\d{2}-\d{2})\b/;

function findScheduleClashes(appts = []) {
  const active = appts
    .filter((a) => (a.status === 'pending' || a.status === 'confirmed') && a.starts_at && a.dentist_id)
    .slice()
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
  const clashes = [];
  for (let i = 0; i < active.length; i++) {
    const a = active[i];
    const aStart = new Date(a.starts_at).getTime();
    const aEnd = a.ends_at ? new Date(a.ends_at).getTime() : aStart + 30 * 60_000;
    for (let j = i + 1; j < active.length; j++) {
      const b = active[j];
      const bStart = new Date(b.starts_at).getTime();
      if (bStart >= aEnd) break;
      if (a.dentist_id === b.dentist_id) {
        clashes.push({ a, b });
      }
    }
  }
  return clashes;
}

// "How many walk-ins today?", "any walk ins waiting?" (speech often drops the hyphen).
const WALK_IN_RE = /\bwalk[- ]?ins?\b/;
// Asking to add one ("register a walk-in for Ana") is a write, not a question.
const WALK_IN_WRITE_RE = /\b(add|register|book|create|queue|enter|put|record|sign up|check in)\b/;

/** A question about today's walk-ins (not a request to add one, not another day). */
export function isWalkInQuestion(text) {
  const q = String(text || '').toLowerCase();
  return WALK_IN_RE.test(q) && !WALK_IN_WRITE_RE.test(q) && !STAFF_OTHER_DATE_RE.test(q);
}

/**
 * Today's walk-ins from the dashboard store. The count matches the
 * dashboard's Walk-ins card (every walk-in today, whatever its status).
 */
export function walkInsTodayReply(store) {
  const todayIso = todayInManila();
  const appts = Array.isArray(store?.appts) ? store.appts : [];
  const list = appts
    .filter((a) => a.type === 'walk-in' && a.date === todayIso)
    .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
  const fromStats = store?.stats?.walk_ins_today;
  const count = fromStats != null && Number.isFinite(Number(fromStats)) ? Number(fromStats) : list.length;
  const waiting = list.filter((a) => a.status === 'pending' || a.status === 'confirmed');
  const suggestions = [
    { label: 'Today’s schedule', prompt: 'What is on today’s schedule?' },
    { label: 'Morning briefing', prompt: 'Morning Front-Desk Briefing' },
  ];

  if (!count) {
    return {
      mood: 'idle',
      text: 'No walk-ins today yet.',
      nav: 'overview',
      stepperSteps: [{ label: 'Checked today’s walk-ins (0)', status: 'done' }],
      proposedSteps: [],
      suggestions,
    };
  }
  const lines = list
    .slice(0, 6)
    .map((a) => `• ${a.time || fmtTime(a.starts_at)} — **${a.name || 'Walk-in'}** (${a.service || 'Visit'}) · ${String(a.status || '').replace(/_/g, ' ')}`)
    .join('\n');
  const waitingPart = waiting.length ? `, **${waiting.length}** still waiting` : ', none waiting';
  return {
    mood: waiting.length ? 'alert' : 'idle',
    text: `**${count}** walk-in${count === 1 ? '' : 's'} today${waitingPart}.${lines ? `\n${lines}` : ''}`,
    nav: 'overview',
    stepperSteps: [{ label: `Counted ${count} walk-in(s) today`, status: 'done' }],
    proposedSteps: [],
    suggestions,
  };
}

/**
 * Answers a staff operational playbook or single-intent dashboard lookup
 * straight from the live `adminStore` already loaded on the page (< 20 ms).
 * Returns `null` when custom multi-step reasoning, date-range queries, or
 * arbitrary write instructions should go to Gemini `gemini-4-hydrogen`.
 */
export function tryInstantStaffReply(prompt, store, { history = [] } = {}) {
  const raw = String(prompt || '').trim();
  if (!raw) return null;
  // Not the staff copilot's job (a patient's own requests, off-topic): refuse
  // at once, even before the dashboard data has loaded.
  const refusal = staffScopeRefusal(raw);
  if (refusal) return refusal;
  if (!store || (!store.loadedAt && !Array.isArray(store.appts))) return null;
  const q = raw.toLowerCase();
  const hasHistory = Array.isArray(history) && history.some((m) => m?.role === 'assistant');

  // Greetings & small talk: the greeting is said back as given ("Hello, good evening!").
  const { greeting, rest } = splitGreeting(raw);
  if (greeting && !rest) {
    const greet = greeting;
    return {
      mood: 'idle',
      text: `${greet}! What do you need? I can brief you on today, check stock or sort the inquiries.`,
      proposedSteps: [],
      stepperSteps: [],
      suggestions: [
        { label: 'Morning briefing', prompt: 'Morning Front-Desk Briefing' },
        { label: 'Stock & expiry sweep', prompt: 'Stock & Expiry Sweep' },
        { label: 'Inquiry triage', prompt: 'Inquiry Triage' },
      ],
    };
  }

  if (/^(thanks|thank you|ty|salamat|thx)\b[\s,!.]*(so much|a lot)?[\s,!.]*(robi)?[\s,!.?]*$/.test(q)) {
    return {
      mood: 'idle',
      text: 'Anytime! What would you like to check next?',
      proposedSteps: [],
      stepperSteps: [],
      suggestions: [
        { label: 'Today’s schedule', prompt: 'What is on today’s schedule?' },
        { label: 'EOD bills & revenue', prompt: 'EOD Bills & Revenue' },
      ],
    };
  }

  const exactPlaybook = new Set([
    'morning front-desk briefing',
    'conflict & reschedule helper',
    'stock & expiry sweep',
    'inquiry triage',
    'eod bills & revenue',
  ]).has(q);

  // "How many walk-ins today?" is a count the dashboard already has.
  if (isWalkInQuestion(q) && !isMultiPartOrConversational(raw, hasHistory)) return walkInsTodayReply(store);

  if (!exactPlaybook) {
    if (STAFF_CUSTOM_WRITE_RE.test(q) || STAFF_OTHER_DATE_RE.test(q)) return null;
    if (isMultiPartOrConversational(raw, hasHistory)) return null;
  }

  const todayVisits = Array.isArray(store.today) ? store.today : [];
  const appts = Array.isArray(store.appts) ? store.appts : [];
  const stock = Array.isArray(store.stock) ? store.stock : [];
  const bills = Array.isArray(store.bills) ? store.bills : [];
  const inquiries = Array.isArray(store.inquiries) ? store.inquiries : [];
  const patients = Array.isArray(store.patients) ? store.patients : [];
  const dentists = Array.isArray(store.dentists) ? store.dentists : [];

  const pending = appts.filter((a) => a.status === 'pending');
  const lowStock = stock.filter((i) => Number(i.qty ?? i.quantity ?? 0) <= Number(i.min ?? i.min_stock_level ?? 0));
  const todayIso = todayInManila();
  const expired = stock.filter((i) => i.expiry_date && i.expiry_date <= todayIso);
  const unpaidBills = bills.filter((b) => b.status === 'unpaid' || b.status === 'partial');
  const outstanding = unpaidBills.reduce((s, b) => s + Number(b.balance ?? 0), 0);
  const unreadInq = inquiries.filter((i) => i.status === 'new');

  // 1. Morning briefing / pending confirmations
  if (exactPlaybook && q === 'morning front-desk briefing' || /\b(morning briefing|list pending|pending confirmations?|pending appointments?|pending visits?)\b/.test(q)) {
    if (!pending.length) {
      return {
        mood: 'celebrating',
        text: `Morning briefing: **${todayVisits.length}** visit${todayVisits.length === 1 ? '' : 's'} scheduled today and **0** pending approvals — the confirmation queue is all caught up.`,
        nav: 'appointments',
        stepperSteps: [
          { label: `Checked ${todayVisits.length} visit(s) on today’s schedule`, status: 'done' },
          { label: 'Verified 0 pending confirmations', status: 'done' },
        ],
        proposedSteps: [],
        suggestions: [
          { label: 'Today’s schedule', prompt: 'What is on today’s schedule?' },
          { label: 'Stock & expiry sweep', prompt: 'Stock & Expiry Sweep' },
          { label: 'Inquiry triage', prompt: 'Inquiry Triage' },
        ],
      };
    }
    const top = pending
      .slice(0, 5)
      .map((a) => `• ${a.date || fmtDate(a.starts_at, 'short')} ${a.time || fmtTime(a.starts_at)} — **${a.name || 'Patient'}** (${a.service || 'Visit'})`)
      .join('\n');
    const step = {
      id: 'local-bulk-confirm',
      label: `Confirm ${pending.length} pending visit${pending.length === 1 ? '' : 's'} & queue emails`,
      toolName: 'bulk_confirm_appointments',
      args: { appointmentIds: pending.map((a) => a.id), notes: 'Morning batch confirmation' },
      target: `${pending.length} pending visit(s): ${pending.slice(0, 2).map((a) => a.name || 'Patient').join(', ')}${pending.length > 2 ? '…' : ''}`,
      change: 'Confirm conflict-free pending appointments',
      sideEffect: 'Queues patient confirmation emails in email_outbox & writes admin_audit_logs',
    };
    return {
      mood: 'awaiting_approval',
      text: `Morning briefing: **${todayVisits.length}** visit${todayVisits.length === 1 ? '' : 's'} on today’s schedule and **${pending.length}** pending confirmation${pending.length === 1 ? '' : 's'}:\n${top}`,
      nav: 'appointments',
      stepperSteps: [
        { label: `Scanned ${todayVisits.length} scheduled visit(s) today`, status: 'done' },
        { label: `Found ${pending.length} pending confirmation(s)`, status: 'done' },
        { label: 'Approve batch confirmation & queue patient emails', status: 'waiting' },
      ],
      proposedSteps: [step],
      suggestions: [],
    };
  }

  // 2. Today's schedule
  if (/\b(today'?s schedule|schedule today|who is coming today|visits today|appointments today)\b/.test(q)) {
    if (!todayVisits.length) {
      return {
        mood: 'idle',
        text: 'Nothing is scheduled on the clinic calendar for today yet.',
        nav: 'appointments',
        stepperSteps: [{ label: 'Checked today’s schedule (0 visits)', status: 'done' }],
        proposedSteps: [],
        suggestions: [
          { label: 'Pending confirmations', prompt: 'List pending appointments' },
          { label: 'Stock & expiry sweep', prompt: 'Stock & Expiry Sweep' },
        ],
      };
    }
    const lines = todayVisits
      .slice(0, 8)
      .map(
        (v) =>
          `• ${v.time || fmtTime(v.starts_at)} — **${v.patient || v.name || 'Patient'}** (${v.service || 'Visit'} with ${dentistName(v.dentist) || 'dentist'}) · ${v.status}`
      )
      .join('\n');
    return {
      mood: 'idle',
      text: `Today’s schedule has **${todayVisits.length}** visit${todayVisits.length === 1 ? '' : 's'}:\n${lines}`,
      nav: 'appointments',
      stepperSteps: [{ label: `Loaded ${todayVisits.length} today visit(s)`, status: 'done' }],
      proposedSteps: [],
      suggestions: [
        { label: 'Morning briefing', prompt: 'Morning Front-Desk Briefing' },
        { label: 'Conflict check', prompt: 'Conflict & Reschedule Helper' },
        { label: 'EOD bills & revenue', prompt: 'EOD Bills & Revenue' },
      ],
    };
  }

  // 3. Conflict & reschedule helper
  if ((exactPlaybook && q === 'conflict & reschedule helper') || /\b(conflicts?|double[- ]?book|clashes?)\b/.test(q)) {
    const active = appts.filter((a) => a.status === 'pending' || a.status === 'confirmed');
    const clashes = findScheduleClashes(appts);
    if (!clashes.length) {
      return {
        mood: 'celebrating',
        text: `Schedule audit clean: **0** overlapping bookings across **${active.length}** active upcoming visit${active.length === 1 ? '' : 's'} and **${dentists.length}** dentist${dentists.length === 1 ? '' : 's'}.`,
        nav: 'appointments',
        stepperSteps: [
          { label: `Checked ${active.length} active upcoming visit(s)`, status: 'done' },
          { label: `Verified 0 overlaps across ${dentists.length} dentist schedule(s)`, status: 'done' },
        ],
        proposedSteps: [],
        suggestions: [
          { label: 'Today’s schedule', prompt: 'What is on today’s schedule?' },
          { label: 'Morning briefing', prompt: 'Morning Front-Desk Briefing' },
        ],
      };
    }
    const lines = clashes
      .slice(0, 4)
      .map(
        ({ a, b }) =>
          `• ${a.date || fmtDate(a.starts_at, 'short')} ${a.time || fmtTime(a.starts_at)}: **${a.name}** overlaps with **${b.name}** (${dentistName(a.dentist)})`
      )
      .join('\n');
    return {
      mood: 'alert',
      text: `Found **${clashes.length}** schedule overlap${clashes.length === 1 ? '' : 's'}:\n${lines}\nAsk me to reschedule either visit to a new time, or open Appointments to pick a slot.`,
      nav: 'appointments',
      stepperSteps: [
        { label: `Audited ${active.length} active visit(s)`, status: 'done' },
        { label: `Flagged ${clashes.length} overlapping slot(s)`, status: 'failed' },
      ],
      proposedSteps: [],
      suggestions: [{ label: 'Today’s schedule', prompt: 'What is on today’s schedule?' }],
    };
  }

  // 4. Stock & expiry sweep
  if ((exactPlaybook && q === 'stock & expiry sweep') || /\b(low[- ]?stock|out of stock|expired stock|stock sweep|inventory alerts?|check (low )?stock)\b/.test(q)) {
    if (!lowStock.length && !expired.length) {
      return {
        mood: 'celebrating',
        text: `Stock & expiry sweep clean — all **${stock.length}** inventory items are above minimum levels and within expiry dates.`,
        nav: 'stock',
        stepperSteps: [
          { label: `Audited ${stock.length} inventory SKU(s)`, status: 'done' },
          { label: '0 low-stock or expired items', status: 'done' },
        ],
        proposedSteps: [],
        suggestions: [
          { label: 'Morning briefing', prompt: 'Morning Front-Desk Briefing' },
          { label: 'EOD bills & revenue', prompt: 'EOD Bills & Revenue' },
        ],
      };
    }
    const list = lowStock
      .slice(0, 6)
      .map((i) => `• **${i.name || i.item_name}**: ${i.qty ?? i.quantity} ${i.unit || 'pcs'} left (minimum ${i.min ?? i.min_stock_level ?? 0})`)
      .join('\n');
    const expList = expired
      .slice(0, 4)
      .map((i) => `• **${i.name || i.item_name}** expired ${i.expiry_date}`)
      .join('\n');
    const proposedSteps = lowStock.slice(0, 3).map((i, idx) => {
      const itemName = i.name || i.item_name;
      const qty = i.qty ?? i.quantity ?? 0;
      const min = i.min ?? i.min_stock_level ?? 0;
      const delta = Math.max(5, min - qty + 5);
      return {
        id: `local-restock-${idx}`,
        label: `Restock +${delta} ${i.unit || 'pcs'} of ${itemName}`,
        toolName: 'adjust_inventory',
        args: { itemId: i.id, delta, action: 'stock_in', notes: 'Robi restock plan' },
        target: `${itemName} (currently ${qty} ${i.unit || 'pcs'}, min ${min})`,
        change: `Increase stock quantity by +${delta} ${i.unit || 'pcs'}`,
        sideEffect: 'Logs stock_in in inventory_logs & admin_audit_logs',
      };
    });
    const detailBlocks = [list, expList ? `Expired:\n${expList}` : ''].filter(Boolean).join('\n');
    return {
      mood: proposedSteps.length ? 'awaiting_approval' : 'alert',
      text: `Stock & expiry sweep found **${lowStock.length}** low-stock and **${expired.length}** expired item${expired.length === 1 ? '' : 's'}:\n${detailBlocks}`,
      nav: 'stock',
      stepperSteps: [
        { label: `Scanned ${stock.length} inventory SKUs`, status: 'done' },
        { label: `Flagged ${lowStock.length} low-stock & ${expired.length} expired`, status: 'done' },
        ...(proposedSteps.length
          ? [{ label: `Approve ${proposedSteps.length} restock adjustment(s)`, status: 'waiting' }]
          : []),
      ],
      proposedSteps,
      suggestions: proposedSteps.length ? [] : [{ label: 'Morning briefing', prompt: 'Morning Front-Desk Briefing' }],
    };
  }

  // 5. Inquiry triage
  if ((exactPlaybook && q === 'inquiry triage') || /\b(inquiry triage|unread inquir\w*|new inquir\w*|contact inbox|unread messages?)\b/.test(q)) {
    if (!unreadInq.length) {
      return {
        mood: 'celebrating',
        text: 'Inquiry triage: **0** unread patient inquiries waiting — the inbox is clear.',
        nav: 'inquiries',
        stepperSteps: [{ label: 'Checked contact inbox (0 unread)', status: 'done' }],
        proposedSteps: [],
        suggestions: [
          { label: 'Morning briefing', prompt: 'Morning Front-Desk Briefing' },
          { label: 'EOD bills & revenue', prompt: 'EOD Bills & Revenue' },
        ],
      };
    }
    const preview = unreadInq
      .slice(0, 4)
      .map((i) => `• **${i.name || 'Visitor'}**: "${String(i.message || '').slice(0, 65)}${String(i.message || '').length > 65 ? '…' : ''}"`)
      .join('\n');
    const proposedSteps = unreadInq.slice(0, 3).map((i, idx) => ({
      id: `local-inq-${idx}`,
      label: `Draft & mark reply to ${i.name || 'Patient'}`,
      toolName: 'draft_and_send_inquiry_reply',
      args: {
        inquiryId: i.id,
        recipientEmail: i.email || '',
        recipientName: i.name || 'Patient',
        replyBody: `Hi ${i.name || 'there'}, thank you for reaching out to DentaCare Clinic! Our front desk team received your message and would be happy to help schedule your visit. Let us know what day works best for you.`,
      },
      target: `${i.name || 'Patient'} (${i.email || 'no email'})`,
      change: 'Draft warm front-desk reply & mark inquiry replied',
      sideEffect: 'Queues email reply & records admin_audit_logs',
    }));
    return {
      mood: 'awaiting_approval',
      text: `Inquiry triage found **${unreadInq.length}** unread inquiry${unreadInq.length === 1 ? '' : 'ies'}:\n${preview}`,
      nav: 'inquiries',
      stepperSteps: [
        { label: `Loaded ${unreadInq.length} unread contact inquiry(s)`, status: 'done' },
        { label: `Prepared ${proposedSteps.length} editable reply draft(s)`, status: 'waiting' },
      ],
      proposedSteps,
      suggestions: [],
    };
  }

  // 6. EOD Bills & Revenue / Unpaid balances
  if ((exactPlaybook && q === 'eod bills & revenue') || /\b(eod|unpaid bills?|outstanding bills?|open bills?|today'?s revenue|revenue today|billing summary)\b/.test(q)) {
    const revToday = Number(store.stats?.revenue_today ?? 0);
    const topOpen = unpaidBills
      .slice(0, 5)
      .map((b) => `• **${b.patient_name || b.patient?.full_name || 'Patient'}**: ${pesoWords(b.balance)} left (${b.description || 'Dental bill'})`)
      .join('\n');
    return {
      mood: unpaidBills.length ? 'alert' : 'celebrating',
      text:
        `Billing & revenue snapshot:\n` +
        `• Today’s recorded revenue: **${pesoWords(revToday)}**\n` +
        `• Open / partial bills: **${unpaidBills.length}** (${pesoWords(outstanding)} total outstanding)` +
        (topOpen ? `\n${topOpen}` : ''),
      nav: 'bills',
      stepperSteps: [
        { label: `Audited ${bills.length} billing record(s)`, status: 'done' },
        { label: 'Calculated today’s collections & open balances', status: 'done' },
      ],
      proposedSteps: [],
      suggestions: [
        { label: 'Today’s schedule', prompt: 'What is on today’s schedule?' },
        { label: 'Stock & expiry sweep', prompt: 'Stock & Expiry Sweep' },
        { label: 'Morning briefing', prompt: 'Morning Front-Desk Briefing' },
      ],
    };
  }

  // 7. Quick patient directory lookup from loaded store
  const patMatch = q.match(/^(?:find|search|look up)\s+patient\s+([a-z0-9@._ -]{2,40})[?.!]*$/);
  if (patMatch && patients.length) {
    const needle = patMatch[1].trim();
    const hits = patients.filter(
      (p) =>
        String(p.full_name || '').toLowerCase().includes(needle) ||
        String(p.email || '').toLowerCase().includes(needle) ||
        String(p.username || '').toLowerCase().includes(needle)
    );
    if (hits.length) {
      const lines = hits
        .slice(0, 5)
        .map((p) => `• **${p.full_name || p.username}**${p.email ? ` (${p.email})` : ''}${p.phone ? ` · ${p.phone}` : ''}`)
        .join('\n');
      return {
        mood: 'idle',
        text: `Found **${hits.length}** matching patient${hits.length === 1 ? '' : 's'}:\n${lines}`,
        nav: 'patients',
        stepperSteps: [{ label: `Matched ${hits.length} patient(s) in directory`, status: 'done' }],
        proposedSteps: [],
        suggestions: hits.slice(0, 2).map((p) => ({
          label: `${(p.full_name || 'Patient').split(' ')[0]}’s full record`,
          prompt: `Show full medical record and bills for ${p.full_name || p.email}`,
        })),
      };
    }
  }

  // 8. Dashboard overview / KPI status
  if (/\b(dashboard|overview|kpi|clinic status|at a glance|summary)\b/.test(q)) {
    return {
      mood: pending.length || lowStock.length ? 'alert' : 'idle',
      text:
        `Clinic snapshot right now:\n` +
        `• Visits today: **${todayVisits.length}**\n` +
        `• Pending confirmations: **${pending.length}**\n` +
        `• Open bills: **${unpaidBills.length}** (${peso(outstanding)})\n` +
        `• Low/out-of-stock items: **${lowStock.length}**\n` +
        `• Unread inquiries: **${unreadInq.length}**`,
      nav: 'overview',
      stepperSteps: [{ label: 'Read live dashboard KPI store', status: 'done' }],
      proposedSteps: [],
      suggestions: [
        { label: 'Morning briefing', prompt: 'Morning Front-Desk Briefing' },
        { label: 'Stock & expiry sweep', prompt: 'Stock & Expiry Sweep' },
        { label: 'Inquiry triage', prompt: 'Inquiry Triage' },
      ],
    };
  }

  return null;
}

/**
 * Compact summary of the current public/patient page so Gemini never re-asks
 * what is on screen. `screen` is the scan of what the person can see
 * (robi-navigator.js formatScreenScan); it leads, the loaded data follows.
 */
export function buildPatientPageContext(clinicData, screen = '') {
  const path = typeof location !== 'undefined' ? location.pathname + location.search : '';
  const parts = [];
  if (screen) parts.push(String(screen).slice(0, 1500));
  else if (path) parts.push(`Page: ${path}`);
  const data = [];
  if (clinicData?.dentists?.length) {
    data.push(
      `Loaded dentists: ${clinicData.dentists.map((d) => `${dentistName(d.full_name)} [id=${d.id}]`).join(', ')}`
    );
  }
  if (clinicData?.services?.length) {
    data.push(
      `Loaded services: ${clinicData.services
        .slice(0, 8)
        .map((s) => `${s.name} (${pesoWords(s.price)})`)
        .join(', ')}`
    );
  }
  if (data.length) parts.push(data.join(' | ').slice(0, 800));
  return parts.join('\n').slice(0, 2300);
}

/**
 * Compact live dashboard snapshot sent to Gemini when a staff prompt needs
 * complex reasoning, after the scan of the view on screen when given.
 */
export function buildStaffPageContext(store, screen = '', { analysis = '', analysisFirst = false } = {}) {
  const snapshot = buildStaffStoreSnapshot(store);
  // The scan of the whole view (with the controls Robi can use) first; the live numbers fill the rest.
  const scan = screen ? String(screen).slice(0, STAFF_SCAN_CHARS) : '';
  // `analysis`: the clinic analytics digest (robi-analytics.js). It leads for an
  // analysis question, so it is never the part a size limit cuts.
  const parts = analysisFirst ? [analysis, snapshot, scan] : [scan, snapshot, analysis];
  return parts.filter(Boolean).join('\n').slice(0, STAFF_CONTEXT_CHARS);
}

/** The staff page context: the whole view's scan, the dashboard numbers and the analysis (the server keeps up to 11,000). */
const STAFF_SCAN_CHARS = 6000;
const STAFF_CONTEXT_CHARS = 10800;

function buildStaffStoreSnapshot(store) {
  if (!store || (!store.loadedAt && !Array.isArray(store.appts))) return '';
  const todayVisits = Array.isArray(store.today) ? store.today : [];
  const appts = Array.isArray(store.appts) ? store.appts : [];
  const stock = Array.isArray(store.stock) ? store.stock : [];
  const bills = Array.isArray(store.bills) ? store.bills : [];
  const inquiries = Array.isArray(store.inquiries) ? store.inquiries : [];
  const pending = appts.filter((a) => a.status === 'pending');
  const lowStock = stock.filter((i) => Number(i.qty ?? i.quantity ?? 0) <= Number(i.min ?? i.min_stock_level ?? 0));
  const unpaid = bills.filter((b) => b.status === 'unpaid' || b.status === 'partial');
  const outstanding = unpaid.reduce((s, b) => s + Number(b.balance ?? 0), 0);
  const unread = inquiries.filter((i) => i.status === 'new');

  const lines = [
    `Today visits: ${todayVisits.length}`,
    `Pending confirmations: ${pending.length}${
      pending.length
        ? ` (${pending
            .slice(0, 4)
            .map((a) => `${a.name || 'Patient'} ${a.date || ''} ${a.time || ''} [id=${a.id}]`)
            .join('; ')})`
        : ''
    }`,
    `Low stock: ${lowStock.length}${
      lowStock.length
        ? ` (${lowStock
            .slice(0, 4)
            .map((i) => `${i.name || i.item_name}: ${i.qty ?? i.quantity}/${i.min ?? i.min_stock_level} ${i.unit || 'pcs'} [id=${i.id}]`)
            .join('; ')})`
        : ''
    }`,
    `Open bills: ${unpaid.length} (${pesoWords(outstanding)} total)`,
    `Revenue today: ${pesoWords(store.stats?.revenue_today ?? 0)}`,
    `Unread inquiries: ${unread.length}${
      unread.length
        ? ` (${unread
            .slice(0, 3)
            .map((i) => `${i.name} <${i.email || ''}> [id=${i.id}]`)
            .join('; ')})`
        : ''
    }`,
  ];
  return lines.join(' | ').slice(0, 1150);
}
