// Home page (index.html):
// 1. Mounts the turning 3D tooth in the hero (respecting reduced motion).
// 2. Wires the interactive "Before Your First Visit" timeline tabs.
// 3. Hydrates featured services from clinic-data.js (with static HTML fallback).
// 4. Drives one authored scroll sequence (tagline, word by word) and the booking-step
//    progress hairline through a single rAF loop. Plate parallax ([data-parallax])
//    is shared site-wide and lives in components/site-layout.js.
// 5. Hero proof signal: the real next open time from get_available_slots.
// 6. "Choose your dentist": a portrait stage that swaps the dentist card.
// 7. The once-a-session intro that flies a tooth into the hero niche.
import { runHomeIntro } from '../components/home-intro.js';
import { getClinicData } from '../core/clinic-data.js';
import { supabase } from '../core/supabase.js';
import { fmtDate, fmtTime, todayInManila, dayOfWeek } from '../core/format.js';

// ---------- PART 1: Hero tooth (WebGL) ----------
// The 3D molar loads on its own, after the page is usable. If WebGL or the
// three.js download is unavailable, the stage stays empty and the copy still
// carries the hero. The round control pauses the turn for good.
async function initHeroTooth() {
  const stage = document.getElementById('toothStage');
  const toggle = document.getElementById('toothToggle');
  if (!stage) return null;
  try {
    const { mountHeroTooth } = await import('../components/hero-tooth.js');
    const sync = (paused) => {
      toggle?.setAttribute('aria-pressed', String(paused));
      toggle?.setAttribute('aria-label', paused ? 'Turn the tooth' : 'Pause the turning tooth');
    };
    const tooth = mountHeroTooth(stage, { onPausedChange: sync, floating: true });
    if (!tooth) throw new Error('WebGL unavailable');
    if (toggle) {
      sync(tooth.paused);
      toggle.hidden = false;
      toggle.addEventListener('click', () => tooth.setPaused(!tooth.paused));
    }
    return tooth;
  } catch {
    stage.classList.add('is-failed');
    return null;
  }
}

// ---------- PART 2: Interactive "Before Your First Visit" timeline ----------
const timelineButtons = [...document.querySelectorAll('.timeline-step-btn')];
const timelinePanels = [...document.querySelectorAll('.timeline-panel')];

function selectTimelineStep(index) {
  timelineButtons.forEach((btn, i) => {
    const active = i === index;
    btn.setAttribute('aria-selected', String(active));
    btn.classList.toggle('is-active', active);
  });
  timelinePanels.forEach((panel, i) => {
    panel.hidden = i !== index;
  });
}

timelineButtons.forEach((btn, idx) => {
  btn.addEventListener('click', () => selectTimelineStep(idx));
  btn.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      const next = (idx + 1) % timelineButtons.length;
      selectTimelineStep(next);
      timelineButtons[next].focus();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      const prev = (idx - 1 + timelineButtons.length) % timelineButtons.length;
      selectTimelineStep(prev);
      timelineButtons[prev].focus();
    }
  });
});

// ---------- PART 3: Hydrate featured services ----------
async function initHomeData() {
  const data = await getClinicData();
  hydrateFeaturedServices(data.services);
  initSpecialists(data.dentists);
  showNextOpenTime(data).catch(() => {});
}

// ---------- PART 5: Hero proof signal, the real next open time ----------
// Uses the live schedule only. With offline fallback data or no answer, the
// static sentence stays in place: no invented times.
async function showNextOpenTime(data) {
  const el = document.getElementById('heroNextOpen');
  if (!el) return;
  // Offline fallback services (ids starting "sample-") are not real database rows.
  const service = data.services.find((s) => /^check/i.test(s.name)) || data.services[0];
  const dentists = data.dentists;
  if (!service || String(service.id).startsWith('sample-') || !dentists.length) return;

  const start = new Date(`${todayInManila()}T00:00:00+08:00`);
  const now = Date.now();
  for (let i = 0; i < 7; i++) {
    const day = new Date(start.getTime() + i * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
    if (dayOfWeek(day) === 0) continue;
    const results = await Promise.all(
      dentists.map((dentist) =>
        supabase
          .rpc('get_available_slots', { p_dentist_id: dentist.id, p_date: day, p_service_id: service.id })
          .then((res) => (res.error ? [] : res.data ?? []).map((s) => ({ startsAt: s.slot_start, dentist })))
          .catch(() => [])
      )
    );
    const next = results
      .flat()
      .filter((s) => new Date(s.startsAt).getTime() > now)
      .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))[0];
    if (next) {
      const when = day === todayInManila() ? 'Today' : fmtDate(day, 'short');
      const surname = next.dentist.full_name.split(' ').slice(-1)[0];
      el.textContent = `${when}, ${fmtTime(next.startsAt)} with Dr. ${surname}`;
      el.title = service.name;
      return;
    }
  }
}

function createArrowIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('viewBox', '0 0 256 256');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '16');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  const line = document.createElementNS(ns, 'line');
  line.setAttribute('x1', '40');
  line.setAttribute('y1', '128');
  line.setAttribute('x2', '216');
  line.setAttribute('y2', '128');

  const poly = document.createElementNS(ns, 'polyline');
  poly.setAttribute('points', '144 56 216 128 144 200');

  svg.append(line, poly);
  return svg;
}

function wireServiceCardClicks() {
  const grid = document.getElementById('homeServiceGrid');
  if (!grid || grid.dataset.cardClicksWired) return;
  grid.dataset.cardClicksWired = 'true';

  grid.addEventListener('click', (event) => {
    if (event.target.closest?.('button.media, a')) return;
    if (window.getSelection?.()?.toString()) return;
    const card = event.target.closest?.('.service');
    if (!card) return;
    card.querySelector('button.media[data-title]')?.click();
  });
}

function hydrateFeaturedServices(services) {
  const list = document.getElementById('homeServiceGrid');
  if (!list || !services?.length) return;
  const featured = services.filter((s) => s.is_featured).slice(0, 4);
  const items = featured.length ? featured : services.slice(0, 4);

  const span = (className, text) => {
    const node = document.createElement('span');
    node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  list.textContent = '';
  items.forEach((svc, index) => {
    const li = document.createElement('li');
    li.className = 'service svc-card';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'media svc-btn';
    btn.dataset.title = svc.name;
    btn.dataset.desc = svc.description || '';
    btn.dataset.duration = String(svc.duration_minutes ?? 30);
    btn.dataset.serviceId = String(svc.id ?? '');
    btn.setAttribute('aria-label', `View details: ${svc.name}`);

    const num = span('svc-num', String(index + 1).padStart(2, '0'));
    num.setAttribute('aria-hidden', 'true');

    const go = span('svc-go');
    go.setAttribute('aria-hidden', 'true');
    go.append(createArrowIcon());
    const meta = span('svc-meta');
    meta.append(span('svc-time', `${svc.duration_minutes ?? 30} min`), go);

    const body = span('svc-body');
    body.append(span('svc-name', svc.name), span('svc-desc', svc.description || ''), meta);

    btn.append(num, body);
    li.append(btn);
    list.append(li);
  });
}

// Local photo set: <key>-480 / <key>-960 in WebP with a JPEG fallback.
function createPicture(key, sizes, width, height, alt) {
  const base = `assets/images/photos/${key}`;
  const picture = document.createElement('picture');
  const source = document.createElement('source');
  source.type = 'image/webp';
  source.srcset = `${base}-480.webp 480w, ${base}-960.webp 960w`;
  source.sizes = sizes;
  const img = document.createElement('img');
  img.src = `${base}-480.jpg`;
  img.width = width;
  img.height = height;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.alt = alt;
  picture.append(source, img);
  return picture;
}

// ---------- PART 6: Choose your dentist ----------
// The static HTML already shows the clinic's three dentists; live data replaces
// the names, roles, bios and schedules. The database returns dentists sorted by
// name, so portraits are matched by surname, never by list position.
const DENTIST_PHOTOS = ['dentist1', 'dentist2', 'dentist3'];
const PHOTO_BY_SURNAME = { 'de guzman': 'dentist1', montalbo: 'dentist2', casalme: 'dentist3' };
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// "Dr. Rheywen M. De Guzman" -> "De Guzman": everything after the middle initial.
function shortName(fullName) {
  const tokens = String(fullName || '').replace(/^Dr\.?\s+/i, '').trim().split(/\s+/);
  const initial = tokens.map((t) => /^[A-Z]\.$/.test(t)).lastIndexOf(true);
  const surname = initial >= 0 && initial < tokens.length - 1 ? tokens.slice(initial + 1) : tokens.slice(-1);
  return surname.join(' ');
}

function clock(hhmm) {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  if (Number.isNaN(h)) return '';
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${suffix}`;
}

function scheduleText(schedules = []) {
  const rows = [...schedules].sort((a, b) => a.day_of_week - b.day_of_week);
  if (!rows.length) return { days: 'Ask the clinic desk', hours: 'Varies by day' };
  const days = rows.map((r) => DAY_NAMES[r.day_of_week]).filter(Boolean).join(', ');
  const spans = [...new Set(rows.map((r) => `${clock(r.start_time)} to ${clock(r.end_time)}`))];
  return { days, hours: spans.length === 1 ? spans[0] : 'Varies by day' };
}

function initSpecialists(dentists) {
  const stage = document.getElementById('specialistTabs');
  const card = document.getElementById('specialistCard');
  const plate = document.getElementById('specialistPlate');
  if (!stage || !card) return;
  if (!dentists?.length) {
    document.getElementById('specName').textContent = 'Dentist profiles coming back shortly';
    const emptyBio = document.getElementById('specBio');
    emptyBio.textContent = 'You can still request a visit on the booking page.';
    emptyBio.hidden = false;
    if (plate) plate.hidden = true;
    return;
  }

  const byId = (id) => document.getElementById(id);
  // Show the dentists in photo order (De Guzman, Montalbo, Casalme), then anyone else.
  const surnameOrder = Object.keys(PHOTO_BY_SURNAME);
  const rank = (d) => {
    const r = surnameOrder.indexOf(shortName(d.full_name).toLowerCase());
    return r === -1 ? surnameOrder.length : r;
  };
  const ordered = [...dentists].sort((a, b) => rank(a) - rank(b));
  const people = ordered.slice(0, 6).map((d, i) => {
    const surname = shortName(d.full_name);
    return {
      name: d.full_name,
      surname,
      role: d.specialization || 'Dentist',
      bio: d.bio || '',
      photo: PHOTO_BY_SURNAME[surname.toLowerCase()] || DENTIST_PHOTOS[i % DENTIST_PHOTOS.length],
      href: `pages/appointment.html?dentist=${encodeURIComponent(d.id)}`,
      ...scheduleText(d.schedules),
    };
  });

  // The roster tabs: a small round face, the short name and the practice.
  stage.textContent = '';
  const buttons = people.map((p) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'spec-pick';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-controls', 'specialistCard');
    const face = createPicture(p.photo, '48px', 480, 643, '');
    face.className = 'spec-pick-face';
    const text = document.createElement('span');
    text.className = 'spec-pick-text';
    const name = document.createElement('span');
    name.className = 'spec-pick-name';
    name.textContent = `Dr. ${p.surname}`;
    const role = document.createElement('span');
    role.className = 'spec-pick-role';
    role.textContent = p.role;
    text.append(name, role);
    btn.append(face, text);
    stage.append(btn);
    return btn;
  });

  // The plate holds every portrait stacked; the chosen one wipes up over the last.
  const plates = plate
    ? people.map((p) => createPicture(p.photo, '(max-width: 760px) 92vw, 40vw', 480, 643, `Portrait of ${p.name}`))
    : [];
  if (plate) plate.replaceChildren(...plates);
  // Hidden portraits are clipped, so lazy loading never fetches them. Fetch them
  // once the first portrait has loaded, so a later wipe never reveals an empty plate.
  const warm = () => plates.forEach((pic) => { pic.querySelector('img').loading = 'eager'; });
  const firstPortrait = plates[0]?.querySelector('img');
  if (firstPortrait?.complete) warm();
  else firstPortrait?.addEventListener('load', warm, { once: true });

  const fill = (p) => {
    byId('specName').textContent = p.name;
    const bio = byId('specBio');
    bio.textContent = p.bio;
    bio.hidden = !p.bio;
    byId('specDays').textContent = p.days;
    byId('specHours').textContent = p.hours;
    byId('specBookLabel').textContent = `Book with Dr. ${p.surname}`;
    byId('specBook').href = p.href;
  };

  let leaveTimer = 0;
  const mark = (index, previous = -1) => {
    buttons.forEach((b, i) => {
      const active = i === index;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
      b.tabIndex = active ? 0 : -1;
    });
    plates.forEach((pic, i) => {
      pic.classList.toggle('is-active', i === index);
      pic.classList.toggle('is-leaving', i === previous);
      pic.setAttribute('aria-hidden', String(i !== index));
    });
    window.clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(() => plates.forEach((pic) => pic.classList.remove('is-leaving')), 900);
  };

  let current = 0;
  let swapTimer = 0;
  const select = (index, focus = false) => {
    if (focus) buttons[index].focus();
    if (index === current) return;
    const previous = current;
    current = index;
    mark(index, previous);
    window.clearTimeout(swapTimer);
    if (reduceMotion()) {
      fill(people[index]);
      return;
    }
    // Fade the card out, swap its words, fade back in.
    card.classList.add('is-swapping');
    swapTimer = window.setTimeout(() => {
      fill(people[index]);
      card.classList.remove('is-swapping');
    }, 220);
  };

  buttons.forEach((btn, i) => {
    btn.addEventListener('click', () => select(i));
    btn.addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        select(event.key === 'Home' ? 0 : buttons.length - 1, true);
      } else if (step) {
        event.preventDefault();
        select((i + step + buttons.length) % buttons.length, true);
      }
    });
  });

  mark(0);
  fill(people[0]);
}

// ---------- PART 4: One scroll loop for home motion ----------
const reduceMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
const clamp01 = (value) => Math.max(0, Math.min(1, value));

const scrollTasks = [];
let scrollQueued = false;

function scheduleScrollUpdate() {
  if (scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    for (const task of scrollTasks) task();
  });
}

window.addEventListener('scroll', scheduleScrollUpdate, { passive: true });
window.addEventListener('resize', scheduleScrollUpdate, { passive: true });
window.matchMedia?.('(prefers-reduced-motion: reduce)')?.addEventListener?.('change', scheduleScrollUpdate);

// ---------- Focal moment: the care promise, word by word on scroll ----------
function initTaglineReveal() {
  const el = document.getElementById('taglineRevealText');
  if (!el) return;

  // Each word gets its own span so it can light up on its own (B11). The
  // decorative pills stay whole and join the same reading order, so each one
  // pops in as the sentence reaches it.
  const rows = [...el.querySelectorAll('.tagline-row')].map((row) => {
    const units = [];
    const walk = (parent) => {
      [...parent.childNodes].forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          const frag = document.createDocumentFragment();
          String(node.textContent || '').split(/(\s+)/).forEach((part) => {
            if (!part) return;
            if (!part.trim()) {
              frag.append(' ');
              return;
            }
            const word = document.createElement('span');
            word.className = 'reveal-word';
            word.textContent = part;
            frag.append(word);
            units.push(word);
          });
          node.replaceWith(frag);
        } else if (node.classList?.contains('tagline-pill')) {
          units.push(node);
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          walk(node);
        }
      });
    };
    const line = row.querySelector('.tagline-line');
    if (line) walk(line);
    return { row, units };
  });
  const units = rows.flatMap((r) => r.units);
  if (!units.length) return;

  // Reduced motion: the final text at full colour, no word by word animation.
  if (reduceMotion()) return;

  // Script arms the reveal, so a failed script never hides the sentence.
  el.classList.add('is-armed');
  scrollTasks.push(() => {
    if (reduceMotion()) {
      el.classList.remove('is-armed');
      return;
    }
    // Words activate one at a time, in reading order, as the block crosses
    // the trigger line (rAF throttled through scheduleScrollUpdate). The last
    // word lights while the block still sits a little below centre.
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || 800;
    const start = vh * 0.85;
    const distance = rect.height + vh * 0.3;
    const progress = distance > 0 ? clamp01((start - rect.top) / distance) : 1;
    const litCount = Math.round(progress * units.length);
    units.forEach((unit, i) => unit.classList.toggle('is-lit', i < litCount));

    // Each line's numeral wakes with its first word, and its mint rule draws
    // across as the line fills.
    rows.forEach(({ row, units: rowUnits }) => {
      const lit = rowUnits.filter((unit) => unit.classList.contains('is-lit')).length;
      row.style.setProperty('--row-progress', (lit / (rowUnits.length || 1)).toFixed(3));
      row.classList.toggle('is-lit', lit > 0);
    });
  });
}

// ---------- Continuity: the three booking steps draw as they pass ----------
function initStepperProgress() {
  const steps = document.querySelector('#howItWorks .how-steps');
  if (!steps) return;
  const badges = [...steps.querySelectorAll('.how-step-num')];
  if (!badges.length) return;

  // Script arms the muted-until-passed numerals, so without it every step reads at full ink.
  steps.classList.add('is-armed');

  scrollTasks.push(() => {
    if (reduceMotion()) {
      steps.style.setProperty('--step-progress', '1');
      badges.forEach((badge) => badge.classList.add('is-passed'));
      return;
    }

    // The badges sit in a horizontal row, so drive the connecting hairline
    // from the row's scroll position rather than badge X/Y differences.
    const rect = steps.getBoundingClientRect();
    const vh = window.innerHeight || 900;
    const distance = rect.height + vh * 0.42;
    const progress = distance > 0 ? clamp01((vh * 0.85 - rect.top) / distance) : 1;

    steps.style.setProperty('--step-progress', progress.toFixed(3));
    badges.forEach((badge, index) => {
      const threshold = badges.length > 1 ? index / (badges.length - 1) : 0;
      badge.classList.toggle('is-passed', progress >= threshold);
    });
  });
}

function initHeroHeaderContrast() {
  const hero = document.getElementById('home');
  if (!hero) return;
  scrollTasks.push(() => {
    const headerH = document.querySelector('.site-header')?.offsetHeight || 68;
    const overHero = hero.getBoundingClientRect().bottom > headerH * 0.75;
    document.body.classList.toggle('hero-under', overHero);
  });
}

wireServiceCardClicks();
initHeroHeaderContrast();
runHomeIntro({ toothReady: initHeroTooth() });
initTaglineReveal();
initStepperProgress();
initHomeData();
scheduleScrollUpdate();
