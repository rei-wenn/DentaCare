// Date / time / money / dentist name formatting (Philippine English).
// All dates and times are shown in Asia/Manila time, regardless of the
// browser's own time zone, so the clinic schedule never shifts for staff or
// patients travelling or using a device set to another region.

const TZ = 'Asia/Manila';
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// "2026-10-20" -> "Tuesday, October 20, 2026"
// style 'short'  -> "Tue, Oct 20" (this week's schedule)
// style 'record' -> "Oct 20, 2026" (a history that spans years)
// An ISO timestamp -> the Manila calendar date of that instant.
const DATE_STYLES = {
  long: { timeZone: TZ, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' },
  short: { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' },
  record: { timeZone: TZ, year: 'numeric', month: 'short', day: 'numeric' },
};
export const fmtDate = (value, style = 'long') => {
  if (!value) return '';
  const d = DATE_ONLY.test(value)
    ? new Date(`${value}T00:00:00+08:00`)
    : new Date(value);
  return d.toLocaleDateString('en-PH', DATE_STYLES[style] || DATE_STYLES.long);
};

// ISO timestamp -> "9:00 AM" in Manila time.
export const fmtTime = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString('en-PH', {
        timeZone: TZ,
        hour: 'numeric',
        minute: '2-digit',
      })
    : '';

// "YYYY-MM-DD" for today in Manila, for <input type="date"> min.
export const todayInManila = () =>
  new Date().toLocaleDateString('en-CA', { timeZone: TZ });

// Day of week (0 = Sunday) for a "YYYY-MM-DD" calendar date, time-zone safe.
export const dayOfWeek = (yyyyMmDd) =>
  new Date(`${yyyyMmDd}T00:00:00Z`).getUTCDay();

// 1500 -> "₱1,500"
export const peso = (n) => (n == null ? '—' : '₱' + Number(n).toLocaleString('en-PH'));

// ---------- Dentist names: always shown with "Dr." ----------
const DR_TITLE = /^(?:dr|dra|doctor)\.?\s+/i;
// Words that belong to the surname after them: "De Guzman", "Dela Cruz", "De Los Santos".
const SURNAME_PARTICLES = new Set([
  'de', 'del', 'dela', 'delos', 'los', 'la', 'las', 'san', 'santa', 'santo', 'sta', 'sto', 'van', 'von', 'da', 'di', 'dos',
]);

const nameWords = (fullName) => String(fullName ?? '').trim().replace(DR_TITLE, '').split(/\s+/).filter(Boolean);

// "Rheywen M. De Guzman" or "Dr. Rheywen M. De Guzman" -> "Dr. Rheywen M. De Guzman"
export const dentistName = (fullName) => {
  const words = nameWords(fullName);
  return words.length ? `Dr. ${words.join(' ')}` : '';
};

// "Dr. Rheywen M. De Guzman" -> "De Guzman" (everything after the middle
// initial; without one, the last word plus any particles before it).
export const dentistSurname = (fullName) => {
  const words = nameWords(fullName);
  if (words.length < 2) return words.join(' ');
  const initial = words.map((w) => /^[a-z]\.$/i.test(w)).lastIndexOf(true);
  if (initial >= 0 && initial < words.length - 1) return words.slice(initial + 1).join(' ');
  let start = words.length - 1;
  while (start > 1 && SURNAME_PARTICLES.has(words[start - 1].toLowerCase().replace(/\.$/, ''))) start -= 1;
  return words.slice(start).join(' ');
};

// "Dr. Rheywen M. De Guzman" -> "Dr. De Guzman"
export const dentistShortName = (fullName) => {
  const surname = dentistSurname(fullName);
  return surname ? `Dr. ${surname}` : '';
};
