// Clinic details: Dr. Quack answers only the detail asked for. "What is the
// contact?" gets the phone and email, not the address and opening hours.
import test from 'node:test';
import assert from 'node:assert/strict';

import { askedClinicFields } from '../frontend/assets/js/components/dr-quack-instant.js';
import {
  askedClinicFields as serverAskedClinicFields,
  formatToolSummary,
} from '../supabase/functions/dr-quack/patient/handler.ts';

const only = (...keys) => ({
  hours: keys.includes('hours'),
  address: keys.includes('address'),
  phone: keys.includes('phone'),
  email: keys.includes('email'),
});

const CASES = [
  ['What is the contact', only('phone', 'email')],
  ['How can I reach you?', only('phone', 'email')],
  ["What's your phone number?", only('phone')],
  ['What is your email?', only('email')],
  ['Where are you located?', only('address')],
  ['What are the clinic hours?', only('hours')],
  ['Are you open on Sunday?', only('hours')],
  ['Clinic info please', only('hours', 'address', 'phone', 'email')],
];

test('contact: each question asks for only its own clinic details', () => {
  for (const [question, expected] of CASES) {
    assert.deepEqual(askedClinicFields(question), expected, question);
    assert.deepEqual(serverAskedClinicFields(question), expected, `server: ${question}`);
  }
});

test('contact: the server fallback reply leaves out details nobody asked for', () => {
  const result = {
    clinicInfo: {
      clinic_hours: [{ days: 'Mon-Sat', hours: '9:00 AM - 5:00 PM' }],
      address: 'Alangilan, Batangas, Philippines',
      phone: '+63 900 000 0000',
      email: 'dentacare.clinic01@gmail.com',
    },
  };
  const { reply } = formatToolSummary('get_clinic_info', result, 'What is the contact');
  assert.equal(reply, 'Phone: +63 900 000 0000. Email: dentacare.clinic01@gmail.com.');
  assert.match(formatToolSummary('get_clinic_info', result, 'Where are you?').reply, /^You'll find us at Alangilan/);
});
