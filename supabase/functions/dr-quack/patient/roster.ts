// "Who is the available dentist today?" answered from each dentist's weekly
// hours (list_dentists returns them). Used by the offline replies; the model
// answers the same question from the clinic facts in its prompt. Mirrors
// dentistRosterReply in frontend/assets/js/components/dr-quack-instant.js.
import type { RichCard } from '../conversations.ts';
import { BOOKING_PAGE, findDentistsByName, dentistNameInQuestion } from './lookups.ts';

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ROSTER_DAY_RE =
  /\b(today|now|right now|tonight|this (morning|afternoon|evening)|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/;
const ON_DUTY_RE = /\b(available|free|working|works?|in|on duty|on call|around|there|open|accommodate|attend)\b/;
const DENTIST_WORD_RE = /\b(dentists?|doctors?|docs?|dr|dra|dentista)\b/;
// Asking for open times is a live slot check, not a roster question.
const OPEN_TIMES_RE = /\b(slots?|openings?|open times?|what times?|when\b.*\bfree)\b/;

/** "Who …?" asks for a person, so a fee list is the wrong answer. */
export const ASKS_WHO_RE = /\bwho\b|\bwhich (dentists?|doctors?)\b/;

type Shift = { day_of_week: number; start_time: string; end_time: string; is_active?: boolean };
type Dentist = { id: string; full_name: string; specialization?: string | null; schedules?: Shift[] };

/** True when the message asks which dentists are in on a day (today when none is named). */
export function isRosterQuestion(message: string): boolean {
  const q = message.toLowerCase().replace(/\bdr\.? ?quack\b/g, ' ');
  return ROSTER_DAY_RE.test(q) && ON_DUTY_RE.test(q) && !OPEN_TIMES_RE.test(q);
}

function manilaClock(now: Date) {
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
  return { day: DAY_SHORT.indexOf(parts.weekday), minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
}

const minutesOf = (hhmm: unknown) => {
  const m = String(hhmm ?? '').match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

const to12h = (hhmm: unknown) => {
  const m = String(hhmm ?? '').match(/^(\d{1,2}):(\d{2})/);
  if (!m) return String(hhmm ?? '');
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`;
};

const lowerFirst = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;

function shiftsOn(dentist: Dentist, day: number): Shift[] {
  return (Array.isArray(dentist.schedules) ? dentist.schedules : [])
    .filter((s) => Number(s.day_of_week) === day && s.is_active !== false)
    .sort((a, b) => minutesOf(a.start_time) - minutesOf(b.start_time));
}

const shiftHours = (shifts: Shift[]) => shifts.map((s) => `${to12h(s.start_time)}–${to12h(s.end_time)}`).join(' and ');

function nextDayIn(dentists: Dentist[], fromDay: number, today: number) {
  for (let k = 1; k <= 7; k++) {
    const day = (fromDay + k) % 7;
    const people = dentists.map((d) => ({ d, shifts: shiftsOn(d, day) })).filter((x) => x.shifts.length);
    if (people.length) {
      const label = day === (today + 1) % 7 ? `tomorrow (${DAY_NAMES[day]})` : `on ${DAY_NAMES[day]}`;
      return { day, label, people };
    }
  }
  return null;
}

/**
 * The dentists in on the day the message names (today by default), with their
 * hours. Today's answer leaves out dentists who have already finished. Null
 * when the message is not that question or no weekly hours are known.
 */
export function rosterReply(
  message: string,
  dentists: Dentist[],
  now: Date = new Date()
): { reply: string; richCards: RichCard[] } | null {
  if (!isRosterQuestion(message)) return null;
  const q = message.toLowerCase().replace(/\bdr\.? ?quack\b/g, ' ');
  if (!dentists.some((d) => Array.isArray(d.schedules) && d.schedules.length)) return null;
  const askedName = dentistNameInQuestion(q);
  const found = askedName ? findDentistsByName(dentists, askedName) : [];
  const named = found.length === 1 ? (found[0] as Dentist) : null;
  // "Is Dr. Lim free on Friday?" asks for open times: check_available_slots answers that.
  if (named ? /\bfree\b/.test(q) : !(DENTIST_WORD_RE.test(q) || /\bwho\b/.test(q))) return null;
  if (askedName && !named) return null;

  const card = (d: Dentist): RichCard => ({
    type: 'cta',
    label: `Book with ${d.full_name}`,
    href: `${BOOKING_PAGE}?dentist=${encodeURIComponent(d.id)}`,
  });
  const line = ({ d, shifts }: { d: Dentist; shifts: Shift[] }) =>
    `• ${d.full_name} — ${d.specialization || 'General Dentistry'}, ${shiftHours(shifts)}`;
  const clock = manilaClock(now);
  let target = { day: clock.day, isToday: true, label: `Today (${DAY_NAMES[clock.day]})` };
  if (/\btomorrow\b/.test(q)) {
    const day = (clock.day + 1) % 7;
    target = { day, isToday: false, label: `Tomorrow (${DAY_NAMES[day]})` };
  } else {
    const day = DAY_NAMES.findIndex((d) => new RegExp(`\\b${d.toLowerCase()}s?\\b`).test(q));
    if (day >= 0 && day !== clock.day) target = { day, isToday: false, label: `On ${DAY_NAMES[day]}` };
  }
  const stillIn = (shifts: Shift[]) => !target.isToday || shifts.some((s) => minutesOf(s.end_time) > clock.minutes);
  const pickTime = 'Tap a name to see their open times and book.';

  if (named) {
    if (!(Array.isArray(named.schedules) && named.schedules.length)) return null;
    const shifts = shiftsOn(named, target.day);
    if (shifts.length && stillIn(shifts)) {
      return {
        reply: `Yes, ${named.full_name} is in ${lowerFirst(target.label)}, ${shiftHours(shifts)}. Tap below to see their open times and book.`,
        richCards: [card(named)],
      };
    }
    const next = nextDayIn([named], target.day, clock.day);
    const lead = shifts.length
      ? `${named.full_name} has finished for today (${shiftHours(shifts)}).`
      : `${named.full_name} isn't in ${lowerFirst(target.label)}.`;
    return {
      reply: `${lead}${next ? ` They're next in ${next.label}, ${shiftHours(next.people[0].shifts)}.` : ''}`,
      richCards: [card(named)],
    };
  }

  const onDay = dentists.map((d) => ({ d, shifts: shiftsOn(d, target.day) })).filter((x) => x.shifts.length);
  const inNow = onDay.filter((x) => stillIn(x.shifts));
  if (inNow.length) {
    return {
      reply: `${target.label}, ${inNow.length === 1 ? 'this dentist is' : 'these dentists are'} in:\n${inNow.map(line).join('\n')}\n${pickTime}`,
      richCards: inNow.slice(0, 3).map((x) => card(x.d)),
    };
  }
  const next = nextDayIn(dentists, target.day, clock.day);
  const lead = onDay.length
    ? `Our dentists have finished for today (${DAY_NAMES[target.day]}).`
    : `No dentists are in ${lowerFirst(target.label)}.`;
  return {
    reply: next ? `${lead} The next dentists in are ${next.label}:\n${next.people.map(line).join('\n')}\n${pickTime}` : lead,
    richCards: (next?.people ?? []).slice(0, 3).map((x) => card(x.d)),
  };
}
