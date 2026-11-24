// About page (pages/about.html):
// - Hydrates dentist cards from clinic-data.js with specialization tags, schedule badges, qualifications, and booking CTAs
// - Drives the "Meet our dentists" scroll sequence: the stage pins and each scroll step brings in the next dentist
// - Powers a keyboard-navigable & swipe-friendly gallery lightbox (Left/Right arrows + image counter)
import { getClinicData } from '../core/clinic-data.js';
import { ROUTES, route } from '../core/routes.js';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// Same roster rules as the home page's "Choose your dentist": portraits are matched by
// surname, never by list position, and dentists are shown in photo order
// (De Guzman, Montalbo, Casalme, then anyone else in the order the data returns them).
const DENTIST_PHOTOS = ['dentist1', 'dentist2', 'dentist3'];
const PHOTO_BY_SURNAME = { 'dr. de guzman': 'dentist1', 'dr. montalbo': 'dentist2', 'dr. casalme': 'dentist3' };
const DISPLAY_ORDER = Object.keys(PHOTO_BY_SURNAME);

function displayRank(dentist) {
  const rank = DISPLAY_ORDER.indexOf(shortSurname(dentist.full_name).toLowerCase());
  return rank === -1 ? DISPLAY_ORDER.length : rank;
}

function formatScheduleBadge(schedules = []) {
  if (!schedules.length) return 'Mon–Sat (by schedule)';
  const days = [...new Set(schedules.map((s) => Number(s.day_of_week)))].sort((a, b) => a - b);
  if (days.length === 6 && days[0] === 1 && days[5] === 6) return 'Mon–Sat';
  return days.map((d) => DAY_NAMES[d] || '').filter(Boolean).join(' · ');
}

// Surname particles stay with the surname: "Rheywen M. De Guzman" -> "Dr. De Guzman".
const SURNAME_PARTICLES = new Set(['de', 'del', 'dela', 'delos', 'san', 'santa', 'sta', 'van', 'von', 'la']);

function shortSurname(fullName) {
  const parts = String(fullName || '').replace(/^Dr\.?\s+/i, '').trim().split(/\s+/);
  if (parts.length < 2) return fullName;
  let start = parts.length - 1;
  while (start > 1 && SURNAME_PARTICLES.has(parts[start - 1].toLowerCase())) start -= 1;
  return `Dr. ${parts.slice(start).join(' ')}`;
}

// Qualifications are not stored in the database yet. These are sample values for the
// sample profiles (the section is labelled "Sample dentist profiles"), keyed by surname.
const SAMPLE_CREDENTIALS = {
  'Dr. De Guzman': { school: 'Batangas State University', license_no: '0048213' },
  'Dr. Montalbo': { school: 'Batangas State University', license_no: '0051764' },
  'Dr. Casalme': { school: 'Batangas State University', license_no: '0056390' },
};

function buildCredentials(dentist) {
  const sample = SAMPLE_CREDENTIALS[shortSurname(dentist.full_name)] || {};
  const license = dentist.license_no || sample.license_no;
  const rows = [
    ['Degree', dentist.degree || 'Doctor of Dental Medicine'],
    ['School', dentist.school || sample.school || null],
    ['PRC license', license ? `No. ${license}` : null],
  ];
  const list = document.createElement('dl');
  list.className = 'dentist-creds';
  rows.forEach(([label, value]) => {
    const row = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value || 'To be added';
    if (!value) dd.className = 'is-pending';
    row.append(dt, dd);
    list.append(row);
  });
  return list;
}

async function hydrateDentists() {
  const grid = document.getElementById('teamGrid');
  if (!grid) return;

  const { dentists } = await getClinicData();
  if (!dentists?.length) return;

  const ordered = [...dentists].sort((a, b) => displayRank(a) - displayRank(b));

  grid.textContent = '';
  ordered.forEach((dentist, index) => {
    const photoKey =
      PHOTO_BY_SURNAME[shortSurname(dentist.full_name).toLowerCase()] || DENTIST_PHOTOS[index % DENTIST_PHOTOS.length];
    const card = document.createElement('article');
    card.className = 'dentist';

    const media = document.createElement('div');
    media.className = 'dentist-photo';

    const ring = document.createElement('span');
    ring.className = 'dentist-ring';
    ring.setAttribute('aria-hidden', 'true');

    const word = document.createElement('span');
    word.className = 'dentist-word';
    word.setAttribute('aria-hidden', 'true');
    const wordText = document.createElement('span');
    wordText.textContent = shortSurname(dentist.full_name).replace(/^Dr\.\s*/, '');
    word.append(wordText);

    // Background-free cutouts (transparent WebP, PNG fallback).
    const cut = `assets/images/photos/${photoKey}-cut`;
    const picture = document.createElement('picture');
    const source = document.createElement('source');
    source.type = 'image/webp';
    source.srcset = `${cut}-480.webp 480w, ${cut}-960.webp 960w`;
    source.sizes = '(max-width: 760px) 90vw, 40vw';

    const img = document.createElement('img');
    img.src = `${cut}-480.png`;
    img.srcset = `${cut}-480.png 480w, ${cut}-960.png 960w`;
    img.sizes = '(max-width: 760px) 90vw, 40vw';
    img.alt = dentist.full_name;
    img.width = 480;
    img.height = 626;
    img.loading = 'lazy';
    img.decoding = 'async';

    picture.append(source, img);
    media.append(ring, word, picture);

    const num = document.createElement('p');
    num.className = 'dentist-num';
    num.setAttribute('aria-hidden', 'true');
    num.textContent = String(index + 1).padStart(2, '0');

    const name = document.createElement('h3');
    name.textContent = dentist.full_name;

    const tags = document.createElement('div');
    tags.className = 'dentist-tags';

    if (dentist.specialization) {
      const spec = document.createElement('span');
      spec.className = 'badge';
      spec.textContent = dentist.specialization;
      tags.append(spec);
    }

    const sched = document.createElement('span');
    sched.className = 'sample-badge';
    sched.textContent = formatScheduleBadge(dentist.schedules);
    tags.append(sched);

    const bio = document.createElement('p');
    bio.className = 'dentist-bio';
    bio.textContent = dentist.bio || '';

    const cta = document.createElement('a');
    cta.className = 'ap-link';
    cta.href = route(ROUTES.book, { dentist: dentist.id });
    cta.textContent = `Book with ${shortSurname(dentist.full_name)}`;

    const body = document.createElement('div');
    body.className = 'dentist-body';
    body.append(num, name, tags, bio, buildCredentials(dentist), cta);

    card.append(media, body);
    grid.append(card);
  });
}

// ---------- "Meet our dentists" scroll sequence ----------
// Wide screens: the stage pins under the header and the scroll distance is split into one
// step per dentist; crossing a step swaps the visible dentist. Narrow or short screens: each
// card animates in as it enters the viewport. Reduced motion or no JS: the plain grid.
function createTeamSequence() {
  const scroller = document.getElementById('teamScroller');
  const grid = document.getElementById('teamGrid');
  const rail = document.getElementById('teamRail');
  if (!scroller || !grid || !rail) return { refresh() {} };

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const pinQuery = window.matchMedia('(min-width: 761px) and (min-height: 620px)');

  let cards = [];
  let railButtons = [];
  let mode = 'static';
  let active = -1;
  let frame = 0;
  let observer = null;

  const cardsNow = () => [...grid.querySelectorAll('.dentist')];

  function indexChildren() {
    cards.forEach((card) => {
      const body = card.querySelector('.dentist-body');
      [...(body?.children || [])].forEach((el, i) => el.style.setProperty('--i', i));
      [...card.querySelectorAll('.dentist-creds > div')].forEach((row, i) => row.style.setProperty('--r', i));
    });
  }

  function buildRail() {
    rail.textContent = '';
    railButtons = cards.map((card, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'team-rail-step';
      const name = card.querySelector('h3')?.textContent || `Dentist ${i + 1}`;
      btn.setAttribute('aria-label', `Show ${name}`);
      const label = document.createElement('span');
      label.className = 'team-rail-label';
      label.textContent = shortSurname(name);
      const bar = document.createElement('span');
      bar.className = 'team-rail-bar';
      bar.setAttribute('aria-hidden', 'true');
      btn.append(label, bar);
      btn.addEventListener('click', () => scrollToStep(i));
      rail.append(btn);
      return btn;
    });
  }

  function scrollRange() {
    const rect = scroller.getBoundingClientRect();
    const stage = scroller.querySelector('.team-stage');
    const distance = Math.max(1, scroller.offsetHeight - (stage?.offsetHeight || 0));
    // The stage pins below the sticky header, so the sequence starts that much earlier.
    const pinOffset = stage ? parseFloat(getComputedStyle(stage).top) || 0 : 0;
    return { top: rect.top + window.scrollY - pinOffset, distance };
  }

  function scrollToStep(i) {
    const { top, distance } = scrollRange();
    const target = top + ((i + 0.5) / cards.length) * distance;
    window.scrollTo({ top: target, behavior: 'smooth' });
  }

  function setActive(next) {
    if (next === active) return;
    active = next;
    cards.forEach((card, i) => {
      card.dataset.state = i === next ? 'active' : i < next ? 'after' : 'before';
      card.toggleAttribute('aria-hidden', i !== next);
    });
    railButtons.forEach((btn, i) => btn.toggleAttribute('aria-current', i === next));
  }

  function update() {
    frame = 0;
    if (mode !== 'pinned' || !cards.length) return;
    const { top, distance } = scrollRange();
    const progress = Math.min(1, Math.max(0, (window.scrollY - top) / distance));
    const scaled = progress * cards.length;
    // Hold the first dentist back until the stage is well into view, so its entrance is seen.
    const arriving = scroller.getBoundingClientRect().top > window.innerHeight * 0.55;
    setActive(arriving ? -1 : Math.min(cards.length - 1, Math.floor(scaled)));
    railButtons.forEach((btn, i) => {
      btn.style.setProperty('--fill', Math.min(1, Math.max(0, scaled - i)).toFixed(3));
    });
    // Progress through each dentist's own step drives the drifting surname, ring and figure.
    cards.forEach((card, i) => {
      card.style.setProperty('--p', Math.min(1, Math.max(0, scaled - i)).toFixed(4));
    });
  }

  const onScroll = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };

  function teardown() {
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
    observer?.disconnect();
    observer = null;
    scroller.classList.remove('is-pinned', 'is-sequenced');
    scroller.style.removeProperty('--count');
    rail.hidden = true;
    cards.forEach((card) => {
      delete card.dataset.state;
      card.removeAttribute('aria-hidden');
      card.style.removeProperty('--p');
    });
    active = -2; // forces the next setActive to write every card state
  }

  function apply() {
    teardown();
    cards = cardsNow();
    if (!cards.length || reduceMotion.matches) {
      mode = 'static';
      return;
    }
    indexChildren();

    if (pinQuery.matches) {
      mode = 'pinned';
      buildRail();
      rail.hidden = false;
      scroller.style.setProperty('--count', cards.length);
      scroller.classList.add('is-pinned');
      window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll);
      update();
      return;
    }

    mode = 'sequenced';
    scroller.classList.add('is-sequenced');
    cards.forEach((card) => {
      card.dataset.state = 'before';
    });
    observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          // Reveal this card and any skipped above it (e.g. after jumping down the page).
          const upTo = cards.indexOf(entry.target);
          cards.slice(0, upTo + 1).forEach((card) => {
            card.dataset.state = 'active';
            observer?.unobserve(card);
          });
        });
      },
      { threshold: 0.25, rootMargin: '0px 0px -10% 0px' }
    );
    cards.forEach((card) => observer.observe(card));
  }

  reduceMotion.addEventListener?.('change', apply);
  pinQuery.addEventListener?.('change', apply);
  apply();

  return { refresh: apply };
}

// ---------- Keyboard & touch-swipe gallery lightbox ----------
function initGalleryLightbox() {
  const dialog = document.getElementById('galleryLightbox');
  const triggers = [...document.querySelectorAll('.gallery-trigger')];
  if (!dialog || !triggers.length) return;

  const imgEl = document.getElementById('lightboxImg');
  const captionEl = document.getElementById('lightboxCaption');
  const counterEl = document.getElementById('lightboxCounter');
  const prevBtn = document.getElementById('lightboxPrev');
  const nextBtn = document.getElementById('lightboxNext');
  const closeBtn = document.getElementById('lightboxClose');

  let current = 0;
  let touchStartX = null;

  function showSlide(index) {
    current = (index + triggers.length) % triggers.length;
    const item = triggers[current];
    const photoKey = item.dataset.photo || 'receptionArea';
    const caption = item.dataset.caption || '';

    if (imgEl) {
      imgEl.src = `assets/images/photos/${photoKey}-1440.jpg`;
      imgEl.alt = caption;
    }
    if (captionEl) captionEl.textContent = caption;
    if (counterEl) counterEl.textContent = `${current + 1} / ${triggers.length}`;
  }

  triggers.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      showSlide(idx);
      dialog.showModal();
    });
  });

  prevBtn?.addEventListener('click', () => showSlide(current - 1));
  nextBtn?.addEventListener('click', () => showSlide(current + 1));
  closeBtn?.addEventListener('click', () => dialog.close());

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      showSlide(current - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      showSlide(current + 1);
    }
  });

  dialog.addEventListener(
    'touchstart',
    (event) => {
      touchStartX = event.changedTouches[0]?.clientX ?? null;
    },
    { passive: true }
  );

  dialog.addEventListener(
    'touchend',
    (event) => {
      if (touchStartX == null) return;
      const dx = (event.changedTouches[0]?.clientX ?? touchStartX) - touchStartX;
      touchStartX = null;
      if (Math.abs(dx) > 40) {
        showSlide(dx > 0 ? current - 1 : current + 1);
      }
    },
    { passive: true }
  );
}

const teamSequence = createTeamSequence();
hydrateDentists()
  .then(() => teamSequence.refresh())
  .catch(() => {});
initGalleryLightbox();
