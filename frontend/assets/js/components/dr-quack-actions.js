// Robi's hands on the page: using the website for the person.
//
// Moving around is dr-quack-navigator.js. This is everything else a visitor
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
// Robi only ever does what the person could do with a tap on a public page.
// Nothing here reads clinic data, and nothing books, confirms, sends, pays,
// cancels, deletes or signs out: those always take the person's own tap
// (the Confirm card in the chat, or the page's own button). The staff
// dashboard is never driven this way; staff have their own assistant.
import { dentistName, dentistSurname } from '../core/format.js';
import { findDentistsByName, unknownDentistReply } from './dr-quack-names.js';
import { dialogTitle, isShown, normalizeCommand, stripFillers } from './dr-quack-navigator.js';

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

/** Actions that need to know what they apply to. */
const NEEDS_TARGET = new Set(['open_service', 'show_dentist', 'search_services', 'sort_services', 'open_faq', 'click']);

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
// ("Go to" / "take me to" stay moves: dr-quack-navigator.js.)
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

/**
 * The action in a message, or null when it isn't one. Returns
 * { kind: 'action', action, target? } with `action` from PAGE_ACTIONS.
 *   openDialog: id of the window open on top, if any ('serviceModal', 'galleryLightbox')
 */
export function parseSiteAction(message, { role = 'guest', pageKey = null, openDialog = '' } = {}) {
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
  // The staff dashboard is driven by its own assistant, never pressed by voice.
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

/**
 * An action from the assistant's page_action tool ({ action, target? }),
 * checked against the list. Null when unknown, missing its target, or the
 * person is staff (staff mode never drives the public pages).
 */
export function actionFromServer(raw, role = 'guest') {
  if (role === 'admin') return null;
  const action = String(raw?.action || '');
  if (!PAGE_ACTIONS.includes(action)) return null;
  const target = String(raw?.target || '')
    .replace(/[^\p{L}\p{N} &'.:-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (NEEDS_TARGET.has(action) && !target) return null;
  if (action === 'sort_services') {
    const order = sortOrder(target);
    return order ? { kind: 'action', action, target: order } : null;
  }
  return { kind: 'action', action, ...(target ? { target } : {}) };
}

// ---------- Pressing buttons safely ----------

/**
 * Buttons Robi never presses: anything that books, confirms, sends, pays,
 * cancels, deletes, saves, approves or signs out. Those take the person's own tap.
 */
export const RISKY_LABEL_RE =
  /\b(confirm\w*|submit\w*|send\w*|delete\w*|remove\w*|cancel\w*|pay|paying|payment|purchase|buy|checkout|log ?out|logout|sign ?out|signout|save\w*|update\w*|approve\w*|reject\w*|decline\w*|reschedule\w*|resend|reset|book (?:now|it|this|that)|place order|deactivate|unsubscribe)\b/;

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
 */
export function clickRefusal(el, { origin = typeof location !== 'undefined' ? location.origin : '' } = {}) {
  const label = controlLabel(el);
  const name = label ? `“${label}”` : 'that';
  const submits =
    el.matches?.('button[type="submit"], input[type="submit"]') ||
    (el.tagName === 'BUTTON' && !el.getAttribute('type') && !!el.closest?.('form'));
  if (submits || RISKY_LABEL_RE.test(normalizeCommand(label))) {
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
  return [...doc.querySelectorAll('dialog[open]')].filter((d) => !(exclude && exclude.contains(d))).pop() || null;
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

/**
 * Carries out an action on this page. Resolves to one of:
 *   { ok, text, dialog? }        done (or refused) here; `text` is what Robi says;
 *                                `dialog` is a window it opened
 *   { move: { page } }           it belongs on another page: go there, then run it again
 *   { follow: { href, label } }  a link to another page of the site was pressed
 * env: { doc, win, exclude, behavior, pageKey, arrived, getDentists }
 *   arrived: true right after moving here for it (never move again)
 *   getDentists(): resolves to the clinic's dentists, for names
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
  } = env;
  const target = String(action?.target || '');
  const done = (text, extra = {}) => ({ ok: true, text, ...extra });
  const fail = (text) => ({ ok: false, text });
  const moveTo = (page) => (arrived || pageKey === page ? null : { move: { page } });

  switch (action?.action) {
    case 'close': {
      const dialog = openDialogEl(doc, exclude);
      if (!dialog) return fail('There’s nothing open to close.');
      const name = dialog.id === 'galleryLightbox' ? 'the photo viewer' : dialog.id === 'serviceModal' ? 'the treatment details' : 'that window';
      dialog.close();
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

    case 'search_services':
    case 'clear_search': {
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

    case 'click': {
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
