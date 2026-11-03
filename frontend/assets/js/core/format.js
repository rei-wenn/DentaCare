// Date / time / money formatting (Philippine English).
// All dates and times are shown in Asia/Manila time, regardless of the
// browser's own time zone, so the clinic schedule never shifts for staff or
// patients travelling or using a device set to another region.

const TZ = 'Asia/Manila';
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// "2026-10-20" -> "Tuesday, October 20, 2026"
// An ISO timestamp -> the Manila calendar date of that instant.
export const fmtDate = (value, style = 'long') => {
  if (!value) return '';
  const d = DATE_ONLY.test(value)
    ? new Date(`${value}T00:00:00+08:00`)
    : new Date(value);
  return d.toLocaleDateString(
    'en-PH',
    style === 'short'
      ? { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' }
      : { timeZone: TZ, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }
  );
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
