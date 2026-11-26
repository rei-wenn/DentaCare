// Dr. Quack's eyes and hands: plain requests ("go to the services page",
// "open the FAQ", "scroll to the top") become exact moves, questions stay
// questions, and the conversation is handed over to the next page.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PATIENT_NAV_PAGE_KEYS,
  STAFF_VIEW_KEYS,
  formatScreenScan,
  navigationFromServer,
  pageAbout,
  pageByKey,
  pageKeyFromPath,
  parseNavigationCommand,
  saveCarryOver,
  screenQuestionReply,
  takeCarryOver,
} from '../frontend/assets/js/components/dr-quack-navigator.js';
import { SITE_PAGE_LABELS } from '../supabase/functions/dr-quack/patient/tools.ts';
import { STAFF_VIEW_LABELS } from '../supabase/functions/dr-quack/admin/tools.ts';

const nav = (message, opts = {}) => parseNavigationCommand(message, { role: 'guest', pageKey: 'home', ...opts });

test('"go to the services page" and its everyday variants move to that page', () => {
  for (const ask of [
    'go to the services page',
    'Go to services',
    'Can you please take me to the services page?',
    'Dr. Quack, open the services page',
    'I want to go to the treatments page',
    'show me the services page',
    'services page',
    'navigate to services please',
  ]) {
    assert.deepEqual(nav(ask), { kind: 'page', page: 'services' }, ask);
  }
  assert.deepEqual(nav('open the booking page'), { kind: 'page', page: 'book' });
  assert.deepEqual(nav('take me to the appointment page'), { kind: 'page', page: 'book' });
  assert.deepEqual(nav('go to terms of care'), { kind: 'page', page: 'terms' });
  assert.deepEqual(nav('open the privacy policy'), { kind: 'page', page: 'privacy' });
  assert.deepEqual(nav('go home', { pageKey: 'services' }), { kind: 'page', page: 'home' });
  assert.deepEqual(nav('bring me to the contact us page'), { kind: 'page', page: 'contact' });
});

test('questions and data requests are not navigation', () => {
  for (const ask of [
    'What services do you offer?',
    "what's on the services page?",
    'show me services',
    'show me my bills',
    'Show my upcoming visits',
    'Check open slots this week',
    'open slots this week',
    'Book an appointment',
    'How much is braces?',
    'is the clinic open on sunday',
    'open the services page and tell me the price of braces',
    'go to the moon',
  ]) {
    assert.equal(nav(ask), null, ask);
  }
});

test('sections: on this page first, otherwise the page that has it', () => {
  assert.deepEqual(nav('go to the faq', { pageKey: 'contact' }), {
    kind: 'section',
    page: 'contact',
    section: { id: 'faq', query: 'faq' },
  });
  assert.deepEqual(nav('scroll to the faq'), { kind: 'section', page: 'home', section: { id: 'faq', query: 'faq' } });
  assert.deepEqual(nav('take me to the dentists', { pageKey: 'services' }), {
    kind: 'section',
    page: 'about',
    section: { id: 'team', query: 'dentists' },
  });
  assert.deepEqual(nav('show me the map section', { pageKey: 'about' }), {
    kind: 'section',
    page: 'contact',
    section: { id: 'clinicMap', query: 'map' },
  });
  assert.deepEqual(nav('go to the faq on the contact page'), {
    kind: 'section',
    page: 'contact',
    section: { id: 'faq', query: 'faq' },
  });
  // "services" alone is the Services page; "the services section" on the home page is the section.
  assert.deepEqual(nav('go to services'), { kind: 'page', page: 'services' });
  assert.deepEqual(nav('scroll to the services section'), {
    kind: 'section',
    page: 'home',
    section: { id: 'services', query: 'services' },
  });
  // A heading on the current page ("Braces and Alignment" on the services page).
  const findHeading = (q) => q === 'braces';
  assert.deepEqual(nav('scroll to braces', { pageKey: 'services', findHeading }), {
    kind: 'section',
    page: 'services',
    section: { query: 'braces' },
  });
});

test('scrolling and going back', () => {
  assert.deepEqual(nav('scroll to the top'), { kind: 'scroll', to: 'top' });
  assert.deepEqual(nav('go to the bottom of the page'), { kind: 'scroll', to: 'bottom' });
  assert.deepEqual(nav('scroll down'), { kind: 'scroll', to: 'down' });
  assert.deepEqual(nav('scroll up a bit'), { kind: 'scroll', to: 'up' });
  assert.deepEqual(nav('go back'), { kind: 'back' });
  assert.deepEqual(nav('take me back to the previous page'), { kind: 'back' });
});

test('roles: patients reach their portal tabs, admins their dashboard views, guests never the staff side', () => {
  assert.deepEqual(parseNavigationCommand('go to my bills', { role: 'patient', pageKey: 'home' }), {
    kind: 'section',
    page: 'portal',
    section: { tab: 'tab-bills', query: 'bills' },
  });
  assert.deepEqual(parseNavigationCommand('open my portal', { role: 'patient', pageKey: 'home' }), {
    kind: 'page',
    page: 'portal',
  });
  assert.deepEqual(parseNavigationCommand('go to stock', { role: 'admin', pageKey: 'admin' }), { kind: 'view', view: 'stock' });
  assert.deepEqual(parseNavigationCommand('open the inventory page', { role: 'admin', pageKey: 'admin' }), {
    kind: 'view',
    view: 'stock',
  });
  assert.deepEqual(parseNavigationCommand('switch to the bills tab', { role: 'admin', pageKey: 'admin' }), {
    kind: 'view',
    view: 'bills',
  });
  // "show me low stock" is a question for the copilot, not a view switch.
  assert.equal(parseNavigationCommand('show me low stock', { role: 'admin', pageKey: 'admin' }), null);
  assert.equal(parseNavigationCommand('go to stock', { role: 'guest', pageKey: 'home' }), null);
  assert.equal(parseNavigationCommand('go to the admin dashboard', { role: 'guest', pageKey: 'home' }), null);
  assert.deepEqual(parseNavigationCommand('go to the admin dashboard', { role: 'admin', pageKey: 'home' }), {
    kind: 'page',
    page: 'admin',
  });
});

test('page paths map to their pages (the dashboard is not the home page)', () => {
  assert.equal(pageKeyFromPath('/'), 'home');
  assert.equal(pageKeyFromPath('/index.html'), 'home');
  assert.equal(pageKeyFromPath('/pages/services.html'), 'services');
  assert.equal(pageKeyFromPath('/pages/appointment.html'), 'book');
  assert.equal(pageKeyFromPath('/account/portal.html'), 'portal');
  assert.equal(pageKeyFromPath('/admin/index.html'), 'admin');
  assert.equal(pageKeyFromPath('/admin/'), 'admin');
  assert.equal(pageKeyFromPath('/admin/patient.html'), null);
});

test('the server and browser agree on every page and view Dr. Quack can open', () => {
  assert.deepEqual([...PATIENT_NAV_PAGE_KEYS].sort(), Object.keys(SITE_PAGE_LABELS).sort());
  for (const key of PATIENT_NAV_PAGE_KEYS) assert.equal(pageByKey(key).label, SITE_PAGE_LABELS[key], key);
  assert.deepEqual([...STAFF_VIEW_KEYS].sort(), Object.keys(STAFF_VIEW_LABELS).sort());
});

test("the assistant's navigate tool result is checked against the catalog", () => {
  assert.deepEqual(navigationFromServer({ page: 'contact', section: 'FAQ' }), {
    kind: 'section',
    page: 'contact',
    section: { id: 'faq', query: 'faq' },
  });
  assert.deepEqual(navigationFromServer({ page: 'services', section: 'Braces' }), {
    kind: 'section',
    page: 'services',
    section: { query: 'braces' },
  });
  assert.deepEqual(navigationFromServer({ page: 'about' }), { kind: 'page', page: 'about' });
  assert.equal(navigationFromServer({ page: 'admin' }, 'patient'), null);
  assert.equal(navigationFromServer({ page: 'https://evil.example' }), null);
});

const SCAN = {
  pageKey: 'about',
  pageLabel: 'About',
  path: '/pages/about.html',
  title: 'About - DentaCare Clinic',
  view: '',
  inView: 'Meet our dentists',
  headings: ['About DentaCare Clinic', 'Who we are', 'Meet our dentists', 'Licenses and credentials'],
  visibleText: 'Meet our dentists / Dr. Bianca A. Montalbo / Orthodontist',
};

test('"where am I?" and "what\'s on this page?" are answered exactly from the screen', () => {
  assert.equal(
    screenQuestionReply('Where am I?', SCAN),
    'You’re on the About page. It covers the clinic’s story, values, dentists, facilities and credentials.'
  );
  assert.equal(
    screenQuestionReply("what's on this page?", SCAN),
    'You’re on the About page, looking at “Meet our dentists”. The page has: About DentaCare Clinic; Who we are; Licenses and credentials.'
  );
  assert.equal(
    screenQuestionReply('where am i', { ...SCAN, pageKey: 'admin', pageLabel: 'Staff dashboard', view: 'Stock' }),
    'You’re on the Stock page of the staff dashboard.'
  );
  // Explaining or summarising is the assistant's job, with the scan as context.
  assert.equal(screenQuestionReply('summarize this page', SCAN), null);
  assert.equal(screenQuestionReply('What services do you offer?', SCAN), null);
});

test('the screen scan is sent as compact page context', () => {
  const text = formatScreenScan(SCAN);
  assert.match(text, /^Screen: About page \(\/pages\/about\.html\), titled "About - DentaCare Clinic"/);
  assert.match(text, /In view now: "Meet our dentists"/);
  assert.match(text, /Page sections: About DentaCare Clinic · Who we are/);
  assert.match(text, /Visible text: Meet our dentists \/ Dr\. Bianca A\. Montalbo/);
  assert.ok(formatScreenScan({ ...SCAN, visibleText: 'x'.repeat(5000) }).length <= 1500);
});

test('arrival sentences depend on whether the person can use the page', () => {
  assert.equal(pageAbout(pageByKey('portal'), 'guest'), 'Log in to see your appointments, treatment history and bills.');
  assert.equal(pageAbout(pageByKey('portal'), 'patient'), 'It shows your appointments, treatment history, bills and profile.');
  assert.equal(pageAbout(pageByKey('privacy'), 'guest'), '');
});

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('the conversation is handed to the next page once, and only while fresh', () => {
  const storage = memoryStorage();
  const state = {
    role: 'guest',
    conversationId: 'c-1',
    history: [{ role: 'user', content: 'go to the services page' }],
    transcript: [{ who: 'user', text: 'go to the services page' }],
    target: { kind: 'page', page: 'services' },
  };
  assert.equal(saveCarryOver(state, { storage, now: 1000 }), true);
  const carried = takeCarryOver({ storage, now: 2000 });
  assert.equal(carried.conversationId, 'c-1');
  assert.deepEqual(carried.target, { kind: 'page', page: 'services' });
  assert.equal(takeCarryOver({ storage, now: 2000 }), null, 'picked up only once');

  saveCarryOver(state, { storage, now: 1000 });
  assert.equal(takeCarryOver({ storage, now: 1000 + 61_000 }), null, 'an abandoned move is ignored');
});

test('a move to somewhere that is not part of DentaCare is declined, clinic requests are not', async () => {
  const { offSiteNavigationTarget, offSiteNavigationReply } = await import('../frontend/assets/js/components/dr-quack-navigator.js');
  const admin = { role: 'admin', pageKey: 'admin' };
  assert.equal(offSiteNavigationTarget('Move to spotify', admin), 'spotify');
  assert.equal(offSiteNavigationTarget('open YouTube please', admin), 'YouTube');
  assert.equal(offSiteNavigationTarget('can you take me to facebook', { role: 'guest', pageKey: 'home' }), 'facebook');
  assert.equal(
    offSiteNavigationReply('spotify', { role: 'admin' }),
    'Sorry, I can’t open Spotify. That’s not part of my job: as the staff copilot I only help run the clinic and move you between the dashboard pages (Today, Appointments, Patients, Inquiries, Revenue, Bills, Stock and Analytics).'
  );
  assert.match(offSiteNavigationReply('facebook'), /^Sorry, I can’t open Facebook\. That’s not part of my job: I’m DentaCare’s front desk assistant/);
  for (const ask of [
    'go to stock',                       // a real view: navigation, not a refusal
    'go to the services page',
    "go to Dr. Santos's schedule",       // a clinic request for the assistant
    'move to friday',
    'open slots this week',
    'switch to voice',
    'what is spotify?',
    'show me spotify',
  ]) {
    assert.equal(offSiteNavigationTarget(ask, admin), null, ask);
  }
});
