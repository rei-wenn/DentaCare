// RFC 5545 .ics calendar invitation generator (UTC timestamps derived from Asia/Manila times).

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatIcsDateUtc(value: string | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new Error('Invalid date provided to ICS generator.');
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

export function escapeIcsText(value: unknown): string {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export type GenerateIcsInput = {
  uid?: string;
  appointmentId?: string;
  summary?: string;
  description?: string;
  location?: string;
  startsAt: string | Date;
  endsAt?: string | Date | null;
  durationMinutes?: number;
  method?: 'REQUEST' | 'PUBLISH' | 'CANCEL';
  status?: 'CONFIRMED' | 'CANCELLED' | 'TENTATIVE';
  sequence?: number;
  now?: Date;
};

export function generateAppointmentIcs({
  uid,
  appointmentId,
  summary = 'DentaCare Clinic Appointment',
  description = '',
  location = 'DentaCare Clinic, Alangilan, Batangas, Philippines',
  startsAt,
  endsAt,
  durationMinutes = 30,
  method = 'PUBLISH',
  status = 'CONFIRMED',
  sequence = 0,
  now = new Date(),
}: GenerateIcsInput): string {
  const start = startsAt instanceof Date ? startsAt : new Date(startsAt);
  if (Number.isNaN(start.getTime())) {
    throw new Error('Invalid startsAt timestamp for ICS generation.');
  }

  let end: Date;
  if (endsAt) {
    const parsedEnd = endsAt instanceof Date ? endsAt : new Date(endsAt);
    end = Number.isNaN(parsedEnd.getTime())
      ? new Date(start.getTime() + Math.max(15, Number(durationMinutes) || 30) * 60_000)
      : parsedEnd;
  } else {
    end = new Date(start.getTime() + Math.max(15, Number(durationMinutes) || 30) * 60_000);
  }

  const eventUid =
    uid ||
    (appointmentId
      ? `appt-${appointmentId}@dentacareclinic.ph`
      : `dentacare-${start.getTime()}@dentacareclinic.ph`);

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DentaCare Clinic//Appointment Notifications//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    'X-WR-TIMEZONE:Asia/Manila',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Manila',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0800',
    'TZOFFSETTO:+0800',
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:${escapeIcsText(eventUid)}`,
    `DTSTAMP:${formatIcsDateUtc(now)}`,
    `DTSTART:${formatIcsDateUtc(start)}`,
    `DTEND:${formatIcsDateUtc(end)}`,
    `SEQUENCE:${Number.isInteger(sequence) && sequence >= 0 ? sequence : 0}`,
    `STATUS:${status}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `LOCATION:${escapeIcsText(location)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}
