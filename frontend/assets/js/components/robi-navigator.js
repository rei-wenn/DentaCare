// Robi's eyes and hands on the website.
//
// Eyes: scanScreen() reads what the person can see right now (which page,
// the section in view, the page's headings and the visible text) so Robi
// can answer "where am I?", "what's on this page?" or "explain this part"
// from the real screen instead of guessing.
// Hands: parseNavigationCommand() recognises plain requests such as "go to the
// services page", "open the FAQ", "scroll to the top" or "go back", and the
// panel (robi.js) moves the person there and says where they are now.
// A move to another page reloads it, so the conversation is handed over in
// sessionStorage (saveCarryOver / takeCarryOver) and picked up on arrival.
//
// Pure data helpers plus DOM reads only: nothing here writes page content,
// and what someone typed into a form field is never read.
import { ROUTES } from '../core/routes.js';

/**
 * Every page Robi can take someone to. `about` is one exact sentence
 * about what is on the page (per role where it differs), said on arrival.
 * `sections` are parts of a page by element id (or a portal tab to select).
 */
export const SITE_PAGES = [
  {
    key: 'home',
    label: 'Home',
    route: ROUTES.home,
    aliases: ['home', 'homepage', 'home page', 'main page', 'main', 'start page', 'front page', 'landing page', 'index'],
    about: 'It introduces the clinic, our dentists, treatments and how booking works.',
    sections: [
      { id: 'specialists', aliases: ['specialists', 'choose your dentist', 'choose a dentist'] },
      { id: 'benefits', aliases: ['benefits', 'why book with us'] },
      { id: 'services', aliases: ['treatments', 'services', 'care for every smile'] },
      { id: 'howItWorks', aliases: ['how it works', 'steps', 'how to book', 'booking steps', 'three steps', 'first visit'] },
      { id: 'faq', aliases: ['faq', 'faqs', 'questions', 'common questions', 'frequently asked questions', 'before you book'] },
    ],
  },
  {
    key: 'services',
    label: 'Services',
    route: ROUTES.services,
    aliases: [
      'services', 'service', 'our services', 'treatments', 'treatment', 'our treatments', 'treatment list',
      'list of treatments', 'list of services', 'services and treatments', 'catalog', 'catalogue',
    ],
    about: 'It lists every treatment, what it involves and how long it takes.',
    sections: [{ id: 'noteTitle', aliases: ['before treatment begins', 'costs', 'cost note', 'note on costs'] }],
  },
  {
    key: 'about',
    label: 'About',
    route: ROUTES.about,
    aliases: ['about', 'about us', 'about the clinic', 'about dentacare', 'about page'],
    about: 'It covers the clinic’s story, values, dentists, facilities and credentials.',
    sections: [
      {
        id: 'team',
        aliases: [
          'team', 'our team', 'dentists', 'our dentists', 'the dentists', 'meet our dentists', 'meet the dentists',
          'meet the team', 'doctors', 'our doctors', 'dentist', 'dentist list', 'list of dentists',
        ],
      },
      { id: 'storyTitle', aliases: ['story', 'our story', 'who we are', 'history'] },
      { id: 'valuesTitle', aliases: ['values', 'core values', 'our values', 'our core values'] },
      { id: 'galleryTitle', aliases: ['facilities', 'gallery', 'equipment', 'facilities and equipment', 'photos', 'clinic photos'] },
      { id: 'credsTitle', aliases: ['credentials', 'licenses', 'licences', 'licenses and credentials', 'accreditation'] },
    ],
  },
  {
    key: 'contact',
    label: 'Contact',
    route: ROUTES.contact,
    aliases: ['contact', 'contact us', 'contacts', 'contact page', 'contact info', 'contact details', 'get in touch', 'reach us', 'location', 'our location'],
    about: 'It has the clinic’s address, phone, email, hours and map, plus an inquiry form.',
    sections: [
      { id: 'clinicInfoTitle', aliases: ['clinic details', 'details', 'address', 'opening hours', 'clinic hours'] },
      { id: 'clinicMap', aliases: ['map', 'directions', 'the map', 'google map', 'google maps'] },
      { id: 'urgent', aliases: ['urgent', 'emergency', 'emergencies', 'urgent problems', 'urgent dental problems', 'urgent care'] },
      {
        id: 'inquiryTitle',
        aliases: ['inquiry', 'inquiry form', 'enquiry form', 'send an inquiry', 'send us an inquiry', 'message form', 'contact form', 'send a message', 'form'],
      },
      { id: 'faq', aliases: ['faq', 'faqs', 'questions', 'common questions', 'frequently asked questions'] },
    ],
  },
  {
    key: 'book',
    label: 'Booking',
    route: ROUTES.book,
    aliases: [
      'booking', 'book', 'appointment', 'appointment page', 'book an appointment', 'book a visit', 'booking form',
      'appointment booking', 'make an appointment', 'set an appointment', 'schedule an appointment', 'schedule a visit',
      'reservation', 'reservations', 'reserve',
    ],
    about: {
      guest: 'Log in or create a free patient account to book a visit.',
      default: 'Pick a treatment, dentist and time, then confirm.',
    },
  },
  {
    key: 'portal',
    label: 'Patient Portal',
    arrive: 'your Patient Portal',
    route: ROUTES.portal,
    aliases: ['portal', 'patient portal', 'my portal', 'my account', 'account', 'patient account', 'my dashboard', 'patient dashboard'],
    about: {
      guest: 'Log in to see your appointments, treatment history and bills.',
      default: 'It shows your appointments, treatment history, bills and profile.',
    },
    sections: [
      {
        tab: 'tab-appointments',
        aliases: ['appointments', 'my appointments', 'visits', 'my visits', 'upcoming visits', 'my upcoming visits', 'upcoming appointments', 'my upcoming appointments'],
      },
      { tab: 'tab-records', aliases: ['records', 'my records', 'treatment history', 'my treatment history', 'treatment records', 'my treatment records', 'history'] },
      { tab: 'tab-bills', aliases: ['bills', 'my bills', 'billing', 'receipts', 'my receipts', 'bills and receipts', 'payments', 'my payments'] },
      { tab: 'tab-profile', aliases: ['profile', 'my profile', 'my details', 'account settings', 'settings'] },
    ],
  },
  {
    key: 'login',
    label: 'Log in',
    route: ROUTES.login,
    aliases: ['login', 'log in', 'sign in', 'signin', 'login page', 'log in page', 'sign in page'],
    about: '',
  },
  {
    key: 'signup',
    label: 'Sign up',
    route: ROUTES.signup,
    aliases: ['sign up', 'signup', 'register', 'registration', 'create an account', 'create account', 'new account', 'sign up page'],
    about: '',
  },
  {
    key: 'resetPassword',
    label: 'Reset password',
    route: ROUTES.resetPassword,
    aliases: ['reset password', 'password reset', 'forgot password', 'forgot my password', 'change password'],
    about: '',
  },
  {
    key: 'privacy',
    label: 'Privacy Policy',
    route: ROUTES.privacy,
    aliases: ['privacy', 'privacy policy', 'data privacy', 'data policy'],
    about: '',
  },
  {
    key: 'terms',
    label: 'Terms of Care',
    route: ROUTES.terms,
    aliases: ['terms', 'terms of care', 'terms and conditions', 'terms of service', 'terms of use'],
    about: '',
  },
  {
    key: 'admin',
    label: 'Staff dashboard',
    route: ROUTES.admin,
    roles: ['admin'],
    aliases: ['admin', 'admin dashboard', 'staff dashboard', 'admin page', 'admin panel', 'staff page', 'staff side'],
    about: '',
  },
];

/** Pages the server's navigate_to_page tool may name. Never the staff dashboard. */
export const PATIENT_NAV_PAGE_KEYS = SITE_PAGES.filter((p) => !p.roles).map((p) => p.key);

/** The staff dashboard's views (admin/index.html#<key>), labelled as in its nav. */
export const STAFF_VIEWS = [
  { key: 'overview', label: 'Today', aliases: ['today', 'overview', 'dashboard', 'main dashboard', 'today view', 'todays view', 'todays schedule', 'desk', 'front desk'] },
  { key: 'appointments', label: 'Appointments', aliases: ['appointments', 'appointment', 'appointment list', 'schedule', 'bookings', 'calendar', 'visits'] },
  { key: 'patients', label: 'Patients', aliases: ['patients', 'patient list', 'patient directory', 'patient records', 'records'] },
  { key: 'inquiries', label: 'Inquiries', aliases: ['inquiries', 'inquiry', 'enquiries', 'messages', 'inbox', 'contact inbox'] },
  { key: 'revenue', label: 'Revenue', aliases: ['revenue', 'earnings', 'income', 'sales', 'collections'] },
  { key: 'bills', label: 'Bills', aliases: ['bills', 'billing', 'invoices', 'payments', 'unpaid bills'] },
  { key: 'stock', label: 'Stock', aliases: ['stock', 'stocks', 'inventory', 'supplies'] },
  { key: 'analytics', label: 'Analytics', aliases: ['analytics', 'reports', 'insights', 'charts', 'stats', 'statistics', 'trends'] },
];

export const STAFF_VIEW_KEYS = STAFF_VIEWS.map((v) => v.key);

// ---------- Small text helpers ----------

/** Lower case, no punctuation (apostrophes dropped: "today's" -> "todays"), single spaces. */
export function normalizeCommand(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const cleanText = (text, max = 160) =>
  String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

export function pageByKey(key) {
  return SITE_PAGES.find((p) => p.key === key) || null;
}

export function staffViewByKey(key) {
  return STAFF_VIEWS.find((v) => v.key === key) || null;
}

/** The page a path belongs to ("/pages/services.html" -> services), or null. */
export function pageKeyFromPath(pathname = '') {
  const path = String(pathname || '').toLowerCase();
  // Longest route first, so "/admin/index.html" is the dashboard, not the home page.
  const hit = [...SITE_PAGES]
    .sort((a, b) => b.route.length - a.route.length)
    .find((p) => path.endsWith(`/${p.route.toLowerCase()}`) || path === p.route.toLowerCase());
  if (hit) return hit.key;
  if (path === '' || path === '/') return 'home';
  if (path.endsWith('/admin/')) return 'admin';
  return null;
}

/** The sentence about a page for this role ("" when there is nothing to add). */
export function pageAbout(page, role = 'guest') {
  if (!page?.about) return '';
  if (typeof page.about === 'string') return page.about;
  return page.about[role] ?? page.about.default ?? '';
}

/** "the Services page" / "your Patient Portal". */
export function pagePhrase(page) {
  if (!page) return 'this page';
  return page.arrive || `the ${page.label} page`;
}

const pagesFor = (role) => SITE_PAGES.filter((p) => !p.roles || p.roles.includes(role));

const matchAlias = (items, text) => items.find((item) => item.aliases.includes(text)) || null;

const matchSection = (page, text) => (page?.sections || []).find((s) => s.aliases.includes(text)) || null;

// ---------- Understanding a navigation request ----------

// "hey", "Robi", "can you please", "I want to": what people put before the request.
const LEAD_RE =
  /^(?:(?:hey|hi|hello|ok|okay|so|um|uh|alright|now|then|and)\s+|robi\s+|(?:can|could|would|will) you\s+(?:please\s+)?|please\s+|pls\s+|kindly\s+|i (?:want|need|would like|wanna|d like) (?:you )?to\s+|id like (?:you )?to\s+|let me\s+|lets\s+|let us\s+|just\s+)/;
// "please", "for me", "now", "thanks": what people put after it.
const TRAIL_RE = /\s+(?:please|pls|for me|now|right now|thanks|thank you|po|asap|robi|then)$/;

const BACK_RE =
  /^(?:(?:go|take me|bring me|navigate|head)\s+)?back(?:\s+to\s+(?:the\s+)?(?:previous|last)\s+page|\s+to\s+where\s+i\s+was)?$|^(?:(?:go\s+to|open)\s+)?(?:the\s+)?(?:previous|last)\s+page$/;
const SCROLL_EDGE_RE =
  /^(?:scroll|go|jump|take me|bring me|move|skip)(?:\s+(?:back|all the way))?(?:\s+(?:up|down))?(?:\s+to)?\s+(?:the\s+)?(top|bottom|end|start)(?:\s+of\s+(?:the\s+|this\s+)?page)?$/;
const SCROLL_STEP_RE = /^scroll\s+(up|down)(?:\s+(?:a bit|a little|more))?$/;
const GO_HOME_RE = /^(?:go|take me|bring me|head)\s+(?:back\s+)?home$/;
const STRONG_VERB_RE =
  /^(?:go|go back|head|head over|navigate|take me|bring me|send me|redirect me|move|switch|jump|get me|return|skip|proceed)(?:\s+over)?\s+to\s+(.+)$/;
const OPEN_VERB_RE = /^(?:open(?:\s+up)?|visit|load|launch|pull up|bring up)\s+(.+)$/;
const SCROLL_TO_RE = /^scroll(?:\s+(?:down|up))?\s+to\s+(.+)$/;
// "show me X" is usually a question ("show me my bills"); it only moves the
// screen when the person names a page, tab or section ("show me the FAQ section").
const LOOK_VERB_RE = /^(?:show(?:\s+me)?|display|view|see|let me see|find)\s+(.+)$/;
const BARE_TARGET_RE = /^(.+)\s+(?:page|tab)$/;

const CONTAINER_RE =
  /\s+(page|tab|view|section|screen|area|part|panel|form)(?:\s+(?:of|on|in)\s+(?:the\s+|this\s+)?(?:website|site|page))?$/;
const ARTICLE_RE = /^(?:the|my|our|your|this|that|a|an)\s+/;
const SITE_SUFFIX_RE = /\s+(?:of|on|in)\s+(?:the\s+|this\s+|your\s+)?(?:website|site)$/;

/** Drops what people put around a request ("hey Robi, can you please … for me"). */
export function stripFillers(text) {
  let s = text;
  for (let i = 0; i < 6; i++) {
    const next = s.replace(LEAD_RE, '').replace(TRAIL_RE, '').trim();
    if (next === s) break;
    s = next;
  }
  return s;
}

function splitTarget(raw) {
  let text = raw.replace(SITE_SUFFIX_RE, '').trim();
  let container = '';
  const m = text.match(CONTAINER_RE);
  // "contact form" is a section name, not "contact" + "form".
  if (m && !(m[1] === 'form' && /\b(inquiry|enquiry|contact|message|booking)\s+form$/.test(text))) {
    container = m[1];
    text = text.slice(0, m.index).trim();
  }
  text = text.replace(ARTICLE_RE, '').trim();
  return { text, container };
}

/**
 * The navigation command in a message, or null when it isn't one.
 * Returns one of:
 *   { kind: 'page', page }                      another page (or the same one)
 *   { kind: 'section', page, section }          a part of a page; section = { id | tab | query }
 *   { kind: 'view', view }                      a staff dashboard view (admins)
 *   { kind: 'scroll', to: 'top'|'bottom'|'up'|'down' }
 *   { kind: 'back' }
 * `findHeading(text)` (optional) says whether the current page has a heading
 * matching the text, so "scroll to braces" works on the services page.
 */
export function parseNavigationCommand(message, { role = 'guest', pageKey = null, findHeading = null } = {}) {
  const raw = String(message || '');
  // A question is a question: "can you go to the services page?" still moves,
  // but "what's on the services page?" is answered, not navigated.
  if (/^\s*(what|which|who|whom|whose|why|how|when|is|are|does|do|did)\b/i.test(raw)) return null;
  // Multi-part messages ("open the services page and tell me the braces price") go to the assistant.
  if (raw.length > 120) return null;
  const q = stripFillers(normalizeCommand(raw));
  if (!q) return null;

  if (BACK_RE.test(q)) return { kind: 'back' };
  const edge = q.match(SCROLL_EDGE_RE);
  if (edge) return { kind: 'scroll', to: edge[1] === 'end' ? 'bottom' : edge[1] === 'start' ? 'top' : edge[1] };
  const step = q.match(SCROLL_STEP_RE);
  if (step) return { kind: 'scroll', to: step[1] };
  if (GO_HOME_RE.test(q)) return resolveTarget('home', { role, pageKey, findHeading });

  let target = null;
  let preferSection = false;
  let needsContainer = false;
  let m;
  if ((m = q.match(SCROLL_TO_RE))) {
    target = m[1];
    preferSection = true;
  } else if ((m = q.match(STRONG_VERB_RE)) || (m = q.match(OPEN_VERB_RE))) {
    target = m[1];
  } else if ((m = q.match(LOOK_VERB_RE))) {
    target = m[1];
    needsContainer = true;
  } else if ((m = q.match(BARE_TARGET_RE))) {
    target = q;
  }
  if (!target || /\band\b.+\b(tell|show|what|how|price|cost|book)\b/.test(target)) return null;

  const { container } = splitTarget(target);
  if (needsContainer && !container) return null;
  return resolveTarget(target, { role, pageKey, findHeading, preferSection });
}

// Words that make an unmatched "go to X" a clinic request worth asking the
// assistant about ("go to Dr. Santos's schedule", "move to friday").
const CLINIC_WORD_RE =
  /\b(patients?|appointments?|appts?|schedules?|bookings?|book|bills?|billing|payments?|invoices?|receipts?|balances?|stock|inventory|suppl(y|ies)|items?|inquir\w*|enquir\w*|messages?|emails?|revenue|analytics|reports?|records?|charts?|dentists?|doctors?|dr|treatments?|services?|clinic|portal|dashboard|profile|account|calendar|today|tomorrow|yesterday|week|month|slots?|log ?in|sign ?(in|up)|password|faq|map|page|tab|section|form|prices?|fees?|visits?|overview|settings|staff|queue|pending|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d)\b/;
// "switch to voice", "switch to tagalog": modes and languages, not places.
const NOT_A_PLACE_RE = /^(voice|text|typing|chat|dark mode|light mode|dark|light|english|tagalog|filipino|taglish|bisaya|cebuano)$/;

/**
 * The place someone asked to go to or open that isn't part of DentaCare
 * ("move to spotify", "open youtube", "take me to facebook"), as they wrote
 * it, or null. Anything that could be a clinic request is left to the assistant.
 */
export function offSiteNavigationTarget(message, opts = {}) {
  const raw = String(message || '');
  if (/^\s*(what|which|who|whom|whose|why|how|when|is|are|does|do|did)\b/i.test(raw) || raw.length > 80) return null;
  if (parseNavigationCommand(raw, opts)) return null;
  const q = stripFillers(normalizeCommand(raw));
  const m = q.match(STRONG_VERB_RE) || q.match(OPEN_VERB_RE);
  if (!m) return null;
  const target = m[1].replace(SITE_SUFFIX_RE, '').replace(ARTICLE_RE, '').trim();
  if (!target || target.split(/\s+/).length > 4) return null;
  if (CLINIC_WORD_RE.test(target) || NOT_A_PLACE_RE.test(target)) return null;
  // Spell the name the way they typed it ("Spotify", "YouTube").
  const typed = raw.match(new RegExp(`\\b${target.replace(/\s+/g, '\\W+')}\\b`, 'i'));
  return typed ? typed[0] : target;
}

/** The refusal for an off-site move: sorry, can't, not part of the job, what it can do. */
export function offSiteNavigationReply(target, { role = 'guest' } = {}) {
  const name = /^[a-z]/.test(target) ? target.charAt(0).toUpperCase() + target.slice(1) : target;
  if (role === 'admin') {
    return `Sorry, I can’t open ${name}. That’s not part of my job: as the staff copilot I only help run the clinic and move you between the dashboard pages (Today, Appointments, Patients, Inquiries, Revenue, Bills, Stock and Analytics).`;
  }
  return `Sorry, I can’t open ${name}. That’s not part of my job: I’m DentaCare’s front desk assistant, so I only help with the clinic and can take you to our own pages, like Services, About, Contact or Booking.`;
}

function resolveTarget(rawTarget, { role, pageKey, findHeading, preferSection = false }) {
  const { text, container } = splitTarget(rawTarget);
  if (!text) return null;
  const wantsSection = preferSection || container === 'section' || container === 'part' || container === 'area';

  // Admins: the dashboard's own views come first ("go to stock").
  if (role === 'admin' && !wantsSection) {
    const view = matchAlias(STAFF_VIEWS, text);
    if (view) return { kind: 'view', view: view.key };
  }

  const pages = pagesFor(role);
  const current = pages.find((p) => p.key === pageKey) || null;
  const pageHit = matchAlias(pages, text);
  if (pageHit && !wantsSection) return { kind: 'page', page: pageHit.key };

  const here = matchSection(current, text);
  if (here) return { kind: 'section', page: current.key, section: { ...pickSectionRef(here), query: text } };
  if (pageKey && typeof findHeading === 'function' && text.length >= 3 && findHeading(text)) {
    return { kind: 'section', page: pageKey, section: { query: text } };
  }
  if (pageHit) return { kind: 'page', page: pageHit.key };

  for (const page of pages) {
    const section = matchSection(page, text);
    if (section) return { kind: 'section', page: page.key, section: { ...pickSectionRef(section), query: text } };
  }

  // "the faq on the contact page", "the team section of the about page"
  const split = text.match(/^(.+?)\s+(?:section\s+)?(?:on|in|of|from|at)\s+(?:the|your|my|our)\s+(.+)$/);
  if (split) {
    const page = matchAlias(pages, splitTarget(split[2]).text);
    if (page) {
      const sectionText = splitTarget(split[1]).text;
      const section = matchSection(page, sectionText);
      return { kind: 'section', page: page.key, section: { ...(section ? pickSectionRef(section) : {}), query: sectionText } };
    }
  }
  return null;
}

const pickSectionRef = (section) => (section.tab ? { tab: section.tab } : { id: section.id });

/**
 * A navigation target from the server's navigate_to_page tool
 * ({ page, section? }), checked against the catalog for this role. Null when
 * the page is unknown or not allowed.
 */
export function navigationFromServer(nav, role = 'guest') {
  const key = String(nav?.page || '');
  const page = pagesFor(role).find((p) => p.key === key);
  if (!page) return null;
  const sectionText = normalizeCommand(nav?.section || '');
  if (!sectionText) return { kind: 'page', page: page.key };
  const section = matchSection(page, sectionText);
  return { kind: 'section', page: page.key, section: { ...(section ? pickSectionRef(section) : {}), query: sectionText } };
}

// ---------- Reading the screen ----------

const TEXT_SELECTOR = 'h1, h2, h3, h4, p, li, dt, dd, th, td, figcaption, blockquote, summary, caption, legend, label';
/** How much of a whole staff view is read: every row of a long table fits. */
const WHOLE_TEXT_CHARS = 4500;

/** On screen: rendered, not hidden from view, and not inside `exclude` (Robi's own panel). */
export function isShown(el, exclude) {
  if (!el || (exclude && exclude.contains(el))) return false;
  if (el.closest('[aria-hidden="true"], [hidden], .sr-only')) return false;
  // Inside a closed <details> only its summary shows (a shut menu, an unopened FAQ answer).
  const shut = el.closest('details:not([open])');
  if (shut && el.closest('summary')?.parentElement !== shut) return false;
  return el.getClientRects().length > 0;
}

/**
 * The window open on top of the page, or null: a <dialog> (a treatment's
 * details, the photo viewer) or a modal slide-over (the staff forms).
 * Never Robi's own panel (`exclude`).
 */
export function topWindow(doc = document, exclude = null) {
  const open = [...doc.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"]')].filter(
    (el) =>
      !(exclude && exclude.contains(el)) &&
      (el.tagName === 'DIALOG' || (isShown(el, exclude) && !el.closest('[data-open="false"]')))
  );
  return open.pop() || null;
}

/** Rendered text: a <br> or block break counts as a space ("Treatments<br>at DentaCare"). */
const renderedText = (el) => (typeof el?.innerText === 'string' ? el.innerText : el?.textContent || '');

function headingText(el) {
  return cleanText(renderedText(el), 90);
}

/** The heading element on the page that best matches `query`, or null. */
export function findHeadingOnPage(query, { doc = document, exclude = null } = {}) {
  const want = normalizeCommand(query);
  if (want.length < 3) return null;
  const words = want.split(' ').filter((w) => w.length >= 3);
  const root = doc.querySelector('main') || doc.body;
  if (!root) return null;
  let best = null;
  for (const el of root.querySelectorAll('h1, h2, h3')) {
    if (!isShown(el, exclude)) continue;
    const have = normalizeCommand(renderedText(el));
    if (!have) continue;
    if (have === want) return el;
    if (!best && (have.includes(want) || (words.length && words.every((w) => have.includes(w.replace(/s$/, '')))))) {
      best = el;
    }
  }
  return best;
}

/** The element a section reference points at (an id, a heading's section, or a heading match). */
export function locateSection(section, { doc = document, exclude = null } = {}) {
  if (!section) return null;
  if (section.id) {
    const el = doc.getElementById(section.id);
    if (el) return el;
  }
  return section.query ? findHeadingOnPage(section.query, { doc, exclude }) : null;
}

/**
 * What to scroll to for a section: a heading inside a card (a treatment on the
 * services page) brings the whole card into view, photo included.
 */
export function scrollTargetFor(el, { viewport = 800 } = {}) {
  if (!el || !/^H[1-6]$/.test(el.tagName)) return el;
  const card = el.closest('article, li, figure, [class*="card"]');
  return card && card.getBoundingClientRect().height < viewport * 0.9 ? card : el;
}

/** A readable name for a section element: its heading text. */
export function sectionLabel(el) {
  if (!el) return '';
  if (/^H[1-6]$/.test(el.tagName)) return headingText(el);
  const labelledBy = el.getAttribute?.('aria-labelledby');
  const labelEl = labelledBy ? el.ownerDocument.getElementById(labelledBy.split(/\s+/)[0]) : null;
  if (labelEl) return headingText(labelEl);
  const inner = el.querySelector?.('h1, h2, h3');
  if (inner) return headingText(inner);
  return cleanText(el.getAttribute?.('aria-label'), 90);
}

/**
 * What the person can see right now: the page, the section in view, the
 * page's headings and the visible text (form values are never read).
 */
export function scanScreen({ doc = document, win = window, exclude = null, role = 'guest', view = '', whole = false } = {}) {
  // `whole`: all of the view, scrolled into sight or not (a staff member's dashboard).
  const maxText = whole ? WHOLE_TEXT_CHARS : 1400;
  const pageKey = pageKeyFromPath(win.location?.pathname || '');
  const page = pageByKey(pageKey);
  const staffView = pageKey === 'admin' ? staffViewByKey(view || (win.location?.hash || '').slice(1) || 'overview') : null;
  // A window open on top (a treatment's details, the photo viewer) is what the
  // person is looking at: the page behind it is dimmed and can't be used.
  const dialog = topWindow(doc, exclude);
  const root = dialog || doc.querySelector('main') || doc.body;
  const viewport = win.innerHeight || doc.documentElement?.clientHeight || 800;

  const headings = [];
  let inView = '';
  if (root) {
    for (const el of root.querySelectorAll('h1, h2')) {
      if (!isShown(el, exclude)) continue;
      const text = headingText(el);
      if (text && !headings.includes(text)) headings.push(text);
    }
    // The part being read: the highest heading in the upper part of the screen
    // (leftmost when two cards share a row); with none there, the heading of
    // the section the screen is inside (the last one above it).
    let top = null;
    let topRect = null;
    let inside = null;
    for (const el of root.querySelectorAll('h1, h2, h3')) {
      if (!isShown(el, exclude)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.top < -8) {
        inside = el;
      } else if (rect.top < viewport * 0.6) {
        const higher = !topRect || rect.top < topRect.top - 8;
        const sameRowLeft = topRect && Math.abs(rect.top - topRect.top) <= 8 && rect.left < topRect.left;
        if (higher || sameRowLeft) {
          top = el;
          topRect = rect;
        }
      }
    }
    inView = headingText(top || inside);
  }

  const pieces = [];
  let length = 0;
  if (root) {
    const taken = new Set();
    for (const el of root.querySelectorAll(TEXT_SELECTOR)) {
      if (length > maxText) break;
      const parent = el.parentElement?.closest(TEXT_SELECTOR);
      if (parent && taken.has(parent)) continue;
      if (!isShown(el, exclude)) continue;
      if (!whole) {
        const rect = el.getBoundingClientRect();
        if (rect.bottom <= 0 || rect.top >= viewport) continue;
      }
      const text = cleanText(renderedText(el), 220);
      if (!text) continue;
      taken.add(el);
      pieces.push(text);
      length += text.length + 3;
    }
  }

  return {
    pageKey,
    pageLabel: page?.label || cleanText(doc.title, 60) || 'this page',
    path: win.location?.pathname || '',
    title: cleanText(doc.title, 80),
    view: staffView ? staffView.label : '',
    dialog: dialog ? dialogTitle(dialog) : '',
    inView,
    headings: headings.slice(0, 14),
    visibleText: pieces.join(' / ').slice(0, maxText),
    whole,
    role,
  };
}

/** A window's name: its heading, else its accessible label. */
export function dialogTitle(dialog) {
  if (!dialog) return '';
  const heading = dialog.querySelector?.('h1, h2, h3');
  return (heading && headingText(heading)) || cleanText(dialog.getAttribute?.('aria-label'), 90);
}

/** The scan as compact text for the assistant's page context. */
export function formatScreenScan(scan, { maxChars = 1500 } = {}) {
  if (!scan) return '';
  const where = scan.view ? `${scan.pageLabel} › ${scan.view}` : scan.pageLabel;
  const lines = [
    `Screen: ${where} page (${scan.path || '/'})${scan.title ? `, titled "${scan.title}"` : ''}`,
    scan.dialog ? `Open on top: the "${scan.dialog}" window (the visible text below is from it)` : '',
    scan.inView ? `In view now: "${scan.inView}"` : '',
    // The cards come before the controls and the loose text, so a cut never loses a number.
    scan.cards ? `Cards on this view, every number shown (one card per line):\n${scan.cards}` : '',
    scan.controls ? `Controls Robi can use: ${scan.controls}` : '',
    scan.headings?.length ? `Page sections: ${scan.headings.join(' · ')}` : '',
    scan.visibleText
      ? `${scan.whole ? 'Text on this view (all of it, scrolled into sight or not)' : 'Visible text'}: ${scan.visibleText}`
      : '',
  ].filter(Boolean);
  return lines.join('\n').slice(0, maxChars);
}

// ---------- Questions about the screen itself ----------

const WHERE_AM_I_RE =
  /^(?:where am i|where are we|what page (?:is this|am i on|am i in|are we on)|which page (?:is this|am i on|are we on)|what(?:s| is) this page)$/;
const WHATS_HERE_RE =
  /^(?:what(?:s| is) (?:on|in) (?:this page|here|my screen|the screen|this screen)|what(?:s| is) here|what can i (?:see|find|do) (?:here|on this page)|what am i (?:looking at|seeing)|what do i see|what sections? (?:are|is) (?:on |in )?(?:this page|here))$/;

/**
 * Exact answers to "where am I?" and "what's on this page?" from the scan.
 * Null for anything else (explaining or summarising goes to the assistant).
 */
export function screenQuestionReply(message, scan, { role = 'guest' } = {}) {
  const q = stripFillers(normalizeCommand(message));
  if (!scan || !q) return null;
  const page = pageByKey(scan.pageKey);
  const where = scan.view
    ? `the ${scan.view} page of the staff dashboard`
    : page
      ? pagePhrase(page)
      : `the “${scan.title || scan.pageLabel}” page`;

  if (WHERE_AM_I_RE.test(q)) {
    if (scan.dialog) return `You’re on ${where}, with “${scan.dialog}” open on top.`;
    const about = scan.view ? '' : pageAbout(page, role);
    return `You’re on ${where}.${about ? ` ${about}` : ''}`;
  }
  if (WHATS_HERE_RE.test(q) && scan.dialog) {
    return `You’re on ${where}, looking at “${scan.dialog}”. Say “close it” to go back to the page.`;
  }
  if (WHATS_HERE_RE.test(q)) {
    const looking = scan.inView ? `, looking at “${scan.inView}”` : '';
    const sections = scan.headings.filter((h) => h !== scan.inView).slice(0, 10);
    if (!sections.length) return `You’re on ${where}${looking}.`;
    const list = sections.join('; ');
    return `You’re on ${where}${looking}. The page has: ${list}${/[.?!]$/.test(list) ? '' : '.'}`;
  }
  return null;
}

// ---------- Handing the conversation over to the next page ----------

const CARRY_KEY = 'dentacare:robi-carry';
/** A hand-over older than this is from an abandoned move and is ignored. */
const CARRY_MAX_AGE_MS = 60_000;

export function saveCarryOver(state, { storage = globalThis.sessionStorage, now = Date.now() } = {}) {
  try {
    storage.setItem(CARRY_KEY, JSON.stringify({ ...state, v: 1, at: now }));
    return true;
  } catch {
    return false;
  }
}

/** Reads and removes the hand-over, so it is only ever picked up once. */
export function takeCarryOver({ storage = globalThis.sessionStorage, now = Date.now(), maxAgeMs = CARRY_MAX_AGE_MS } = {}) {
  try {
    const raw = storage.getItem(CARRY_KEY);
    if (!raw) return null;
    storage.removeItem(CARRY_KEY);
    const data = JSON.parse(raw);
    if (!data || data.v !== 1 || !(now - Number(data.at) <= maxAgeMs)) return null;
    return data;
  } catch {
    return null;
  }
}
