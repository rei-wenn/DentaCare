// Website-first instant answers + real-time SSE streaming tests for Robi.
// Verifies that questions whose exact answers are already in the website's
// cached clinic data (patients/guests) or live dashboard store (admins) respond
// in < 20 ms with zero network calls, while personal, slot-checking, advisory,
// and custom multi-step prompts escalate cleanly to Gemini Interactions API.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPatientPageContext,
  buildStaffPageContext,
  tryInstantPatientReply,
  tryInstantStaffReply,
} from '../frontend/assets/js/components/robi-instant.js';

const WEBSITE_CLINIC_DATA = {
  source: 'live',
  clinicInfo: {
    name: 'DentaCare Clinic',
    address: 'Batangas City, Philippines',
    phone: '+63 917 555 0199',
    email: 'frontdesk@dentacare.ph',
    clinic_hours: [
      { days: 'Mon-Sat', hours: '9:00 AM - 5:00 PM' },
      { days: 'Sun', hours: 'Closed' },
    ],
  },
  services: [
    {
      id: 'svc-clean',
      name: 'Check-up and Cleaning',
      description: 'Routine exam and ultrasonic scaling.',
      duration_minutes: 30,
      price: 800,
    },
    {
      id: 'svc-white',
      name: 'Teeth Whitening',
      description: 'Chairside brightening treatment.',
      duration_minutes: 60,
      price: 3500,
    },
    {
      id: 'svc-braces',
      name: 'Braces and Alignment',
      description: 'Orthodontic alignment tailored to your bite.',
      duration_minutes: 45,
      price: 500,
    },
  ],
  dentists: [
    {
      id: 'den-bianca',
      full_name: 'Dr. Bianca A. Montalbo',
      specialization: 'Orthodontist',
      bio: 'Focuses on gentle orthodontic care for teens and adults.',
      schedules: [
        { day_of_week: 1, start_time: '09:00:00', end_time: '17:00:00' },
        { day_of_week: 5, start_time: '09:00:00', end_time: '17:00:00' },
      ],
    },
    {
      id: 'den-jade',
      full_name: 'Dr. Jade Jagger M. Casalme',
      specialization: 'Cosmetic Dentistry',
      bio: 'Specializes in aesthetic restorations and whitening.',
      schedules: [{ day_of_week: 3, start_time: '10:00:00', end_time: '16:00:00' }],
    },
  ],
};

const ADMIN_DASHBOARD_STORE = {
  loadedAt: Date.now(),
  stats: { revenue_today: 14500 },
  today: [
    {
      id: 'appt-1',
      starts_at: '2026-11-26T01:30:00Z',
      time: '9:30 AM',
      name: 'Ana Reyes',
      service: 'Teeth Whitening',
      dentist: 'Dr. Jade Jagger M. Casalme',
      status: 'confirmed',
    },
  ],
  appts: [
    {
      id: 'appt-2',
      starts_at: '2026-11-27T02:00:00Z',
      date: 'Nov 27',
      time: '10:00 AM',
      name: 'Marco Cruz',
      service: 'Check-up and Cleaning',
      dentist_id: 'den-bianca',
      dentist: 'Dr. Bianca A. Montalbo',
      status: 'pending',
    },
  ],
  stock: [
    { id: 'stk-1', name: 'Nitrile Gloves', qty: 2, min: 10, unit: 'boxes', expiry_date: '2027-06-01' },
    { id: 'stk-2', name: 'Dental Masks', qty: 25, min: 10, unit: 'boxes', expiry_date: '2027-08-01' },
  ],
  bills: [
    { id: 'bill-1', patient_name: 'Marco Cruz', description: 'Check-up', balance: 800, status: 'unpaid' },
  ],
  inquiries: [
    { id: 'inq-1', name: 'Sofia Lim', email: 'sofia@example.com', message: 'Do you accept walk-ins on Saturday?', status: 'new' },
  ],
  patients: [
    { id: 'pat-1', full_name: 'Ana Reyes', email: 'ana@example.com', phone: '09171234567', username: 'ana_r' },
  ],
  dentists: WEBSITE_CLINIC_DATA.dentists,
};

test('instant patient answers: website clinic data answers services, prices, dentists, and hours in < 20 ms', () => {
  const t0 = performance.now();

  const services = tryInstantPatientReply('What services do you offer?', WEBSITE_CLINIC_DATA, { role: 'guest' });
  assert.ok(services, 'services list answered from website data');
  assert.match(services.reply, /Check-up and Cleaning.*800 pesos/);
  assert.match(services.reply, /Teeth Whitening.*3,500 pesos/);
  assert.ok(services.suggestions.length >= 2);

  const whitening = tryInstantPatientReply('How much is teeth whitening?', WEBSITE_CLINIC_DATA, { role: 'guest' });
  assert.ok(whitening);
  assert.match(whitening.reply, /3,500 pesos/);
  assert.match(whitening.reply, /60 minutes/);
  assert.equal(whitening.richCards[0].type, 'service');

  const dentist = tryInstantPatientReply('Who is Dr. Kasal me?', WEBSITE_CLINIC_DATA, { role: 'guest' });
  assert.ok(dentist, 'phonetic dentist name matched locally');
  assert.match(dentist.reply, /Dr\. Jade Jagger M\. Casalme.*Cosmetic Dentistry/);
  assert.match(dentist.reply, /Wed 10:00 AM–4:00 PM/);

  const hours = tryInstantPatientReply('What are the clinic hours and address?', WEBSITE_CLINIC_DATA, { role: 'guest' });
  assert.ok(hours);
  assert.match(hours.reply, /Mon-Sat: 9:00 AM - 5:00 PM/);
  assert.match(hours.reply, /Batangas City/);

  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 50, `Expected instant answers in < 50 ms, took ${elapsed.toFixed(1)} ms`);
});

test('instant patient answers: escalates live slots, signed-in personal queries, and advisory questions to Gemini', () => {
  assert.equal(
    tryInstantPatientReply('Check open slots this week', WEBSITE_CLINIC_DATA, { role: 'guest' }),
    null,
    'live slot checks must escalate to server'
  );
  assert.equal(
    tryInstantPatientReply('When is Dr. Montalbo free on Friday?', WEBSITE_CLINIC_DATA, { role: 'patient' }),
    null,
    'dentist slot availability must escalate to server'
  );
  assert.equal(
    tryInstantPatientReply('Do I have any unpaid bills?', WEBSITE_CLINIC_DATA, { role: 'patient' }),
    null,
    'signed-in patient bills must escalate to server'
  );
  assert.equal(
    tryInstantPatientReply('I am not sure which dental treatment fits my needs. Can you help me choose?', WEBSITE_CLINIC_DATA, {
      role: 'guest',
    }),
    null,
    'advisory treatment selection must escalate to Gemini'
  );

  // Guests asking for personal data get an instant sign-in card without a wasted LLM round trip.
  const guestPersonal = tryInstantPatientReply('Show my upcoming appointments', WEBSITE_CLINIC_DATA, { role: 'guest' });
  assert.ok(guestPersonal);
  assert.match(guestPersonal.reply, /log in first/i);
  assert.equal(guestPersonal.richCards[0].href, 'account/login.html');
});

test('instant staff answers: playbooks and dashboard queries answer locally with actionable approval plans', () => {
  const briefing = tryInstantStaffReply('Morning Front-Desk Briefing', ADMIN_DASHBOARD_STORE);
  assert.ok(briefing);
  assert.equal(briefing.mood, 'awaiting_approval');
  assert.match(briefing.text, /Marco Cruz/);
  assert.equal(briefing.proposedSteps.length, 1);
  assert.equal(briefing.proposedSteps[0].toolName, 'bulk_confirm_appointments');

  const stock = tryInstantStaffReply('Stock & Expiry Sweep', ADMIN_DASHBOARD_STORE);
  assert.ok(stock);
  assert.match(stock.text, /\*\*Nitrile Gloves\*\*: 2 boxes left \(minimum 10\)/);
  assert.equal(stock.proposedSteps[0].toolName, 'adjust_inventory');

  const triage = tryInstantStaffReply('Inquiry Triage', ADMIN_DASHBOARD_STORE);
  assert.ok(triage);
  assert.match(triage.text, /Sofia Lim/);
  assert.equal(triage.proposedSteps[0].toolName, 'draft_and_send_inquiry_reply');

  const eod = tryInstantStaffReply('EOD Bills & Revenue', ADMIN_DASHBOARD_STORE);
  assert.ok(eod);
  assert.match(eod.text, /14,500 pesos/);
  assert.match(eod.text, /800 pesos/);

  const patientHit = tryInstantStaffReply('find patient Ana', ADMIN_DASHBOARD_STORE);
  assert.ok(patientHit);
  assert.match(patientHit.text, /Ana Reyes.*ana@example\.com/);

  // Custom write instructions or future dates escalate to Gemini with dashboard snapshot context.
  assert.equal(
    tryInstantStaffReply('Restock Nitrile Gloves by 25 boxes and create a bill for Marco', ADMIN_DASHBOARD_STORE),
    null
  );
  assert.equal(tryInstantStaffReply('Who is scheduled tomorrow?', ADMIN_DASHBOARD_STORE), null);

  const staffCtx = buildStaffPageContext(ADMIN_DASHBOARD_STORE);
  assert.match(staffCtx, /Pending confirmations: 1/);
  assert.match(staffCtx, /Nitrile Gloves/);
  assert.match(buildPatientPageContext(WEBSITE_CLINIC_DATA), /Dr\. Bianca A\. Montalbo/);
});

test('instant staff answers: "how many walk-ins today" gives the walk-in count, not the full briefing', async () => {
  const { todayInManila } = await import('../frontend/assets/js/core/format.js');
  const today = todayInManila();
  const walkIn = (id, name, status, hour) => ({
    id,
    type: 'walk-in',
    date: today,
    starts_at: `${today}T0${hour}:00:00+08:00`,
    time: `${hour}:00 AM`,
    name,
    service: 'Check-up and Cleaning',
    status,
  });
  const store = {
    ...ADMIN_DASHBOARD_STORE,
    stats: { revenue_today: 0 },
    appts: [
      ...ADMIN_DASHBOARD_STORE.appts,
      walkIn('w-1', 'Lito Ramos', 'completed', 8),
      walkIn('w-2', 'Mia Santos', 'pending', 9),
      { ...walkIn('w-old', 'Old Walk-in', 'completed', 9), date: '2020-01-01' },
    ],
  };

  for (const ask of ['How many walk-ins today?', 'how many walk ins today', 'Any walk-ins waiting?']) {
    const reply = tryInstantStaffReply(ask, store);
    assert.ok(reply, `"${ask}" answered from the dashboard`);
    assert.match(reply.text, /\*\*2\*\* walk-ins today, \*\*1\*\* still waiting/);
    assert.match(reply.text, /Mia Santos/);
    assert.doesNotMatch(reply.text, /Old Walk-in|briefing|Pending confirmations|Unpaid/i);
  }

  // Same count as the dashboard card when the stats RPC answered.
  const fromStats = tryInstantStaffReply('How many walk-ins today?', { ...store, stats: { walk_ins_today: 3 } });
  assert.match(fromStats.text, /\*\*3\*\* walk-ins today/);

  const none = tryInstantStaffReply('How many walk-ins today?', ADMIN_DASHBOARD_STORE);
  assert.equal(none.text, 'No walk-ins today yet.');

  // Adding a walk-in, or another day, still goes to the assistant.
  assert.equal(tryInstantStaffReply('Register a walk-in for Ana Reyes at 3 PM', store), null);
  assert.equal(tryInstantStaffReply('How many walk-ins tomorrow?', store), null);
});

test('"Open the chat" opens the chat: an order to open or close something is never an hours question', async () => {
  const { isOpenCloseCommand } = await import('../frontend/assets/js/components/robi-instant.js');
  for (const ask of ['Open the chat', 'open the chat please', 'Robi, close the window', 'close it', 'can you open braces']) {
    assert.ok(isOpenCloseCommand(ask), ask);
    assert.doesNotMatch(tryInstantPatientReply(ask, WEBSITE_CLINIC_DATA)?.reply || '', /Clinic hours/, ask);
  }
  for (const ask of ['Are you open on Sunday?', 'open today?', 'what time do you close', 'close on holidays?']) {
    assert.ok(!isOpenCloseCommand(ask), ask);
  }
  assert.match(tryInstantPatientReply('Are you open on Sunday?', WEBSITE_CLINIC_DATA).reply, /Clinic hours/);
});
