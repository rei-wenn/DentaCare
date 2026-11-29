// Robi's hands on the page and his own controls: "show me the dentists",
// "open the braces details", "close it", "stop", "say that again". Requests
// to do something on the site become exact actions; questions stay questions;
// "stop" over his own voice cuts in, and his voice coming back never does.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RISKY_LABEL_RE,
  STAFF_RISKY_LABEL_RE,
  actionFromServer,
  clickRefusal,
  findTreatment,
  isStaffPage,
  parseSiteAction,
  sortOrder,
} from '../frontend/assets/js/components/robi-actions.js';
import {
  isEcho,
  matchInterrupt,
  parseControlCommand,
  speechAround,
} from '../frontend/assets/js/components/robi-interrupt.js';
import { parseNavigationCommand } from '../frontend/assets/js/components/robi-navigator.js';

const act = (message, opts = {}) => parseSiteAction(message, { role: 'guest', pageKey: 'home', ...opts });
const action = (name, target) => ({ kind: 'action', action: name, ...(target ? { target } : {}) });

test('"show me the dentists" and its everyday variants bring the dentists into view', () => {
  for (const ask of ['show me the dentists', 'Show the dentists', 'can I see your doctors?', 'meet the team', 'Robi, show me all the dentists please', 'let me see the team']) {
    assert.deepEqual(act(ask), action('show_dentists'), ask);
  }
  assert.deepEqual(act('show me Dr. Casalme'), action('show_dentist', 'dr casalme'));
  assert.deepEqual(act("open Dr. Montalbo's profile"), action('show_dentist', 'dr montalbos'));
});

test('a treatment by name opens its details', () => {
  assert.deepEqual(act('open the braces details'), action('open_service', 'Braces and Alignment'));
  assert.deepEqual(act('Open braces'), action('open_service', 'Braces and Alignment'));
  assert.deepEqual(act('show me the root canal details'), action('open_service', 'Root Canal Treatment'));
  assert.deepEqual(act('view details of whitening'), action('open_service', 'Teeth Whitening'));
  assert.deepEqual(act('Robi, please open the details of teeth whitening for me'), action('open_service', 'Teeth Whitening'));
  assert.deepEqual(act('details for the x-ray'), action('open_service', 'Dental X-ray'));
});

test('the treatment list can be shown, searched, cleared and sorted', () => {
  assert.deepEqual(act('show me the treatments'), action('show_services'));
  assert.deepEqual(act('search for whitening'), action('search_services', 'whitening'));
  assert.deepEqual(act('show only braces'), action('search_services', 'braces'));
  assert.deepEqual(act('clear the search'), action('clear_search'));
  assert.deepEqual(act('sort by duration'), action('sort_services', 'duration'));
  assert.deepEqual(act('show the shortest first'), action('sort_services', 'duration'));
  assert.deepEqual(act('sort by popularity'), action('sort_services', 'popular'));
});

test('photos, FAQ questions, buttons and windows', () => {
  assert.deepEqual(act('show me the clinic photos'), action('open_photo'));
  assert.deepEqual(act('show me the treatment room'), action('open_photo', 'treatment room'));
  assert.deepEqual(act('open the question about payments'), action('open_faq', 'payments'));
  assert.deepEqual(act('click view details'), action('click', 'view details'));
  assert.deepEqual(act('press the book button'), action('click', 'book'));
  assert.deepEqual(act('close it'), action('close'));
  assert.deepEqual(act('close the details'), action('close'));
  // With a window open, "go back" closes it; the photo viewer takes "next" and "previous".
  assert.deepEqual(act('go back', { openDialog: 'serviceModal' }), action('close'));
  assert.deepEqual(act('next', { openDialog: 'galleryLightbox' }), action('next_photo'));
  assert.deepEqual(act('previous photo', { openDialog: 'galleryLightbox' }), action('previous_photo'));
  assert.equal(act('go back'), null, 'with no window open, "go back" is a move');
  assert.equal(act('next'), null);
});

test('moves, questions and data requests are not page actions', () => {
  for (const ask of [
    'open the services page',
    'show me the services page',
    'go to braces',
    'scroll to braces',
    'open the FAQ',
    'what are your hours',
    'who are the dentists',
    'show me my bills',
    'open youtube',
    'How much is braces?',
  ]) {
    assert.equal(act(ask), null, ask);
  }
  // …and the moves still move.
  assert.deepEqual(parseNavigationCommand('open the services page', { role: 'guest', pageKey: 'home' }), { kind: 'page', page: 'services' });
});

test('nobody but a signed-in admin gets actions on the staff pages', () => {
  assert.equal(act('click approve', { pageKey: 'admin' }), null, 'a guest on the dashboard address');
  assert.equal(act('show low stock', { role: 'patient', pageKey: 'admin', staffPage: true }), null);
  assert.ok(isStaffPage('admin', '/admin/index.html'));
  assert.ok(isStaffPage(null, '/admin/patient.html'), 'a patient’s profile is a staff page too');
  assert.ok(!isStaffPage('services', '/pages/services.html'));
});

const staff = (message, opts = {}) => parseSiteAction(message, { role: 'admin', pageKey: 'admin', staffPage: true, ...opts });

test('staff: “click …” presses what the screen shows, by its label and its row', () => {
  assert.deepEqual(staff('click Add stock item'), action('click', 'add stock item'));
  assert.deepEqual(staff('press the adjust button for lidocaine'), action('click', 'adjust button for lidocaine'));
  assert.deepEqual(staff('tap on view profile of Maria Santos'), action('click', 'view profile of maria santos'));
  // Refused when run (it changes records), but understood as a press.
  assert.deepEqual(staff('click approve'), action('click', 'approve'));
});

test('staff: search, filter menus, sorting and clearing', () => {
  assert.deepEqual(staff('search patients for Maria'), { ...action('search', 'maria'), within: 'patients' });
  assert.deepEqual(staff('search for gloves'), action('search', 'gloves'));
  assert.deepEqual(staff('search lidocaine'), action('search', 'lidocaine'));
  assert.deepEqual(staff('set the status to pending'), { ...action('choose', 'pending'), loose: true, within: 'status' });
  assert.deepEqual(staff('filter by unpaid'), { ...action('choose', 'unpaid'), loose: true });
  assert.deepEqual(staff('select low stock from the show menu'), { ...action('choose', 'low stock'), within: 'show' });
  assert.deepEqual(staff('sort by patient'), { ...action('sort_by', 'patient'), loose: true });
  assert.deepEqual(staff('clear the search'), action('clear_search'));
  assert.deepEqual(staff('reset the filters'), action('clear_search', 'filters'));
  assert.deepEqual(staff('clear everything'), action('clear_search', 'all'));
});

test('staff: other commands are guesses, done only when the screen bears them out', () => {
  // "adjust lidocaine", "show low stock": tried against the screen, else on to the assistant.
  assert.deepEqual(staff('adjust lidocaine'), { ...action('screen', 'adjust lidocaine'), loose: true });
  assert.deepEqual(staff('Show me the low stock items, please'), { ...action('screen', 'show me the low stock items'), loose: true });
  // Questions stay questions, and windows still close.
  assert.equal(staff('which items are low on stock?'), null);
  assert.equal(staff('how much did we collect this week'), null);
  assert.deepEqual(staff('close it'), action('close'));
});

test('staff: the assistant’s screen actions are checked too', () => {
  assert.deepEqual(actionFromServer({ action: 'click', target: 'Adjust', within: 'Lidocaine <x>' }, 'admin'), {
    ...action('click', 'Adjust'),
    within: 'Lidocaine x',
  });
  assert.deepEqual(actionFromServer({ action: 'choose', target: 'Low stock' }, 'admin'), action('choose', 'Low stock'));
  assert.deepEqual(actionFromServer({ action: 'open_service', target: 'braces' }, 'admin'), action('open_service', 'braces'));
  assert.equal(actionFromServer({ action: 'search' }, 'admin'), null, 'missing target');
  // Screen actions are staff's only; a patient's "within" is dropped.
  assert.equal(actionFromServer({ action: 'choose', target: 'Low stock' }, 'patient'), null);
  assert.deepEqual(actionFromServer({ action: 'click', target: 'View details', within: 'x' }, 'patient'), action('click', 'View details'));
});

test('treatments are found by the names people use', () => {
  assert.equal(findTreatment('root canals')?.name, 'Root Canal Treatment');
  assert.equal(findTreatment('a check-up')?.name, 'Check-up and Cleaning');
  assert.equal(findTreatment('false teeth')?.name, 'Dentures and Crowns');
  assert.equal(findTreatment('pasta')?.name, 'Fillings and Restoration');
  assert.equal(findTreatment('the moon'), null);
  assert.equal(sortOrder('how long it takes'), 'duration');
  assert.equal(sortOrder('price'), null);
});

test('actions from the assistant are checked before anything happens', () => {
  assert.deepEqual(actionFromServer({ action: 'open_service', target: 'braces' }), action('open_service', 'braces'));
  assert.deepEqual(actionFromServer({ action: 'sort_services', target: 'shortest' }), action('sort_services', 'duration'));
  assert.equal(actionFromServer({ action: 'open_service' }), null, 'missing target');
  assert.equal(actionFromServer({ action: 'delete_everything', target: 'x' }), null);
  assert.deepEqual(actionFromServer({ action: 'close' }), action('close'));
});

test('Robi never presses a button that books, confirms, sends, pays, cancels or signs out', () => {
  for (const label of ['confirm appointment', 'send message', 'cancel visit', 'log out', 'sign out', 'pay now', 'save changes', 'reschedule', 'book now']) {
    assert.ok(RISKY_LABEL_RE.test(label), label);
  }
  for (const label of ['view details', 'book', 'book with dr de guzman', 'next', 'sign up', 'my appointments']) {
    assert.ok(!RISKY_LABEL_RE.test(label), label);
  }
  const el = ({ tag = 'BUTTON', label = '', type = null, inForm = false, href = '', target = '' }) => ({
    tagName: tag,
    href,
    target,
    innerText: label,
    getAttribute: (name) => (name === 'type' ? type : name === 'href' ? href : null),
    matches: (sel) => (type === 'submit' && /type="submit"/.test(sel)),
    closest: (sel) => (sel === 'form' && inForm ? {} : null),
  });
  const origin = 'https://dentacare.example';
  assert.equal(clickRefusal(el({ label: 'View details' }), { origin }), '');
  assert.match(clickRefusal(el({ label: 'Send', type: 'submit' }), { origin }), /own tap/);
  assert.match(clickRefusal(el({ label: 'Next', inForm: true }), { origin }), /own tap/, 'a form button with no type submits');
  assert.equal(clickRefusal(el({ tag: 'A', label: 'Sign up', href: `${origin}/account/signup.html` }), { origin }), '');
  assert.match(clickRefusal(el({ tag: 'A', label: 'Get directions', href: 'https://www.google.com/maps' }), { origin }), /leaves the DentaCare website/);
  assert.match(clickRefusal(el({ tag: 'A', label: 'Call us', href: 'tel:09108791234' }), { origin }), /leaves the DentaCare website/);
});

test('on the staff pages Robi presses what changes the clinic’s records, or a form’s buttons, only on a yes', () => {
  for (const label of ['complete', 'mark as replied', 'mark all as seen', 'failed retry', 'apply movement', 'undo', 'add to walk-in queue', 'record payment', 'print receipt', 'mark no-show']) {
    assert.ok(STAFF_RISKY_LABEL_RE.test(label) || RISKY_LABEL_RE.test(label), label);
  }
  for (const label of ['adjust', 'edit', 'log', 'view profile', 'add stock item', 'register walk-in', 'create bill', 'export csv', 'load more', 'more actions for maria', 'sales report', 'weeks']) {
    assert.ok(!STAFF_RISKY_LABEL_RE.test(label) && !RISKY_LABEL_RE.test(label), label);
  }
  const origin = 'https://dentacare.example';
  const button = (label, inWindow = false) => ({
    tagName: 'BUTTON',
    innerText: label,
    getAttribute: (name) => (name === 'type' ? 'button' : null),
    matches: () => false,
    closest: (sel) => (sel === 'dialog' && inWindow ? {} : null),
  });
  assert.equal(clickRefusal(button('Adjust'), { origin, staff: true }), '');
  assert.match(clickRefusal(button('Complete'), { origin, staff: true }), /changes the clinic’s records/);
  assert.match(clickRefusal(button('Remove'), { origin, staff: true }), /without your go-ahead/);
  assert.match(clickRefusal(button('Create bill', true), { origin, staff: true }), /inside this window/);
  // With the admin's yes, only a link off the website is still refused.
  assert.equal(clickRefusal(button('Complete'), { origin, staff: true, consented: true }), '');
  assert.equal(clickRefusal(button('Create bill', true), { origin, staff: true, consented: true }), '');
  // The same words on a public page are only the public rules.
  assert.equal(clickRefusal(button('Complete'), { origin }), '');
});

test('Robi’s own controls: stop, wait, mute, repeat, end, new chat', () => {
  const kind = (text) => parseControlCommand(text)?.kind ?? null;
  for (const t of ['Stop', 'stop it please', 'Robi, stop', 'be quiet', 'okay that’s enough', 'shut up']) assert.equal(kind(t), 'stop', t);
  for (const t of ['cancel', 'never mind', 'forget it']) assert.equal(kind(t), 'cancel', t);
  for (const t of ['wait', 'hold on', 'wait a second', 'give me a moment']) assert.equal(kind(t), 'wait', t);
  for (const t of ['stop listening', 'end the voice chat', 'turn off the mic']) assert.equal(kind(t), 'end', t);
  for (const t of ['goodbye Robi', 'bye', 'that’s all for now']) assert.equal(kind(t), 'bye', t);
  assert.equal(kind('say that again'), 'repeat');
  assert.equal(kind('what did you say?'), 'repeat');
  assert.equal(kind('mute'), 'mute');
  assert.equal(kind('unmute yourself'), 'unmute');
  assert.equal(kind('switch to text'), 'text');
  assert.equal(kind('switch to voice'), 'voice');
  assert.equal(kind('start a new chat'), 'new_chat');
  assert.equal(kind('close the chat'), 'minimize');
  for (const t of ['Open the chat', 'open chat', 'Robi, open', 'show me the chat', 'bring up the chat']) assert.equal(kind(t), 'open', t);
  // Only the whole message: these are questions and requests.
  for (const t of ['stop the bleeding', 'how do I cancel my booking', 'wait time at the clinic', 'cancel my appointment']) {
    assert.equal(kind(t), null, t);
  }
});

test('"stop" over Robi’s voice cuts in; his own words coming back never do', () => {
  const speaking = 'Braces move crooked teeth into place. Stop by the front desk. I’m Robi, the virtual front desk.';
  assert.deepEqual(matchInterrupt('stop', 'Your visit is at 9:00 AM.'), { kind: 'stop' });
  assert.deepEqual(matchInterrupt('be quiet please', speaking), { kind: 'stop' });
  assert.deepEqual(matchInterrupt('wait', speaking), { kind: 'wait' });
  assert.deepEqual(matchInterrupt('stop listening', speaking), { kind: 'end' });
  // His echo, then the person's "stop".
  assert.deepEqual(matchInterrupt('into place okay stop', speaking), { kind: 'stop' });
  // A new question for him.
  assert.deepEqual(matchInterrupt('Robi what about Saturday', speaking), { kind: 'ask', text: 'What about Saturday' });
  assert.equal(matchInterrupt('hey robbie are you open on sunday', speaking)?.kind, 'ask');
  // Echo only.
  assert.equal(matchInterrupt('stop by the front desk', speaking), null);
  assert.equal(matchInterrupt('im robi the virtual front desk', speaking), null);
  assert.equal(matchInterrupt('crooked teeth', speaking), null);
  assert.equal(matchInterrupt('the weather is nice', speaking), null, 'other talk in the room is ignored');
  assert.ok(isEcho('braces move crooked teeth', speaking));
  assert.ok(!isEcho('what about saturday', speaking));
});

test('"stop" cuts in on a long staff answer, even buried in his own echo', () => {
  const briefing =
    'I can read the clinic and move you between the dashboard pages: Today, Appointments, Patients, Inquiries, Revenue, Bills, Stock and Analytics.';
  // A long stretch of his own words, then the person's "stop": most of it is echo.
  assert.deepEqual(matchInterrupt('the clinic and move you between the dashboard pages stop', briefing), { kind: 'stop' });
  // His voice carries on after it, into the same stretch.
  assert.deepEqual(matchInterrupt('move you between the dashboard pages stop today appointments patients', briefing), { kind: 'stop' });
  assert.deepEqual(matchInterrupt('dashboard pages robi stop', briefing), { kind: 'stop' });
  assert.deepEqual(matchInterrupt('appointments patients stop talking', briefing), { kind: 'stop' });
  assert.deepEqual(matchInterrupt('revenue bills stop listening', briefing), { kind: 'end' });
  // Only his own words: nothing to do.
  assert.equal(matchInterrupt('the clinic and move you between the dashboard pages', briefing), null);
  // The person's own sentence that merely has "stop" in it is not a command.
  assert.equal(matchInterrupt('how do i stop the low stock alerts', briefing), null);
});

test('"stop" works even when his answer says "stop" somewhere else', () => {
  const answer =
    'Braces move crooked teeth into place over a year or two. Stop by the front desk for a fitting. ' +
    'Most patients wear them for eighteen months, and we check them every month. Metal braces start at forty thousand pesos, ' +
    'clear aligners cost a little more, and both can be paid in monthly instalments. Dr. Casalme sees braces patients on Tuesdays and Thursdays.';
  // He is near the end of the answer: "Stop by" was a while ago.
  const late = { now: speechAround(answer, 0.95) };
  assert.ok(!/stop by/i.test(late.now), 'the window has moved past "Stop by"');
  assert.deepEqual(matchInterrupt('stop', answer, late), { kind: 'stop' });
  assert.deepEqual(matchInterrupt('Stop.', answer, late), { kind: 'stop' });
  // He is just saying "Stop by": a lone "stop" then is his own voice.
  const atIt = { now: speechAround(answer, answer.indexOf('Stop by') / answer.length) };
  assert.equal(matchInterrupt('stop', answer, atIt), null);
  // Not talking at all (working on the answer): a lone "stop" is always the person.
  assert.deepEqual(matchInterrupt('stop', answer, { now: '' }), { kind: 'stop' });
  // His full sentence still never counts, wherever he is.
  assert.equal(matchInterrupt('stop by the front desk', answer, late), null);
});

test('"stop" said twice, or with a "no" or "please", still cuts in', () => {
  const speaking = 'Braces move crooked teeth into place. Stop by the front desk. I’m Robi, the virtual front desk.';
  for (const heard of ['stop stop', 'stop stop stop', 'no no stop', 'no stop', 'okay okay stop', 'please stop', 'hey robi stop']) {
    assert.deepEqual(matchInterrupt(heard, speaking), { kind: 'stop' }, heard);
  }
  assert.deepEqual(matchInterrupt('wait wait wait', speaking), { kind: 'wait' });
  assert.deepEqual(matchInterrupt('into place no no stop', speaking), { kind: 'stop' }, 'after his echo');
  // His echo, a little misheard ("paged" for "pages", "in" for "and"), then "stop".
  const briefing =
    'I can read the clinic and move you between the dashboard pages: Today, Appointments, Patients, Inquiries, Revenue, Bills, Stock and Analytics.';
  assert.deepEqual(matchInterrupt('the clinic in move you between dashboard paged stop', briefing), { kind: 'stop' });
  // Still not: the person's own sentence, or his own words.
  assert.equal(matchInterrupt('how do i stop the low stock alerts', briefing), null);
  assert.equal(matchInterrupt('please stop the reminders for my account', briefing), null);
  assert.equal(matchInterrupt('stop by the front desk', speaking), null);
});

test('speechAround: what he is saying around now, in whole words', () => {
  const text = 'One two three four five six seven eight nine ten.';
  assert.equal(speechAround(text, 0, { behind: 5, ahead: 8 }), 'One two three');
  assert.equal(speechAround(text, 1, { behind: 10, ahead: 10 }), 'eight nine ten.');
  const mid = speechAround(text, 0.5, { behind: 6, ahead: 6 });
  assert.ok(mid.startsWith('four') || mid.startsWith('five'), mid);
  assert.ok(!mid.includes('One') && !mid.includes('ten'), mid);
  assert.equal(speechAround('', 0.5), '');
});

test('misheard inflections and homophones of Robi’s own words never self-interrupt', () => {
  const visits =
    '46 visits in November so far (cancelled left out), up 411% on 9 for the same days of October: 30 completed, 7 no-show. 3 more are booked for the rest of the month.';
  // Exact screenshot repro: "cancelled left out" heard through speakers as "cancel left out" or lone "cancel".
  assert.equal(matchInterrupt('46 visits in November so far cancel left out', visits), null);
  assert.equal(matchInterrupt('cancel left out', visits), null);
  assert.equal(matchInterrupt('cancel', visits, { now: '46 visits in November so far (cancelled left out), up 411%' }), null);
  // Other common clinic words whose inflections/homophones match interrupt commands.
  assert.equal(matchInterrupt('that have been wait over 2 days', '10 pending bookings that have been waiting over 2 days.'), null);
  assert.equal(matchInterrupt('wait', '10 pending bookings that have been waiting over 2 days.'), null);
  assert.equal(matchInterrupt('broken down bye day', 'Cancellations broken down by day on Mondays.'), null);
  assert.equal(matchInterrupt('bye', 'Cancellations broken down by day on Mondays.'), null);
  assert.equal(matchInterrupt('3 items are low stop', '3 items are low stock right now.'), null);
  assert.equal(matchInterrupt('by appointment type', 'Filtered by appointment types.'), null);
  assert.equal(matchInterrupt('at the stop of the list', 'Dental cleaning is at the top of the list.'), null);
  // Real user interruptions still cut in immediately.
  assert.deepEqual(matchInterrupt('stop', visits), { kind: 'stop' });
  assert.deepEqual(matchInterrupt('cancelled left out stop', visits), { kind: 'stop' });
  assert.deepEqual(matchInterrupt('cancel', visits, { now: '3 more are booked for the rest of the month.' }), { kind: 'cancel' });
});
