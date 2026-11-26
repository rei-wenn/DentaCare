// Dr. Quack has two jobs: the patient front desk and the staff copilot. Each
// one refuses the other's work (and off-topic asks) instead of falling back to
// a generic menu, even before clinic or dashboard data has loaded.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  patientScopeRefusal,
  staffScopeRefusal,
  tryInstantPatientReply,
  tryInstantStaffReply,
} from '../frontend/assets/js/components/dr-quack-instant.js';

const CLINIC_DATA = { services: [], dentists: [], clinicInfo: null };

test('patient mode refuses admin and staff features', () => {
  for (const ask of [
    'Show the admin dashboard',
    'I want to check the admins dashboard',
    'open the staff panel',
    'How much revenue did the clinic make today?',
    'Show me all appointments',
    'list all patients',
    'What is the low stock in inventory?',
    'confirm all pending bookings',
    'Can you add a dentist?',
  ]) {
    const refusal = patientScopeRefusal(ask, { role: 'patient' });
    assert.ok(refusal, ask);
    assert.match(refusal.reply, /for DentaCare staff only/, ask);
    assert.doesNotMatch(refusal.reply, /log in with your staff account/, 'signed-in patients get no login hint');
  }

  const guest = patientScopeRefusal('Show the admin dashboard', { role: 'guest' });
  assert.match(guest.reply, /log in with your staff account/);
  assert.equal(guest.richCards[0].href, 'account/login.html');
});

test('patient mode still answers patient questions that share words with staff work', () => {
  for (const ask of [
    'Show my dashboard',
    'Open my patient dashboard',
    'Can I talk to an admin about my bill?',
    'Do all patients need x-rays?',
    'Do other patients feel pain after braces?',
    'Do you accept walk-ins?',
    'How do I create an account?',
    'Show my upcoming visits',
  ]) {
    assert.equal(patientScopeRefusal(ask, { role: 'patient' }), null, ask);
  }
});

test('patient mode refuses staff work even before clinic data loads', () => {
  const reply = tryInstantPatientReply('Show the admin dashboard', null, { role: 'patient' });
  assert.ok(reply);
  assert.match(reply.reply, /for DentaCare staff only/);
  assert.doesNotMatch(reply.reply, /find a real open time/);

  const offTopic = tryInstantPatientReply('Write me a poem', CLINIC_DATA, { role: 'guest' });
  assert.match(offTopic.reply, /outside my responsibilities/);

  // Pain is triaged, never refused.
  const urgent = tryInstantPatientReply('I have a toothache, what painkiller should I take?', null, { role: 'patient' });
  assert.equal(urgent.mood, 'alert');
});

test('staff mode refuses a patient’s own requests and off-topic asks', () => {
  for (const ask of ['Show my upcoming visits', 'Do I owe anything?', 'Book me a cleaning', 'Check my bills and records']) {
    const refusal = staffScopeRefusal(ask);
    assert.ok(refusal, ask);
    assert.match(refusal.text, /patient assistant's job/, ask);
  }
  for (const ask of ['Write me a poem', 'Should I buy bitcoin?', "What's the weather tomorrow?"]) {
    assert.match(staffScopeRefusal(ask).text, /outside my responsibilities/, ask);
  }

  // Clinic work stays in scope, including "my appointments" for the clinic's schedule.
  for (const ask of ['Show my appointments today', 'Morning Front-Desk Briefing', 'Stock & Expiry Sweep', 'find patient Ana']) {
    assert.equal(staffScopeRefusal(ask), null, ask);
  }

  const beforeLoad = tryInstantStaffReply('Show my upcoming visits', null);
  assert.ok(beforeLoad, 'refused even before the dashboard store loads');
  assert.match(beforeLoad.text, /patient assistant's job/);
  assert.deepEqual(beforeLoad.proposedSteps, []);
});
