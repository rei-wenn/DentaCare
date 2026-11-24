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

test('offline fallback: misheard dentist names are found, unknown ones get the team list', async () => {
  const { dentistNameInQuestion, findDentistsByName, unknownDentistReply } = await import(
    '../frontend/assets/js/components/dr-quack-names.js'
  );
  const team = [
    { id: 'b', full_name: 'Dr. Bianca A. Montalbo' },
    { id: 'j', full_name: 'Dr. Jade Jagger Casalme' },
    { id: 'r', full_name: 'Dr. Rheywen M. De Guzman' },
  ];
  const asked = dentistNameInQuestion('do you know who dr kasal me');
  assert.equal(asked, 'kasal me');
  assert.deepEqual(findDentistsByName(team, asked).map((d) => d.id), ['j']);
  assert.deepEqual(findDentistsByName(team, 'strange'), []);
  assert.equal(dentistNameInQuestion('can dr quack help me?'), null);
  assert.match(unknownDentistReply(team.map((d) => d.full_name)), /^I couldn't find a dentist by that name\. Our current dentists are Dr\. Bianca A\. Montalbo, Dr\. Jade Jagger Casalme and Dr\. Rheywen M\. De Guzman\.$/);
});

test('mic: misheard dentist names get their real spelling, everything else is left as said', async () => {
  const { correctDentistNames } = await import('../frontend/assets/js/components/dr-quack-names.js');
  const team = [
    { full_name: 'Dr. Bianca A. Montalbo' },
    { full_name: 'Dr. Jade Jagger M. Casalme' },
    { full_name: 'Dr. Rheywen M. De Guzman' },
  ];
  const fix = (t) => correctDentistNames(t, team);
  assert.equal(fix('do you know who dr kasal me'), 'do you know who Dr. Casalme');
  assert.equal(fix('who is dr cassandra'), 'who is Dr. Casalme', 'heard in Edge for "who is dr casalme"');
  assert.equal(fix('is dr montana free tomorrow'), 'is Dr. Montalbo free tomorrow');
  assert.equal(fix('book with doctor montalvo tomorrow please'), 'book with Dr. Montalbo tomorrow please');
  assert.equal(fix('is dr de guzman free on friday'), 'is dr de guzman free on friday');
  assert.equal(fix('dr bianca'), 'dr bianca');
  assert.equal(fix('can dr quack help'), 'can dr quack help');
  assert.equal(fix('who is dr strange'), 'who is dr strange');
  assert.equal(correctDentistNames('dr kasal me', []), 'dr kasal me');
});
