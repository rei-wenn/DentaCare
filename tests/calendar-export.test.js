import test from 'node:test';
import assert from 'node:assert/strict';
import { formatIcsDateUtc, buildIcsContent, buildGoogleCalendarUrl } from '../frontend/assets/js/components/calendar-export.js';

test('formatIcsDateUtc converts Manila +08:00 timestamp to UTC basic format', () => {
  assert.equal(formatIcsDateUtc('2026-11-25T09:00:00+08:00'), '20261125T010000Z');
});

test('buildIcsContent produces RFC-5545 VCALENDAR with escaped text and computed DTEND', () => {
  const ics = buildIcsContent({
    uid: 'appt-123@dentacare',
    title: 'Check-up, Cleaning; Dr. De Guzman',
    description: 'Arrive 10 mins early\nBring previous X-ray',
    location: 'DentaCare Clinic, Alangilan, Batangas',
    startsAt: '2026-11-25T09:00:00+08:00',
    durationMinutes: 45,
    now: new Date('2026-11-22T00:00:00Z'),
  });

  assert.ok(ics.includes('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.includes('DTSTART:20261125T010000Z\r\n'));
  assert.ok(ics.includes('DTEND:20261125T014500Z\r\n'));
  assert.ok(ics.includes('SUMMARY:Check-up\\, Cleaning\\; Dr. De Guzman\r\n'));
  assert.ok(ics.includes('DESCRIPTION:Arrive 10 mins early\\nBring previous X-ray\r\n'));
  assert.ok(ics.includes('END:VCALENDAR\r\n'));
});

test('buildGoogleCalendarUrl encodes template parameters cleanly', () => {
  const url = new URL(
    buildGoogleCalendarUrl({
      title: 'DentaCare: Teeth Whitening',
      description: 'With Dr. Casalme',
      startsAt: '2026-11-26T14:00:00+08:00',
      durationMinutes: 60,
    })
  );
  assert.equal(url.origin, 'https://calendar.google.com');
  assert.equal(url.searchParams.get('action'), 'TEMPLATE');
  assert.equal(url.searchParams.get('text'), 'DentaCare: Teeth Whitening');
  assert.equal(url.searchParams.get('dates'), '20261126T060000Z/20261126T070000Z');
});
