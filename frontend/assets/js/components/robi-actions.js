// Robi's hands on the page: using the website for the person.
//
// Moving around is robi-navigator.js. This is everything else a visitor
// can do on the public pages, done for them on their own screen:
//   open_service     open a treatment's details   "open the braces details"
//   close            close the window on top      "close it"
//   show_dentists    bring the dentists into view "show me the dentists"
//   show_dentist     one dentist                  "show me Dr. Casalme"
//   show_services    the treatments               "show me the treatments"
//   search_services  filter the treatment list    "search for whitening"
//   clear_search     show the whole list again    "clear the search"
//   sort_services    sort the treatment list      "sort by duration"
//   open_photo       the clinic photos            "show me the treatment room"
//   next_photo / previous_photo                  "next", "previous"
//   open_faq         open one FAQ question        "open the question about payments"
//   click            press a button or link       "click View details"
// Each one goes to the page it belongs on first when the person is somewhere
// else ("open the braces details" from the Contact page).
//
// On the staff pages (the dashboard, a patient's profile) a signed-in admin
// gets hands that work from what is on the screen instead (STAFF_PAGE_ACTIONS):
//   click         press what the screen shows      "adjust lidocaine", "open the log for gloves"
//   choose        pick a filter menu's option      "show low stock", "set the status to pending"
//   search        type into a search box           "search patients for maria"
//   clear_search  empty the search boxes / filters "clear the search"
//   sort_by       sort a table by a column         "sort by patient"
// They read the screen only: the numbers behind it stay the staff assistant's job.
//
// Robi only ever does what the person could do with a tap. Nothing here reads
// clinic data. On the public pages nothing books, confirms, sends, pays,
// cancels, deletes or signs out: those always take the person's own tap (the
// Confirm card in the chat, or the page's own button).
// On the staff pages a signed-in admin has full use of the screen, with their
// permission: a button that changes the clinic's records (Complete, Confirm,
// Mark as replied, Remove…) or one inside a window is pressed only after Robi
// says what it is and asks "Shall I go ahead?" (a { confirm } result), and the
// admin says yes. Links that leave the website are never followed.
import { dentistName, dentistSurname } from '../core/format.js';
import { findDentistsByName, unknownDentistReply } from './robi-names.js';
import { STAFF_VIEWS, dialogTitle, isShown, normalizeCommand, stripFillers, topWindow } from './robi-navigator.js';

export const PAGE_ACTIONS = Object.freeze([
  'open_service',
  'close',
  'show_dentists',
  'show_dentist',
  'show_services',
  'search_services',
  'clear_search',
  'sort_services',
  'open_photo',
  'next_photo',
  'previous_photo',
  'open_faq',
  'click',
]);

/** What a signed-in admin can also have done on the staff pages, from what is on the screen. */
export const STAFF_PAGE_ACTIONS = Object.freeze(['click', 'choose', 'search', 'clear_search', 'sort_by', 'close']);

/** Actions that need to know what they apply to. */
const NEEDS_TARGET = new Set(['open_service', 'show_dentist', 'search_services', 'sort_services', 'open_faq', 'click', 'choose', 'search', 'sort_by']);

/** The staff pages: the dashboard and a patient's profile (admin/…). */
export function isStaffPage(pageKey, pathname = '') {
  return pageKey === 'admin' || /\/admin\//i.test(String(pathname || ''));
}

/**
 * The clinic's treatments as people name them. `name` matches the page's
 * own titles (data-title); `search` is the word typed into the search box.
 */
export const TREATMENTS = [
  {
    name: 'Check-up and Cleaning',
    search: 'cleaning',
    aliases: ['check-up and cleaning', 'check-up', 'checkup', 'check up', 'cleaning', 'teeth cleaning', 'dental cleaning', 'oral prophylaxis', 'prophylaxis', 'dental exam', 'exam'],
  },
  {
    name: 'Fillings and Restoration',
    search: 'filling',
    aliases: ['fillings and restoration', 'fillings', 'filling', 'tooth filling', 'restoration', 'restorations', 'pasta'],
  },
  {
    name: 'Braces and Alignment',
    search: 'braces',
    aliases: ['braces and alignment', 'braces', 'brace', 'alignment', 'orthodontics', 'orthodontic treatment', 'aligners'],
  },
  {
    name: 'Teeth Whitening',
    search: 'whitening',
    aliases: ['teeth whitening', 'whitening', 'tooth whitening', 'bleaching'],
  },
  {
    name: 'Tooth Extraction',
    search: 'extraction',
    aliases: ['tooth extraction', 'extraction', 'extractions', 'tooth removal', 'pulling a tooth', 'bunot'],
  },
  {
    name: 'Dental X-ray',
    search: 'x-ray',
    aliases: ['dental x-ray', 'x-ray', 'x-rays', 'xray', 'xrays', 'x ray', 'x rays', 'radiograph'],
  },
  {
    name: 'Root Canal Treatment',
    search: 'root canal',
    aliases: ['root canal treatment', 'root canal', 'root canals', 'endodontic treatment'],
  },
  {
    name: 'Dentures and Crowns',
    search: 'denture',
    aliases: ['dentures and crowns', 'dentures', 'denture', 'crowns', 'crown', 'false teeth', 'pustiso'],
  },
];

/** The About page's clinic photos (data-caption), as people name them. */
const PHOTOS = [
  { caption: 'Reception and waiting area', aliases: ['reception and waiting area', 'reception', 'reception area', 'waiting area', 'waiting room', 'lobby'] },
  { caption: 'Treatment room', aliases: ['treatment room', 'treatment rooms', 'clinic room', 'dental chair', 'operatory'] },
  { caption: 'Sterilization area', aliases: ['sterilization area', 'sterilization', 'sterilisation', 'sterilization room', 'sterilizing area'] },
];

const aliasHit = (text, alias) => text === alias || ` ${text} `.includes(` ${alias} `);

/** The treatment a few words name ("the braces", "root canals"), or null. */
export function findTreatment(text) {
  const q = normalizeCommand(text).replace(/^(?:the|a|an|your|my)\s+/, '');
  if (!q) return null;
  // Longest alias first, so "root canal treatment" wins over "treatment".
  let best = null;
  for (const t of TREATMENTS) {
    for (const alias of t.aliases) {
      if (aliasHit(q, alias) && (!best || alias.length > best.alias.length)) best = { treatment: t, alias };
    }
  }
  return best?.treatment || null;
}

function findPhoto(text) {
  const q = normalizeCommand(text).replace(/^(?:the|a|an|your)\s+/, '');
  return PHOTOS.find((p) => p.aliases.some((alias) => aliasHit(q, alias))) || null;
}

// ---------- Understanding a request ----------

// "show me", "open", "can I see", "pull up": how people ask to see something.
// ("Go to" / "take me to" stay moves: robi-navigator.js.)
const SEE = String.raw`(?:open(?: up)?|show(?: me)?|view|see|display|pull up|bring up|let me see|can i see|i want to see|i wanna see|check out|look at)`;
const DETAILS = String.raw`(?:details?|info|information|description|more info|more details)`;
const SERVICE_WORDS = String.raw`(?:treatment|service|card)`;
const TEAM = String.raw`(?:dentists?|doctors?|dentist team|team|specialists|clinic team|our team|the team)`;
const TREATMENT_LIST = String.raw`(?:treatments|services|treatment list|list of treatments|list of services|treatment options)`;
const PHOTO_WORDS = String.raw`(?:photos?|pictures?|pics?|images?|gallery|photo gallery|clinic photos|facility photos|facilities)`;

const RE = {
  close: new RegExp(
    String.raw`^(?:close|exit|dismiss|hide|shut)(?: (?:it|this|that|the (?:details?|window|popup|pop up|dialog|photo|picture|image|viewer|photo viewer|modal|lightbox|gallery|treatment details)))?$|^close (?:the )?${DETAILS}$`
  ),
  back: /^(?:go back|back|go back to the page|return)$/,
  next: /^(?:next|next one|next (?:photo|picture|image|slide)|show (?:me )?the next (?:photo|picture|image|one)|forward)$/,
  previous: /^(?:previous|prev|previous one|previous (?:photo|picture|image|slide)|last (?:photo|picture|one)|show (?:me )?the previous (?:photo|picture|image|one)|back one)$/,
  detailsOf: new RegExp(String.raw`^(?:${SEE} )?(?:the )?${DETAILS}(?: (?:of|for|about|on))? (?:the )?(.+?)(?: ${SERVICE_WORDS})?$`),
  seeThing: new RegExp(String.raw`^${SEE} (?:the |your |a )?(.+?)(?: ${DETAILS}| ${SERVICE_WORDS}(?: ${DETAILS})?)?$`),
  team: new RegExp(String.raw`^(?:${SEE} (?:me )?(?:the |your |our |all (?:the |your |of the )?)?${TEAM}|meet (?:the |your |our )?${TEAM}|introduce me to (?:the |your )?${TEAM})$`),
  dentist: new RegExp(
    // "Dr. Casalme's profile" arrives as "dr casalmes profile": the name match allows the extra s.
    String.raw`^(?:${SEE}|meet|introduce me to) (?:me )?(?:the )?(?:profile (?:of|for) |details (?:of|for) )?((?:dr|dra|doctor) [a-z][a-z .-]{1,40}?)(?: (?:profile|details|card|bio|page|info))?$`
  ),
  services: new RegExp(String.raw`^${SEE} (?:me )?(?:the |your |our |all (?:the |your |of the )?)?${TREATMENT_LIST}$`),
  search: /^(?:search|filter)(?: (?:the )?(?:treatments|services|list))?(?: (?:for|by))? (.+)$/,
  only: /^(?:only show|show only|show me only|just show(?: me)?) (?:the )?(.+?)(?: treatments?| services?)?$/,
  lookFor: /^(?:look for|find|look up) (?:the )?(.+?)(?: treatments?| services?)?$/,
  clear: /^(?:clear|reset|remove|undo)(?: the)? (?:search|filter|filters|search box)$/,
  sort: /^(?:sort|order|arrange|list)(?: (?:the )?(?:treatments|services|list))?(?: by)? (.+)$/,
  shortest: /^(?:show (?:me )?)?(?:the )?(?:shortest|quickest|fastest)(?: (?:ones|treatments|first))?(?: first)?$/,
  gallery: new RegExp(String.raw`^${SEE} (?:me )?(?:the |your |some )?(?:clinic )?${PHOTO_WORDS}(?: of the clinic)?$`),
  photoOf: new RegExp(String.raw`^${SEE} (?:me )?(?:the |a )?(?:photo|picture|image|pic) of (?:the |your )?(.+)$`),
  faq: /^(?:open|show(?: me)?|expand|read(?: me)?|view|see) (?:the )?(?:faq|question|answer|faq question)(?: about| on| for| that says)? (.+)$/,
  click: /^(?:click|tap|press|hit)(?: on)? (?:the )?(.+?)(?: (?:button|link|tab))?$/,
};

const QUESTION_RE = /^\s*(what|which|who|whom|whose|why|how|when|is|are|does|do|did)\b/i;

// The staff pages: commands about what is on the screen.
const STAFF_RE = {
  click: /^(?:click|tap|press|hit|push)(?: on)? (?:the )?(.+?)(?: (?:button|link|tab|icon))?$/,
  clear: /^(?:clear|reset|empty|remove|undo)(?: (?:the|all|all the|my))? (search|searches|search box|search boxes|filter|filters|search and (?:the )?filters?|everything|all)$/,
  searchIn: /^(?:search|filter)(?: (?:the |my )?([a-z][a-z -]{1,30}?))? (?:for|by name) (.+)$/,
  search: /^search(?: (?:by|with))? (.+)$/,
  sort: /^(?:sort|order|arrange)(?: (?:it|this|them|the (?:list|table|rows)))?(?: by)? (.+)$/,
  filterBy: /^filter(?: (?:it|this|them|the (?:list|table|rows)))?(?: (?:by|to|on))? (.+)$/,
  setTo: /^(?:set|change|switch|turn)(?: (?:the )?([a-z][a-z -]{1,30}?))? to (.+)$/,
  pick: /^(?:select|choose|pick)(?: the)?(?: option)? (.+?)(?: (?:from|in|on) (?:the )?(.+?)(?: menu| filter| list)?)?$/,
  // "Show as bars", "show the charts by week", "display it monthly".
  showAs: /^(?:show|display|view|draw|see|make)(?: (?:it|them|this|that|everything|the (?:charts?|graphs?|data|numbers|analytics)))? (?:as (?:a |an )?|in |by |per )?(bars?|bar charts?|bar graphs?|area|area charts?|lines?|line charts?|days?|daily|weeks?|weekly|months?|monthly|years?|yearly)(?: (?:view|chart|charts|graph|mode))?$/,
};

/**
 * A staff command about the screen. `loose: true` marks a guess from the
 * words alone: it is done only when the screen clearly has what it names,
 * and otherwise falls through quietly (to a move, or the assistant).
 */
function parseStaffAction(q) {
  const act = (action, target, extra = {}) => ({ kind: 'action', action, ...(target ? { target } : {}), ...extra });
  let m;
  if ((m = q.match(STAFF_RE.click))) {
    const target = m[1].trim();
    return target && target.split(' ').length <= 10 ? act('click', target) : null;
  }
  if ((m = q.match(STAFF_RE.clear))) {
    const what = /filter|everything|all/.test(m[1]) ? (/search|everything|all/.test(m[1]) ? 'all' : 'filters') : '';
    return act('clear_search', what);
  }
  if ((m = q.match(STAFF_RE.searchIn))) return act('search', m[2].trim(), m[1] ? { within: m[1].trim() } : {});
  if ((m = q.match(STAFF_RE.search))) return act('search', m[1].trim());
  if ((m = q.match(STAFF_RE.showAs))) return act('choose', m[1].trim(), { loose: true });
  if ((m = q.match(STAFF_RE.sort))) return act('sort_by', m[1].trim(), { loose: true });
  if ((m = q.match(STAFF_RE.filterBy))) return act('choose', m[1].trim(), { loose: true });
  if ((m = q.match(STAFF_RE.setTo))) return act('choose', m[2].trim(), { loose: true, ...(m[1] ? { within: m[1].trim() } : {}) });
  if ((m = q.match(STAFF_RE.pick))) return act('choose', m[1].trim(), m[2] ? { within: m[2].trim() } : {});
  // Anything else said as a command ("adjust lidocaine", "show low stock").
  return act('screen', q, { loose: true });
}

/**
 * The action in a message, or null when it isn't one. Returns
 * { kind: 'action', action, target?, within?, loose? } with `action` from
 * PAGE_ACTIONS (or, on the staff pages, STAFF_PAGE_ACTIONS and 'screen').
 *   openDialog: id of the window open on top, if any ('serviceModal', 'galleryLightbox')
 *   staffPage:  a staff page (isStaffPage); only a signed-in admin gets its actions
 */
export function parseSiteAction(message, { role = 'guest', pageKey = null, openDialog = '', staffPage = false } = {}) {
  const raw = String(message || '');
  if (QUESTION_RE.test(raw) || raw.length > 100) return null;
  const q = stripFillers(normalizeCommand(raw));
  if (!q) return null;
  const act = (action, target) => ({ kind: 'action', action, ...(target ? { target } : {}) });

  if (RE.close.test(q)) return act('close');
  // "Go back" with a window open closes the window; the page stays.
  if (openDialog && RE.back.test(q)) return act('close');
  if (openDialog === 'galleryLightbox') {
    if (RE.next.test(q)) return act('next_photo');
    if (RE.previous.test(q)) return act('previous_photo');
  }
  // Staff pages: what is on the screen. (Nobody else gets anything there.)
  if (staffPage && role === 'admin') return parseStaffAction(q);
  if (pageKey === 'admin') return null;

  let m;
  if ((m = q.match(RE.click))) {
    const target = m[1].trim();
    return target && target.split(' ').length <= 8 ? act('click', target) : null;
  }
  if (RE.team.test(q)) return act('show_dentists');
  if ((m = q.match(RE.dentist))) return act('show_dentist', m[1].trim());
  if (RE.services.test(q)) return act('show_services');
  if (RE.clear.test(q)) return act('clear_search');
  if (RE.shortest.test(q)) return act('sort_services', 'duration');
  if ((m = q.match(RE.sort))) {
    const order = sortOrder(m[1]);
    return order ? act('sort_services', order) : null;
  }
  if ((m = q.match(RE.faq))) return act('open_faq', m[1].trim());
  if ((m = q.match(RE.search))) {
    const target = m[1].replace(/\s+(?:treatments?|services?)$/, '').trim();
    return target ? act('search_services', target) : null;
  }
  if ((m = q.match(RE.only)) && findTreatment(m[1])) return act('search_services', m[1].trim());
  if (RE.gallery.test(q)) return act('open_photo');
  if ((m = q.match(RE.photoOf))) return act('open_photo', m[1].trim());
  if ((m = q.match(RE.detailsOf)) && findTreatment(m[1])) return act('open_service', findTreatment(m[1]).name);
  if ((m = q.match(RE.seeThing))) {
    if (findPhoto(m[1])) return act('open_photo', m[1].trim());
    const treatment = findTreatment(m[1]);
    // Only a treatment's own name opens it: "open the services page" is a move.
    if (treatment && treatment.aliases.includes(normalizeCommand(m[1]).replace(/^(?:the|a|an|your)\s+/, ''))) {
      return act('open_service', treatment.name);
    }
  }
  if ((m = q.match(RE.lookFor)) && findTreatment(m[1])) return act('search_services', m[1].trim());
  return null;
}

/** 'duration' | 'popular' from what someone said to sort by, or null. */
export function sortOrder(text) {
  const q = normalizeCommand(text);
  if (/\b(duration|length|time|how long|shortest|quickest|fastest|minutes|short)\b/.test(q)) return 'duration';
  if (/\b(popular|popularity|featured|most booked|default|recommended)\b/.test(q)) return 'popular';
  return null;
}

const cleanArg = (value) =>
  String(value || '')
    .replace(/[^\p{L}\p{N} &'.:-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);

/**
 * An action from the assistant's page_action tool ({ action, target?, within? }),
 * checked against the list for this role. Null when unknown or missing its
 * target. Staff also get the screen actions (STAFF_PAGE_ACTIONS).
 */
export function actionFromServer(raw, role = 'guest') {
  const action = String(raw?.action || '');
  const known = role === 'admin' ? [...PAGE_ACTIONS, ...STAFF_PAGE_ACTIONS] : PAGE_ACTIONS;
  if (!known.includes(action)) return null;
  const target = cleanArg(raw?.target);
  const within = role === 'admin' ? cleanArg(raw?.within) : '';
  if (NEEDS_TARGET.has(action) && !target) return null;
  if (action === 'sort_services') {
    const order = sortOrder(target);
    return order ? { kind: 'action', action, target: order } : null;
  }
  return { kind: 'action', action, ...(target ? { target } : {}), ...(within ? { within } : {}) };
}

// ---------- Pressing buttons safely ----------

/**
 * Buttons Robi never presses: anything that books, confirms, sends, pays,
 * cancels, deletes, saves, approves or signs out. Those take the person's own tap.
 */
export const RISKY_LABEL_RE =
  /\b(confirm\w*|submit\w*|send\w*|delete\w*|remove\w*|cancel\w*|pay|paying|payment|purchase|buy|checkout|log ?out|logout|sign ?out|signout|save\w*|update\w*|approve\w*|reject\w*|decline\w*|reschedule\w*|resend|reset|book (?:now|it|this|that)|place order|deactivate|unsubscribe)\b/;

/**
 * On the staff pages, also every button that changes the clinic's records
 * by itself (Complete, Mark as replied, Retry, Apply movement, Undo…).
 */
export const STAFF_RISKY_LABEL_RE =
  /\b(complete\w*|mark\w*|retry\w*|apply\w*|undo|print\w*|add to|record\w*|restore\w*|archive\w*|refund\w*|void\w*|dispense\w*|deduct\w*|receive\w*|check ?in|check ?out|no ?show|discharge\w*|assign\w*|merge\w*|import\w*|upload\w*)\b/;

const CLICKABLE = 'a[href], button, [role="button"], [role="tab"], [role="link"], [role="menuitem"], summary';

const cleanLabel = (text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80);

/** What a button or link says (its accessible name). */
export function controlLabel(el) {
  if (!el) return '';
  const lines = el.querySelectorAll?.('.scroll-line');
  const text = lines?.length ? [...lines].map((line) => line.textContent).join(' ') : el.innerText || el.textContent;
  return cleanLabel(
    String(el.getAttribute?.('aria-label') || text || el.getAttribute?.('title') || el.value || '').replace(
      /\s*\(opens in a new (?:tab|window)\)/i,
      ''
    )
  );
}

/**
 * Why Robi won't press this, or '' when it is safe: a form's submit button,
 * a risky label, or a link that leaves the website (another site, a call, an email).
 * `staff`: on the staff pages, also anything that changes the clinic's
 * records and any button inside a window (those are forms to fill in).
 */
const submitsForm = (el) =>
  el.matches?.('button[type="submit"], input[type="submit"]') ||
  (el.tagName === 'BUTTON' && !el.getAttribute('type') && !!el.closest?.('form'));

/** A staff button that changes the clinic's records by itself (Complete, Confirm, Save, Remove…). */
export function changesRecords(el) {
  const words = normalizeCommand(controlLabel(el));
  return submitsForm(el) || RISKY_LABEL_RE.test(words) || STAFF_RISKY_LABEL_RE.test(words);
}

/**
 * On the staff pages: true when Robi asks before pressing this (it changes
 * the clinic's records, or it sits inside a window, where buttons save forms).
 * Closing a window never needs asking.
 */
export function needsStaffConsent(el) {
  if (changesRecords(el)) return true;
  return Boolean(el.closest?.(WINDOW)) && !/^close\b/.test(normalizeCommand(controlLabel(el)));
}

/** A window on the page: a <dialog>, or a slide-over marked as one. */
const WINDOW = 'dialog, [role="dialog"][aria-modal="true"]';

/**
 * The page's own "Are you sure?" window: its one button that goes ahead
 * (Confirm, Remove, Save…), when it has no fields to fill in. Null otherwise.
 */
function goAheadButtonIn(dialog, exclude) {
  const fields = [...dialog.querySelectorAll('input:not([type="hidden"]), select')].filter((f) => isShown(f, exclude));
  if (fields.length) return null;
  const buttons = [...dialog.querySelectorAll('button')].filter(
    (b) => shownControl(b, exclude) && changesRecords(b) && !/^(?:cancel|close|back|no|keep|go back)\b/.test(normalizeCommand(controlLabel(b)))
  );
  return buttons.length === 1 ? buttons[0] : null;
}

/**
 * What the page's own "Are you sure?" window asks, said by Robi before he asks
 * to press its button: "The screen asks: Mark Juan Cruz as no-show? This records
 * the missed visit in the schedule history."
 */
function windowQuestion(dialog, exclude) {
  const title = dialogTitle(dialog);
  const message = [...dialog.querySelectorAll('p')]
    .filter((p) => isShown(p, exclude) && !p.closest('label'))
    .map(textOf)
    .filter(Boolean)
    .join(' ')
    .slice(0, 200);
  const said = [title && `${title}${/[.?!]$/.test(title) ? '' : '.'}`, message].filter(Boolean).join(' ');
  return said ? `The screen asks: ${said}` : '';
}

export function clickRefusal(
  el,
  { origin = typeof location !== 'undefined' ? location.origin : '', staff = false, consented = false } = {}
) {
  const label = controlLabel(el);
  const name = label ? `“${label}”` : 'that';
  const submits = submitsForm(el);
  const words = normalizeCommand(label);
  // The admin said yes to pressing it: only a link that leaves the website is still refused.
  if (!consented) {
    if (staff && (submits || RISKY_LABEL_RE.test(words) || STAFF_RISKY_LABEL_RE.test(words))) {
      return `I can’t press ${name} without your go-ahead: it changes the clinic’s records. Ask me to press it, and I’ll check with you first.`;
    }
    if (staff && el.closest?.('dialog')) {
      return `I won’t press ${name} inside this window without your go-ahead. Ask me to press it, and I’ll check with you first.`;
    }
  }
  if (!staff && (submits || RISKY_LABEL_RE.test(words))) {
    return `I can’t press ${name} for you. Anything that books, confirms, sends, pays, cancels or signs out needs your own tap.`;
  }
  if (el.tagName === 'A') {
    let url = null;
    try {
      url = new URL(el.href);
    } catch {
      url = null;
    }
    if (!url || !/^https?:$/.test(url.protocol) || (origin && url.origin !== origin) || el.target === '_blank') {
      return `I can’t open ${name} for you: it leaves the DentaCare website. You can tap it yourself.`;
    }
  }
  return '';
}

/**
 * The button or link on screen with this label: an exact match first, then
 * one whose label has every word asked for, preferring what is in view.
 * Only inside the window on top when one is open (the page behind can't be used).
 */
export function findClickable(label, { doc = document, win = window, exclude = null } = {}) {
  const want = normalizeCommand(label).replace(/^(?:the|a|an)\s+/, '');
  if (!want) return null;
  const root = openDialogEl(doc, exclude) || doc.body;
  const wantWords = want.split(' ');
  const viewport = win?.innerHeight || 800;
  let best = null;
  for (const el of root.querySelectorAll(CLICKABLE)) {
    if (!isShown(el, exclude) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    const have = normalizeCommand(controlLabel(el));
    if (!have) continue;
    const score = have === want ? 3 : have.startsWith(`${want} `) || have.endsWith(` ${want}`) ? 2 : wantWords.every((w) => ` ${have} `.includes(` ${w} `)) ? 1 : 0;
    if (!score) continue;
    const rect = el.getBoundingClientRect();
    const inView = rect.bottom > 0 && rect.top < viewport;
    const rank = score * 2 + (inView ? 1 : 0);
    if (!best || rank > best.rank) best = { el, rank };
  }
  return best?.el || null;
}

// ---------- Doing it ----------

/** The window open on top of the page (not Robi's own panel), or null. */
export function openDialogEl(doc = document, exclude = null) {
  return topWindow(doc, exclude);
}

/** Closes a window: a <dialog> directly, a slide-over with its own close button (or Escape). */
function closeWindow(win, doc) {
  if (typeof win.close === 'function' && win.tagName === 'DIALOG') {
    win.close();
    return;
  }
  const button = [...win.querySelectorAll('button')].find((b) => /^close\b/.test(normalizeCommand(controlLabel(b))));
  if (button) button.click();
  else doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls until `find()` returns something (the page may still be loading its data). */
async function waitFor(find, timeoutMs) {
  const until = Date.now() + timeoutMs;
  let found = find();
  while (!found && Date.now() < until) {
    await wait(120);
    found = find();
  }
  return found;
}

const firstSentence = (text, max = 220) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const m = clean.match(/^.+?[.!?](?=\s|$)/);
  return (m ? m[0] : clean).slice(0, max);
};

const listOf = (items) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] || '';

/**
 * An element's words. Headings and paragraphs revealed line by line are split
 * into one span per line with no space between them ("Jagger" | "M. Casalme"),
 * so lines are joined with a space; a hidden card has no rendered text at all.
 */
const textOf = (el) => {
  if (!el) return '';
  const lines = el.querySelectorAll?.('.scroll-line');
  const raw = lines?.length ? [...lines].map((line) => line.textContent).join(' ') : el.innerText || el.textContent || '';
  return String(raw).replace(/\s+/g, ' ').trim();
};

const GENERIC_WORDS = new Set(['and', 'dental', 'treatment', 'teeth', 'tooth', 'care', 'the']);

/** The page's "View details" plate for a treatment (by its title), or null. */
function serviceButton(doc, exclude, target) {
  const buttons = [...doc.querySelectorAll('.media[data-title]')].filter((b) => !(exclude && exclude.contains(b)));
  const treatment = findTreatment(target);
  const want = normalizeCommand(treatment?.name || target);
  const exact = buttons.find((b) => normalizeCommand(b.dataset.title) === want);
  if (exact) return exact;
  const keys = [...new Set([...(treatment?.aliases || []), ...want.split(' ')])].filter(
    (w) => w.length >= 4 && !GENERIC_WORDS.has(w)
  );
  return buttons.find((b) => keys.some((k) => aliasHit(normalizeCommand(b.dataset.title), k))) || null;
}

/** What Robi says about the window that just opened. */
export function describeDialog(dialog) {
  if (!dialog) return '';
  if (dialog.id === 'serviceModal') {
    const title = textOf(dialog.querySelector('#modalTitle'));
    const purpose = textOf(dialog.querySelector('.modal-detail--purpose p')) || textOf(dialog.querySelector('#modalDesc'));
    return `Here are the details for ${title || 'that treatment'}.${purpose ? ` ${firstSentence(purpose)}` : ''}`;
  }
  if (dialog.id === 'galleryLightbox') {
    const caption = textOf(dialog.querySelector('#lightboxCaption'));
    const counter = textOf(dialog.querySelector('#lightboxCounter')).replace(/\s*\/\s*/, ' of ');
    return `Showing the ${caption ? caption.charAt(0).toLowerCase() + caption.slice(1) : 'clinic'} photo${counter ? ` (${counter})` : ''}.`;
  }
  const title = dialogTitle(dialog);
  // A form: Robi never fills it in or presses its buttons.
  const form = [...dialog.querySelectorAll('input:not([type="hidden"]), select, textarea')].some((f) => f.getClientRects().length);
  if (form) return title ? `“${title}” is open for you to fill in.` : 'It’s open for you to fill in.';
  return title ? `“${title}” is open.` : 'It’s open.';
}

function scrollIntoView(el, behavior, block = 'start') {
  el?.scrollIntoView?.({ block, behavior });
}

function setField(el, value, eventName) {
  el.value = value;
  el.dispatchEvent(new Event(eventName, { bubbles: true }));
}

const visibleServiceTitles = (doc, root) =>
  [...(root || doc).querySelectorAll('.media[data-title]')]
    .filter((b) => b.getClientRects().length > 0)
    .map((b) => b.dataset.title);

/** Words of an FAQ question, with endings dropped ("payments" ~ "pay"). */
const FAQ_STOP = new Set(
  'a an the and or of for on in to with about is are do does did can could i my me you your our we it this that there any how what when where which who why should will would question faq answer'.split(' ')
);
const faqWords = (text) =>
  normalizeCommand(text)
    .split(' ')
    .filter((w) => w.length >= 3 && !FAQ_STOP.has(w))
    .map((w) => w.replace(/(?:ments?|ings?|ed|es|s)$/, ''))
    .filter((w) => w.length >= 3);

function findFaq(doc, exclude, target) {
  const want = faqWords(target);
  if (!want.length) return null;
  const root = doc.querySelector('main') || doc.body;
  let best = null;
  for (const item of root.querySelectorAll('details')) {
    const summary = item.querySelector('summary');
    if (!summary || (exclude && exclude.contains(item))) continue;
    const have = new Set(faqWords(textOf(summary)));
    const score = want.filter((w) => have.has(w)).length;
    if (score && (!best || score > best.score)) best = { item, score };
  }
  return best && best.score >= Math.min(2, want.length) ? best.item : null;
}

// ---------- The staff pages: using what is on the screen ----------

/** A row of a list or table: the thing a row's own buttons act on. */
const ROW_CONTAINER = 'tr, li, article, [role="row"], .x-card';
/** Moves between dashboard views: the navigator's job ("go to stock"), so a guess never presses them. */
const NAV_CONTROL = '.desk-link, [data-view], [data-go]';
/** A word that only says how to press it ("the", "button"). */
const LEAD_VERB_RE =
  /^(?:open(?: up)?|show(?: me)?|view|see|display|pull up|bring up|check|expand|use|do|go to|let me see|i want to see)\s+(?:the\s+|my\s+|this\s+)?/;
const ROW_STOP = new Set(['the', 'a', 'an', 'row', 'one', 'entry', 'line', 'for', 'of', 'on', 'in', 'at', 'from', 'with']);

/** Robi's own launcher and "Ask Robi" buttons: never something to press for the person. */
const ROBI_OWN = '.dq-fab, [data-robi-open], [data-robi-trigger]';

const shownControl = (el, exclude) =>
  isShown(el, exclude) && !el.disabled && el.getAttribute('aria-disabled') !== 'true' && !el.closest(ROBI_OWN);

// ---------- Switches shown as a row of buttons (Period: Days · Weeks · Months · Years) ----------

/** A switch's button: in a button group or tab list, or one that says whether it is on. */
const isToggle = (el) =>
  el.hasAttribute('aria-pressed') || el.getAttribute('role') === 'tab' || Boolean(el.closest('[role="group"], [role="tablist"], .range-tabs'));

const TOGGLE_WORDS = {
  daily: 'day',
  weekly: 'week',
  monthly: 'month',
  yearly: 'year',
  annual: 'year',
  annually: 'year',
  bar: 'bars',
  line: 'area',
  lines: 'area',
};

/**
 * The words that name a switch's setting, normalised: "weekly view" -> "week",
 * "a bar chart" -> "bars", "Months" -> "month". Plain data, so it is tested.
 */
export function toggleWant(text) {
  const words = normalizeCommand(text)
    .split(' ')
    .filter((w) => w && !/^(?:the|a|an|by|per|in|as|to|view|mode|chart|charts|graph|graphs|period|style|format)$/.test(w))
    .map((w) => TOGGLE_WORDS[w] || w);
  return words.map((w) => (w.length > 3 && w.endsWith('s') && w !== 'bars' ? w.slice(0, -1) : w)).join(' ');
}

/** The name of the group a switch is in ("Period", "Show as"). */
function toggleGroupName(el) {
  const group = el.closest('[role="group"], [role="tablist"], .range-tabs');
  const labelledBy = group?.getAttribute('aria-labelledby');
  const label = labelledBy ? group.ownerDocument.getElementById(labelledBy.split(/\s+/)[0]) : null;
  return cleanLabel(label?.textContent || group?.getAttribute('aria-label') || '');
}

/** The switch button the words name, or null (two groups with the same setting need saying which). */
function findToggle(controls, text, within = '') {
  const want = toggleWant(text);
  if (!want) return null;
  const hits = controls.filter((el) => isToggle(el) && toggleWant(shownLabel(el)) === want);
  const named = within ? hits.filter((el) => normalizeCommand(toggleGroupName(el)).includes(normalizeCommand(within))) : [];
  const pool = named.length ? named : hits;
  return pool.length === 1 ? pool[0] : null;
}

/** The buttons and links Robi can see: inside the window on top when one is open. */
function visibleControls(doc, exclude) {
  const root = openDialogEl(doc, exclude) || doc.body;
  return [...root.querySelectorAll(CLICKABLE)].filter((el) => shownControl(el, exclude));
}

/** 3: the same label, 2: it starts or ends the label, 1: every word is in it, 0: no. */
function labelScore(have, want) {
  if (!have || !want) return 0;
  if (have === want) return 3;
  if (have.startsWith(`${want} `) || have.endsWith(` ${want}`)) return 2;
  return want.split(' ').every((w) => ` ${have} `.includes(` ${w} `)) ? 1 : 0;
}

const labelOf = (el) => normalizeCommand(controlLabel(el));
/** What a button says on screen ("Adjust"), even when its accessible name says more. */
const shownLabel = (el) => cleanLabel(el.innerText || el.textContent) || controlLabel(el);

/** Every word asked for is in the row ("lido" for Lidocaine, "marias" for Maria). */
function rowMatches(rowText, words) {
  const have = normalizeCommand(rowText).split(' ');
  return (
    words.length > 0 &&
    words.every((w) =>
      have.some((h) => h === w || (w.length >= 3 && h.startsWith(w)) || (w.length > 3 && w.endsWith('s') && h === w.slice(0, -1)))
    )
  );
}

/** A row's name: its main cell ("Maria Santos"), else its heading, else its first cell with words. */
function rowName(row) {
  for (const selector of ['.cell-main', '.visit-name', 'strong', 'h3', 'th', 'td']) {
    for (const el of row?.querySelectorAll?.(selector) || []) {
      const text = cleanLabel(textOf(el));
      if (text) return text.slice(0, 40);
    }
  }
  return cleanLabel(textOf(row)).slice(0, 40);
}

/**
 * The control labelled `label` in the one row that `rowText` names.
 * { el, row }, { ambiguous: rows } when several rows fit, or null.
 */
function findInRows(controls, label, rowText, minScore = 1) {
  const words = normalizeCommand(rowText)
    .split(' ')
    .filter((w) => w && !ROW_STOP.has(w));
  // "the adjust button" is the Adjust button.
  const want = normalizeCommand(label)
    .replace(/^(?:the|a|an)\s+/, '')
    .replace(/\s+(?:button|link|tab|icon)$/, '');
  if (!words.length || !want) return null;
  const hits = [];
  for (const el of controls) {
    const row = el.closest(ROW_CONTAINER);
    if (!row) continue;
    const score = Math.max(labelScore(labelOf(el), want), labelScore(normalizeCommand(shownLabel(el)), want));
    if (score < minScore || !rowMatches(textOf(row), words)) continue;
    hits.push({ el, row, score });
  }
  if (!hits.length) return null;
  const top = Math.max(...hits.map((h) => h.score));
  const best = hits.filter((h) => h.score === top);
  const rows = [...new Set(best.map((h) => h.row))];
  return rows.length > 1 ? { ambiguous: rows, label: shownLabel(best[0].el) } : { el: best[0].el, row: best[0].row };
}

/** The best control for a whole label; several rows with the same button make it ambiguous. */
function findByLabel(controls, want, minScore, win) {
  const viewport = win?.innerHeight || 800;
  const scored = controls
    .map((el) => ({ el, score: Math.max(labelScore(labelOf(el), want), labelScore(normalizeCommand(shownLabel(el)), want)) }))
    .filter((c) => c.score >= minScore);
  if (!scored.length) return null;
  const top = Math.max(...scored.map((c) => c.score));
  const best = scored.filter((c) => c.score === top);
  const rows = [...new Set(best.map((c) => c.el.closest(ROW_CONTAINER)).filter(Boolean))];
  if (rows.length > 1 && rows.length === best.length) return { ambiguous: rows, label: shownLabel(best[0].el) };
  const inView = best.find((c) => {
    const rect = c.el.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < viewport;
  });
  return { el: (inView || best[0]).el, row: (inView || best[0]).el.closest(ROW_CONTAINER) };
}

/**
 * What a staff member means by a few words about the screen:
 *   "Add stock item"                   the button with that label
 *   "log for lidocaine"                the Log button in Lidocaine's row
 *   "adjust lidocaine", "maria profile" the same, said shorter
 * `loose`: only a clear match (never a guess from some of the words).
 */
function resolveControl(text, controls, { loose = false, win = null } = {}) {
  const want = normalizeCommand(text).replace(/^(?:the|a|an)\s+/, '');
  if (!want) return null;
  const direct = findByLabel(controls, want, 2, win);
  if (direct) return direct;
  for (const m of want.matchAll(/ (?:for|on|of|in|at|from|next to|beside|in the row (?:for|of)) /g)) {
    const found = findInRows(controls, want.slice(0, m.index), want.slice(m.index + m[0].length), loose ? 2 : 1);
    if (found) return found;
  }
  const words = want.split(' ');
  for (let k = Math.min(3, words.length - 1); k >= 1; k--) {
    const labelFirst = findInRows(controls, words.slice(0, k).join(' '), words.slice(k).join(' '), loose ? 2 : 1);
    if (labelFirst) return labelFirst;
    const rowFirst = findInRows(controls, words.slice(-k).join(' '), words.slice(0, -k).join(' '), loose ? 2 : 1);
    if (rowFirst) return rowFirst;
  }
  return loose ? null : findByLabel(controls, want, 1, win);
}

const ambiguityText = (found) => {
  const names = found.ambiguous.map(rowName).filter(Boolean);
  const example = names[0] ? ` Say, for example, “${found.label} for ${names[0]}”.` : '';
  return `There’s a “${found.label}” button on ${found.ambiguous.length} rows. Which one?${example}`;
};

/** A search box or filter menu's own name ("Search stock items", "Status"). */
function fieldName(el) {
  const aria = el.getAttribute?.('aria-label');
  if (aria) return cleanLabel(aria);
  const label = el.labels?.[0] || el.closest?.('label');
  if (label) {
    const words = [...label.childNodes]
      .filter((n) => n !== el && !n.contains?.(el) && !n.matches?.('select, input, textarea'))
      .map((n) => n.textContent)
      .join(' ');
    if (cleanLabel(words)) return cleanLabel(words);
  }
  return cleanLabel(el.getAttribute?.('placeholder') || el.title || '');
}

/** Search boxes and filter menus: never form fields (Robi never fills a form). */
const isFilterField = (el) => !el.closest('dialog, form');

/** The dashboard view a hidden field sits in ('stock'), or ''. */
const viewOf = (el) => (el.closest('.admin-view')?.id || '').replace(/^view-/, '');

const nameFits = (el, within) => !within || rowMatches(`${fieldName(el)} ${el.getAttribute('placeholder') || ''} ${el.id}`, normalizeCommand(within).split(' ').filter((w) => w && !ROW_STOP.has(w)));

/** Words that only say which list ("pending appointments", "low stock items"). */
const LIST_NOUN_RE = /\s+(?:items?|ones|rows?|entries|only|list|appointments?|bills?|visits?|inquiries|patients?|sales|records?)$/;

/**
 * A filter menu's option the words name: on screen first, then (said with
 * its list, "unpaid bills", or the only menu that has it) one on another
 * dashboard view. { select, option, view? } or null.
 */
function findOption(doc, exclude, text, within = '') {
  let want = normalizeCommand(text).replace(/^(?:the|a|an)\s+/, '');
  let noun = '';
  const m = want.match(LIST_NOUN_RE);
  if (m && want.length > m[0].length) {
    noun = m[0].trim();
    want = want.slice(0, -m[0].length).trim();
  }
  if (!want) return null;
  const nounView = noun ? STAFF_VIEWS.find((v) => v.aliases.includes(noun) || v.aliases.includes(`${noun}s`))?.key || '' : '';
  const score = (opt) => {
    const have = normalizeCommand(opt.textContent);
    return have === want ? 3 : have.startsWith(`${want} `) ? 2 : 0;
  };
  // The best option, when only one menu has it (two menus with "Unpaid" need saying which).
  const pick = (selects, minScore) => {
    const hits = [];
    for (const select of selects) {
      for (const option of select.options) {
        const s = score(option);
        if (s >= minScore) hits.push({ select, option, s });
      }
    }
    if (!hits.length) return null;
    const top = Math.max(...hits.map((h) => h.s));
    const best = hits.filter((h) => h.s === top);
    return new Set(best.map((h) => h.select)).size === 1 ? best[0] : null;
  };
  const all = [...doc.querySelectorAll('select')].filter((s) => !s.disabled && isFilterField(s) && !(exclude && exclude.contains(s)));
  const fits = (s) => nameFits(s, within);
  const shown = all.filter((s) => isShown(s, exclude) && fits(s) && (!nounView || !viewOf(s) || viewOf(s) === nounView));
  const here = pick(shown, 2);
  if (here) return here;
  // Not on screen: a menu on another dashboard view, when only one has it.
  const elsewhere = all.filter((s) => !isShown(s, exclude) && viewOf(s) && fits(s) && (!nounView || viewOf(s) === nounView));
  const there = pick(elsewhere, 3);
  return there ? { ...there, view: viewOf(there.select) } : null;
}

/** The rows a list shows now, in a sentence ("3 on the list: Lidocaine, Gloves and Masks."). */
function listSummary(from, exclude) {
  let node = from;
  while (node && node.tagName !== 'BODY') {
    const rows = [...node.querySelectorAll('tbody tr, li.visit, .x-card')].filter(
      (r) => isShown(r, exclude) && !r.querySelector('.empty-line') && !r.classList.contains('empty-line')
    );
    const empty = [...node.querySelectorAll('.empty-line, .x-empty')].find((e) => isShown(e, exclude));
    if (rows.length) {
      const names = rows.map(rowName).filter(Boolean);
      const first = names.slice(0, 5);
      return rows.length > 5
        ? `${rows.length} on the list, starting with ${listOf(first)}.`
        : `${rows.length} on the list: ${listOf(first)}.`;
    }
    if (empty) return textOf(empty);
    node = node.parentElement;
  }
  return '';
}

/** The menu a button just opened ("More actions for Maria"): its choices, in a sentence. */
function openedMenuText(el, exclude) {
  if (el.getAttribute('aria-expanded') !== 'true' && !el.closest('details[open]')) return '';
  const host = el.closest('details') || el.parentElement;
  const items = [...(host?.querySelectorAll(CLICKABLE) || [])]
    .filter((item) => item !== el && shownControl(item, exclude))
    .map(shownLabel)
    .filter(Boolean);
  return items.length ? `The menu is open: ${listOf(items.slice(0, 8))}.` : '';
}

/**
 * The controls on screen, for the assistant's page context: what Robi can
 * see and press. One line, short ("Add stock item · Adjust (7 rows) · menu Show: …").
 * `whole`: every control on the view, scrolled into sight or not (the staff pages).
 */
export function describeControls({ doc = document, win = window, exclude = null, maxChars, whole = false } = {}) {
  const limit = maxChars ?? (whole ? 1200 : 480);
  const viewport = win?.innerHeight || 800;
  const inView = (el) => {
    if (whole) return true;
    const rect = el.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < viewport;
  };
  const counts = new Map();
  for (const el of visibleControls(doc, exclude)) {
    if (el.closest('nav') || !inView(el)) continue;
    const label = shownLabel(el);
    if (!label || label.length > 40) continue;
    const seen = counts.get(label) || { n: 0, inRows: true };
    counts.set(label, { n: seen.n + 1, inRows: seen.inRows && Boolean(el.closest(ROW_CONTAINER)) });
  }
  // A button on every row ("Adjust (4 rows)") is pressed with the row it is on.
  const parts = [...counts].map(([label, { n, inRows }]) => (n > 1 ? `${label} (${inRows ? `${n} rows` : `×${n}`})` : label));
  const root = openDialogEl(doc, exclude) || doc.body;
  for (const select of root.querySelectorAll('select')) {
    if (!isShown(select, exclude) || !isFilterField(select)) continue;
    const options = [...select.options].map((o) => cleanLabel(o.textContent) + (o.selected ? ' (now)' : ''));
    parts.push(`menu ${fieldName(select) || 'filter'}: ${options.join(', ')}`);
  }
  for (const box of root.querySelectorAll('input[type="search"]')) {
    if (!isShown(box, exclude) || !isFilterField(box)) continue;
    parts.push(`search box "${fieldName(box)}"${box.value ? ` (has "${cleanLabel(box.value).slice(0, 30)}")` : ''}`);
  }
  return parts.join(' · ').slice(0, limit);
}

/**
 * Carries out an action on this page. Resolves to one of:
 *   { ok, text, dialog? }        done (or refused) here; `text` is what Robi says;
 *                                `dialog` is a window it opened
 *   { move: { page } }           it belongs on another page: go there, then run it again
 *   { follow: { href, label } }  a link to another page of the site was pressed
 *   null                         not done: a loose guess (action.loose) the screen
 *                                didn't bear out, so the words go on to the assistant
 * env: { doc, win, exclude, behavior, pageKey, arrived, getDentists, staff, showView }
 *   arrived: true right after moving here for it (never move again)
 *   getDentists(): resolves to the clinic's dentists, for names
 *   staff: a signed-in admin on a staff page (the screen actions, and their limits)
 *   showView(key): switches the dashboard view (a menu or search box on another view)
 */
export async function runSiteAction(action, env = {}) {
  const {
    doc = document,
    win = window,
    exclude = null,
    behavior = 'smooth',
    pageKey = null,
    arrived = false,
    getDentists = async () => [],
    staff = false,
    showView = null,
  } = env;
  const target = String(action?.target || '');
  const loose = Boolean(action?.loose);
  const done = (text, extra = {}) => ({ ok: true, text, ...extra });
  const fail = (text) => ({ ok: false, text });
  const moveTo = (page) => (arrived || pageKey === page ? null : { move: { page } });

  /**
   * Presses a control Robi found on the screen (never a refused one) and says
   * what happened. On the staff pages a button that changes the clinic's
   * records, or one inside a window, is not pressed yet: Robi says what he
   * will press and asks first ({ confirm }), and presses it on the admin's yes.
   */
  async function press(el, row = null, { consented = false } = {}) {
    const label = shownLabel(el);
    const where = row ? rowName(row) : '';
    if (staff && !consented && needsStaffConsent(el)) {
      const named = where && !normalizeCommand(label).includes(normalizeCommand(where)) ? ` for ${where}` : '';
      const box = el.closest(WINDOW) || null;
      const inWindow = box && dialogTitle(box) ? ` in the “${dialogTitle(box)}” window` : '';
      const why = changesRecords(el) ? ' That changes the clinic’s records.' : '';
      return done(`I’ll press “${label}”${named}${inWindow}.${why} Shall I go ahead?`, {
        declined: `Okay, I didn’t press “${label}”.`,
        confirm: async () => {
          // The screen may have moved on since the question.
          if (!el.isConnected || !isShown(el, exclude) || el.disabled) {
            return fail(`“${label}” isn’t on your screen any more, so I didn’t press anything.`);
          }
          return press(el, row, { consented: true });
        },
      });
    }
    const refusal = clickRefusal(el, { origin: win.location?.origin || '', staff, consented });
    if (refusal) return loose ? null : fail(refusal);
    if (el.tagName === 'A') {
      const url = new URL(el.href);
      const samePage = url.pathname === win.location?.pathname && url.search === win.location?.search;
      if (!samePage) return { follow: { href: url.href, label } };
    }
    const before = openDialogEl(doc, exclude);
    scrollIntoView(el, behavior, 'center');
    el.click();
    const dialog = await waitFor(() => {
      const now = openDialogEl(doc, exclude);
      return now && now !== before ? now : null;
    }, 500);
    if (dialog && staff) {
      // The page asks "Are you sure?" itself: Robi reads it out and asks before pressing its button.
      const next = goAheadButtonIn(dialog, exclude);
      if (next) {
        const ask = await press(next);
        if (ask?.confirm) {
          const asks = windowQuestion(dialog, exclude);
          const button = shownLabel(next);
          return {
            ...ask,
            dialog,
            text: `${asks ? `${asks} ` : ''}Shall I press “${button}”?`,
            declined: `Okay, I didn’t press “${button}”, and I’ve closed the window.`,
            onDecline: () => closeWindow(dialog, doc),
          };
        }
      }
    }
    if (dialog) return done(describeDialog(dialog), { dialog });
    const named = where && !normalizeCommand(label).includes(normalizeCommand(where)) ? ` for ${where}` : '';
    const menu = openedMenuText(el, exclude);
    return done(`Done. I pressed “${label}”${named}.${menu ? ` ${menu}` : ''}`);
  }

  /**
   * Turns a switch to one setting ("Weeks") and says what the view shows now,
   * from the view's own note ("Showing November 2 to November 29…").
   */
  async function switchToggle(el) {
    const label = shownLabel(el);
    const group = toggleGroupName(el);
    // "Period is now “Weeks”", but "Charts now show as “Bars”" for a "Show as" switch.
    const showAs = /\bas:?$/i.test(group);
    const is = (now) => (showAs ? `Charts ${now ? 'now show' : 'already show'} as` : `${group.replace(/:$/, '') || 'It'} is ${now ? 'now' : 'already set to'}`);
    if (el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true') {
      return done(`${is(false)} “${label}”.`);
    }
    scrollIntoView(el, behavior, 'center');
    el.click();
    await wait(250);
    const note = textOf(el.closest('.admin-view')?.querySelector('.view-note'));
    return done(`Done. ${is(true)} “${label}”.${note ? ` ${note}` : ''}`);
  }

  /** The search box a staff member means: named, else the one on this view, else the top bar's. */
  async function searchBox(within) {
    const boxes = [...doc.querySelectorAll('input[type="search"]')].filter(
      (b) => !b.disabled && isFilterField(b) && !(exclude && exclude.contains(b))
    );
    const shown = boxes.filter((b) => isShown(b, exclude));
    if (within) {
      const named = shown.find((b) => nameFits(b, within));
      if (named) return named;
      const elsewhere = boxes.find((b) => !isShown(b, exclude) && viewOf(b) && nameFits(b, within));
      if (elsewhere && typeof showView === 'function') {
        showView(viewOf(elsewhere));
        await wait(200);
        if (isShown(elsewhere, exclude)) return elsewhere;
      }
    }
    return shown.find((b) => !b.closest('header')) || shown[0] || null;
  }

  switch (action?.action) {
    case 'close': {
      const dialog = openDialogEl(doc, exclude);
      if (!dialog) return fail('There’s nothing open to close.');
      const title = dialogTitle(dialog);
      const name =
        dialog.id === 'galleryLightbox'
          ? 'the photo viewer'
          : dialog.id === 'serviceModal'
            ? 'the treatment details'
            : title
              ? `“${title}”`
              : 'that window';
      closeWindow(dialog, doc);
      return done(`I’ve closed ${name}.`);
    }

    case 'next_photo':
    case 'previous_photo': {
      const dialog = openDialogEl(doc, exclude);
      if (dialog?.id !== 'galleryLightbox') return fail('There’s no photo open right now.');
      doc.getElementById(action.action === 'next_photo' ? 'lightboxNext' : 'lightboxPrev')?.click();
      return done(describeDialog(dialog));
    }

    case 'open_service': {
      let button = serviceButton(doc, exclude, target);
      // The Services page fills its list from the clinic's data: a moment after arriving.
      if (!button && pageKey === 'services') {
        const search = doc.getElementById('serviceSearch');
        if (search?.value) setField(search, '', 'input');
        button = await waitFor(() => serviceButton(doc, exclude, target), arrived ? 4000 : 1500);
      }
      if (!button) {
        return moveTo('services') || fail(`I couldn’t find “${findTreatment(target)?.name || target}” among our treatments.`);
      }
      if (!doc.getElementById('serviceModal')) return moveTo('services') || fail('Treatment details aren’t available on this page.');
      button.click();
      const dialog = await waitFor(() => (doc.getElementById('serviceModal')?.open ? doc.getElementById('serviceModal') : null), 800);
      if (!dialog) return fail(`I couldn’t open the details for ${button.dataset.title}.`);
      return done(describeDialog(dialog), { dialog });
    }

    case 'show_dentists': {
      if (pageKey === 'home' && doc.getElementById('specialists')) {
        scrollIntoView(doc.getElementById('specialists'), behavior);
        const names = [...doc.querySelectorAll('#specialistTabs .spec-pick-name')].map(textOf).filter(Boolean);
        return done(names.length ? `Here are our dentists: ${listOf(names)}. Tap one to see their days and hours.` : 'Here are our dentists.');
      }
      if (pageKey !== 'about') return moveTo('about') || fail('I couldn’t find the dentists on this page.');
      const team = doc.getElementById('team');
      if (!team) return fail('I couldn’t find the dentists on this page.');
      scrollIntoView(team, behavior);
      const names = (await waitFor(() => {
        const found = [...doc.querySelectorAll('#teamGrid .dentist h3')].map(textOf).filter(Boolean);
        return found.length ? found : null;
      }, arrived ? 3000 : 800)) || [];
      return done(names.length ? `Here are our dentists: ${listOf(names)}.` : 'Here are our dentists.');
    }

    case 'show_dentist': {
      const dentists = await getDentists().catch(() => []);
      const known = dentists.length ? findDentistsByName(dentists, target) : [];
      if (dentists.length && !known.length) return fail(unknownDentistReply(dentists.map((d) => dentistName(d.full_name))));
      if (known.length > 1) return fail(`Did you mean ${known.map((d) => dentistName(d.full_name)).join(' or ')}?`);
      const surname = dentistSurname(known[0]?.full_name || target.replace(/^(?:dr|dra|doctor)\.?\s+/i, ''));

      if (pageKey === 'home' && doc.getElementById('specialistTabs')) {
        const picks = [...doc.querySelectorAll('#specialistTabs .spec-pick')].map((el) => ({
          el,
          full_name: textOf(el.querySelector('.spec-pick-name')),
        }));
        const hit = findDentistsByName(picks, surname)[0];
        if (hit) {
          scrollIntoView(doc.getElementById('specialists'), behavior);
          hit.el.click();
          // The card swaps its words a moment after the tap.
          await wait(280);
          const name = textOf(doc.getElementById('specName')) || hit.full_name;
          const role = textOf(hit.el.querySelector('.spec-pick-role'));
          const bio = firstSentence(textOf(doc.getElementById('specBio')));
          return done(`Here’s ${name}${role ? `, ${role}` : ''}.${bio ? ` ${bio}` : ''}`);
        }
      }
      if (pageKey !== 'about') return moveTo('about') || fail(`I couldn’t find ${known[0] ? dentistName(known[0].full_name) : target} on this page.`);

      const cards = (await waitFor(() => {
        const found = [...doc.querySelectorAll('#teamGrid .dentist')];
        return found.length ? found : null;
      }, arrived ? 3000 : 800)) || [];
      const people = cards.map((el, index) => ({ el, index, full_name: textOf(el.querySelector('h3')) }));
      const hit = findDentistsByName(people, surname)[0];
      if (!hit) return fail(`I couldn’t find ${known[0] ? dentistName(known[0].full_name) : target} on this page.`);
      const rail = doc.getElementById('teamRail');
      const step = rail && !rail.hidden ? rail.querySelectorAll('.team-rail-step')[hit.index] : null;
      // Wide screens step through the dentists as the page scrolls: jump to theirs.
      if (step) step.click();
      else scrollIntoView(hit.el, behavior, 'center');
      const role = textOf(hit.el.querySelector('.dentist-tags .badge'));
      const bio = firstSentence(textOf(hit.el.querySelector('.dentist-bio')));
      return done(`Here’s ${hit.full_name}${role ? `, ${role}` : ''}.${bio ? ` ${bio}` : ''}`);
    }

    case 'show_services': {
      if (pageKey === 'home' && doc.getElementById('services')) {
        scrollIntoView(doc.getElementById('services'), behavior);
        const titles = visibleServiceTitles(doc, doc.getElementById('homeServiceGrid'));
        return done(
          titles.length
            ? `Here are some of our treatments: ${listOf(titles)}. Say “open” and a treatment to see its details.`
            : 'Here are our treatments.'
        );
      }
      if (pageKey !== 'services') return moveTo('services') || fail('I couldn’t find the treatments on this page.');
      const search = doc.getElementById('serviceSearch');
      if (search?.value) setField(search, '', 'input');
      scrollIntoView(doc.getElementById('servicesGrid'), behavior);
      const titles = visibleServiceTitles(doc, doc.getElementById('servicesGrid'));
      return done(titles.length ? `Here are all ${titles.length} treatments: ${listOf(titles)}.` : 'Here are our treatments.');
    }

    case 'clear_search':
      if (staff) {
        const what = normalizeCommand(target);
        const changed = [];
        if (what !== 'filters') {
          for (const box of doc.querySelectorAll('input[type="search"]')) {
            if (box.value && isFilterField(box) && isShown(box, exclude) && !box.closest('header')) {
              setField(box, '', 'input');
              changed.push(box);
            }
          }
        }
        if (what === 'filters' || what === 'all') {
          for (const select of doc.querySelectorAll('select')) {
            if (select.selectedIndex > 0 && isFilterField(select) && isShown(select, exclude)) {
              setField(select, select.options[0].value, 'change');
              changed.push(select);
            }
          }
        }
        if (!changed.length) return done(what === 'filters' ? 'No filters are set here.' : 'There’s no search to clear here.');
        await wait(150);
        const summary = listSummary(changed[0], exclude);
        return done(`Cleared.${summary ? ` ${summary}` : ''}`);
      }
    // falls through: the Services page's search
    case 'search_services': {
      if (pageKey !== 'services') {
        if (action.action === 'clear_search') return fail('There’s no search to clear on this page.');
        return moveTo('services') || fail('The treatment search is on the Services page.');
      }
      const search = doc.getElementById('serviceSearch');
      if (!search) return fail('I couldn’t find the treatment search on this page.');
      const words = action.action === 'clear_search' ? '' : findTreatment(target)?.search || normalizeCommand(target).slice(0, 40);
      setField(search, words, 'input');
      scrollIntoView(search.closest('section, form, div') || search, behavior, 'center');
      const titles = visibleServiceTitles(doc, doc.getElementById('servicesGrid'));
      if (!words) return done(`Search cleared. Showing all ${titles.length} treatments.`);
      return done(
        titles.length
          ? `Showing ${titles.length === 1 ? 'the treatment' : `${titles.length} treatments`} matching “${words}”: ${listOf(titles)}.`
          : `No treatments match “${words}”. Say “clear the search” to see them all.`
      );
    }

    case 'sort_services': {
      const order = sortOrder(target);
      if (!order) return fail('I can sort the treatments by popularity or by duration.');
      if (pageKey !== 'services') return moveTo('services') || fail('Sorting is on the Services page.');
      const select = doc.getElementById('serviceSort');
      if (!select) return fail('I couldn’t find the sort menu on this page.');
      setField(select, order === 'duration' ? 'duration-asc' : 'popular', 'change');
      const titles = visibleServiceTitles(doc, doc.getElementById('servicesGrid'));
      return done(
        order === 'duration'
          ? `Sorted by duration, shortest first${titles[0] ? `: ${titles[0]} comes first` : ''}.`
          : 'Sorted by popularity.'
      );
    }

    case 'open_photo': {
      if (pageKey !== 'about') return moveTo('about') || fail('The clinic photos are on the About page.');
      const triggers = [...doc.querySelectorAll('.gallery-trigger')];
      if (!triggers.length) return fail('I couldn’t find the clinic photos on this page.');
      const photo = target ? findPhoto(target) : null;
      if (target && !photo) {
        return fail(`I don’t have a photo of “${target}”. There are photos of the ${listOf(PHOTOS.map((p) => p.caption.toLowerCase()))}.`);
      }
      const trigger = (photo && triggers.find((t) => normalizeCommand(t.dataset.caption) === normalizeCommand(photo.caption))) || triggers[0];
      trigger.click();
      const dialog = await waitFor(() => (doc.getElementById('galleryLightbox')?.open ? doc.getElementById('galleryLightbox') : null), 800);
      if (!dialog) return fail('I couldn’t open the photo viewer.');
      return done(`${describeDialog(dialog)} Say “next” or “previous” to look around, or “close” when you’re done.`, { dialog });
    }

    case 'open_faq': {
      const item = findFaq(doc, exclude, target);
      if (!item) {
        if (pageKey !== 'contact') return moveTo('contact') || fail(`I couldn’t find a question about “${target}” here.`);
        return fail(`I couldn’t find a question about “${target}” in the FAQ.`);
      }
      item.open = true;
      scrollIntoView(item, behavior, 'center');
      const question = textOf(item.querySelector('summary'));
      const answer = textOf(item.querySelector('p'));
      return done(`${question}${/[?.!]$/.test(question) ? '' : '.'} ${answer}`.trim());
    }

    case 'choose': {
      if (!staff) return null;
      const found = findOption(doc, exclude, target, action.within || '');
      if (!found || (found.view && typeof showView !== 'function')) {
        // A switch shown as buttons ("Weeks", "Bars"): "weekly", "bar chart" and "by week" name them too.
        const toggle = findToggle(visibleControls(doc, exclude), target, action.within || '');
        if (toggle) return switchToggle(toggle);
        return loose ? null : fail(`I couldn’t find “${target}” in a menu on your screen.`);
      }
      if (found.view) {
        showView(found.view);
        await wait(200);
      }
      const { select, option } = found;
      const name = cleanLabel(option.textContent);
      const already = select.value === option.value;
      if (!already) setField(select, option.value, 'change');
      scrollIntoView(select, behavior, 'center');
      await wait(150);
      const summary = listSummary(select, exclude);
      return done(`${already ? `“${name}” is already showing.` : `Now showing “${name}”.`}${summary ? ` ${summary}` : ''}`);
    }

    case 'search': {
      if (!staff) return null;
      const words = cleanLabel(target).replace(/^(?:the|a|an)\s+/i, '').slice(0, 60);
      const box = await searchBox(action.within || '');
      if (!box) return fail('I couldn’t find a search box on your screen.');
      let landed = box;
      if (box.closest('header')) {
        // The top bar's search runs on Enter: it opens Appointments, filtered.
        setField(box, words, 'input');
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await wait(250);
        landed =
          [...doc.querySelectorAll('input[type="search"]')].find((b) => b !== box && isShown(b, exclude) && b.value === words) || box;
      } else {
        setField(box, words, 'input');
      }
      scrollIntoView(landed, behavior, 'center');
      await wait(150);
      const summary = listSummary(landed, exclude);
      return done(`I searched for “${words}”.${summary ? ` ${summary}` : ''}`);
    }

    case 'sort_by': {
      if (!staff) return null;
      const sorters = visibleControls(doc, exclude).filter((el) => el.matches('[data-sort], .sort-btn, th button'));
      const found = findByLabel(sorters, normalizeCommand(target).replace(/^(?:the|a|an)\s+/, ''), 1, win);
      if (!found?.el) return loose ? null : fail(`I couldn’t find a “${target}” column to sort by on your screen.`);
      found.el.click();
      await wait(120);
      const order = found.el.closest('th')?.getAttribute('aria-sort');
      return done(`Sorted by “${shownLabel(found.el)}”${order === 'ascending' || order === 'descending' ? `, ${order}` : ''}.`);
    }

    // A staff command in the person's own words ("adjust lidocaine", "show low stock"):
    // done only when the screen clearly has it. step 'option' tries the filter
    // menus (before any move), step 'control' the buttons (after the moves).
    case 'screen': {
      if (!staff) return null;
      const q = normalizeCommand(target);
      const bare = q.replace(LEAD_VERB_RE, '');
      if (action.step !== 'control') {
        if (bare === q || /^(?:show|view|display|see|list|filter|only|just)\b/.test(q)) {
          const words = bare.replace(/^(?:only|just|all the)\s+/, '').replace(/\s+only$/, '');
          const found = findOption(doc, exclude, words);
          if (found && !(found.view && typeof showView !== 'function')) {
            return runSiteAction({ kind: 'action', action: 'choose', target: words, loose: true }, env);
          }
        }
        // "Weekly", "bars": a switch's setting said on its own.
        const toggle = findToggle(visibleControls(doc, exclude), bare);
        if (toggle) return switchToggle(toggle);
        if (action.step === 'option') return null;
      }
      const controls = visibleControls(doc, exclude);
      for (const text of new Set([q, bare])) {
        const found = resolveControl(text, controls, { loose: true, win });
        if (found?.el) return press(found.el, found.row);
      }
      return null;
    }

    case 'click': {
      if (staff) {
        const controls = visibleControls(doc, exclude);
        const found = action.within
          ? findInRows(controls, target, action.within) || resolveControl(`${target} ${action.within}`, controls, { win })
          : resolveControl(target, controls, { win });
        if (!found) return fail(`I couldn’t find “${target}” on your screen.`);
        if (found.ambiguous) return fail(ambiguityText(found));
        return press(found.el, found.row);
      }
      const el = findClickable(target, { doc, win, exclude });
      if (!el) return fail(`I couldn’t find a “${target}” button or link on your screen.`);
      const refusal = clickRefusal(el, { origin: win.location?.origin || '' });
      if (refusal) return fail(refusal);
      const label = controlLabel(el);
      if (el.tagName === 'A') {
        const url = new URL(el.href);
        const samePage = url.pathname === win.location?.pathname && url.search === win.location?.search;
        if (!samePage) return { follow: { href: url.href, label } };
      }
      const before = openDialogEl(doc, exclude);
      scrollIntoView(el, behavior, 'center');
      el.click();
      const dialog = await waitFor(() => {
        const now = openDialogEl(doc, exclude);
        return now && now !== before ? now : null;
      }, 500);
      if (dialog) return done(describeDialog(dialog), { dialog });
      return done(`Done. I pressed “${label}”.`);
    }
  }
  return null;
}
