// The widget's offline answers (used when the Dr. Quack function can't be
// reached) must follow the question: a named dentist or treatment is found
// from the text, and generic words don't pick a treatment.
import test from 'node:test';
import assert from 'node:assert/strict';

import { findDentistInText, findServiceInText } from '../frontend/assets/js/components/dr-quack-patient.js';

const SERVICES = [
  { id: 's1', name: 'Check-up and Cleaning' },
  { id: 's2', name: 'Fillings and Restoration' },
  { id: 's3', name: 'Braces and Alignment' },
  { id: 's4', name: 'Teeth Whitening' },
  { id: 's5', name: 'Tooth Extraction' },
  { id: 's6', name: 'Dental X-ray' },
  { id: 's7', name: 'Root Canal Treatment' },
  { id: 's8', name: 'Dentures and Crowns' },
];
const DENTISTS = [
  { id: 'd1', full_name: 'Dr. Rheywen M. De Guzman' },
  { id: 'd2', full_name: 'Dr. Bianca A. Montalbo' },
  { id: 'd3', full_name: 'Dr. Jade Jagger M. Casalme' },
];

test('offline fallback: dentists are found by surname or first name', () => {
  assert.equal(findDentistInText('i want to book an appointment with dr de guzman', DENTISTS)?.id, 'd1');
  assert.equal(findDentistInText('is montalbo free on friday?', DENTISTS)?.id, 'd2');
  assert.equal(findDentistInText('book with dr casalme', DENTISTS)?.id, 'd3');
  assert.equal(findDentistInText('can bianca see me', DENTISTS)?.id, 'd2');
  assert.equal(findDentistInText('what are the available services', DENTISTS), null);
});

test('offline fallback: treatments are found by a distinctive word, not "dental" or "available"', () => {
  assert.equal(findServiceInText('what are the available services', SERVICES), null);
  assert.equal(findServiceInText('i need dental work', SERVICES), null, '"dental" alone must not pick Dental X-ray');
  assert.equal(findServiceInText('how much are braces', SERVICES)?.id, 's3');
  assert.equal(findServiceInText('i need a filling', SERVICES)?.id, 's2');
  assert.equal(findServiceInText('book a cleaning with de guzman', SERVICES)?.id, 's1');
  assert.equal(findServiceInText('do you do x-ray', SERVICES)?.id, 's6');
  assert.equal(findServiceInText('teeth whitening price', SERVICES)?.id, 's4');
});
