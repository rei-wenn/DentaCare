// Date / time / money formatting (Philippine English).

// "2026-10-20" -> "Tuesday, October 20, 2026"
export const fmtDate = (yyyyMmDd, style = 'long') =>
  new Date(yyyyMmDd + 'T00:00').toLocaleDateString(
    'en-PH',
    style === 'short'
      ? { weekday: 'short', month: 'short', day: 'numeric' }
      : { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }
  );

// ISO timestamp -> "9:00 AM"
export const fmtTime = (iso) =>
  new Date(iso).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });

// 1500 -> "₱1,500"
export const peso = (n) => (n == null ? '—' : '₱' + Number(n).toLocaleString('en-PH'));
