// Client-side Calendar Export helpers (.ics download + Google Calendar link).
// Pure ESM with zero external dependencies.

function pad(n) {
  return String(n).padStart(2, '0');
}

export function formatIcsDateUtc(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new Error('Invalid date provided to calendar export');
  }
  return (
    d.getUTCFullYear() +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    'T' +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    'Z'
  );
}

function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function buildIcsContent({
  uid,
  title = 'DentaCare Clinic Appointment',
  description = '',
  location = 'DentaCare Clinic, Alangilan, Batangas, Philippines',
  startsAt,
  durationMinutes = 30,
  now = new Date(),
} = {}) {
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime())) {
    throw new Error('Invalid startsAt timestamp');
  }
  const end = new Date(start.getTime() + Math.max(15, Number(durationMinutes) || 30) * 60 * 1000);
  const eventUid = uid || `dentacare-${start.getTime()}@dentacare.clinic`;

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DentaCare Clinic//Appointment//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${escapeIcsText(eventUid)}`,
    `DTSTAMP:${formatIcsDateUtc(now)}`,
    `DTSTART:${formatIcsDateUtc(start)}`,
    `DTEND:${formatIcsDateUtc(end)}`,
    `SUMMARY:${escapeIcsText(title)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `LOCATION:${escapeIcsText(location)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

export function buildGoogleCalendarUrl({
  title = 'DentaCare Clinic Appointment',
  description = '',
  location = 'DentaCare Clinic, Alangilan, Batangas, Philippines',
  startsAt,
  durationMinutes = 30,
} = {}) {
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime())) {
    throw new Error('Invalid startsAt timestamp');
  }
  const end = new Date(start.getTime() + Math.max(15, Number(durationMinutes) || 30) * 60 * 1000);
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${formatIcsDateUtc(start)}/${formatIcsDateUtc(end)}`,
    details: description,
    location,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function downloadIcsFile(options, filename = 'dentacare-appointment.ics') {
  const ics = buildIcsContent(options);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
