// Home page (index.html):
// 1. Keeps the hero background video playing on a loop (respecting reduced motion).
// 2. Wires the interactive "Before Your First Visit" timeline tabs.
// 3. Hydrates featured services from clinic-data.js (with static HTML fallback).
// 4. Drives one authored scroll sequence (tagline wipe), a booking-step progress
//    cue, the hero handoff, and layered parallax depth through a single rAF loop.
import { getClinicData } from '../core/clinic-data.js';

// ---------- PART 1: Hero background video ----------
const video = document.querySelector('.hero-video');
if (video) {
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  video.muted = true;
  if (reduced) {
    video.pause();
  } else {
    const play = () => {
      if (video.paused) video.play().catch(() => {});
    };
    play();
    video.addEventListener('pause', play);
    video.addEventListener('canplay', play);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) play();
    });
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
const PHOTO_MAP = {
  'check-up and cleaning': 'checkup',
  'fillings and restoration': 'fillings',
  'braces and alignment': 'braces',
  'teeth whitening': 'whitening',
  'tooth extraction': 'extraction',
  'dental x-ray': 'xray',
  'root canal treatment': 'rootcanal',
  'dentures and crowns': 'dentures',
};

function photoKeyFor(name) {
  return PHOTO_MAP[String(name || '').toLowerCase()] || 'checkup';
}

async function initHomeData() {
  const data = await getClinicData();
  hydrateFeaturedServices(data.services);
}

function createArrowIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('viewBox', '0 0 256 256');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '22');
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
  const grid = document.getElementById('homeServiceGrid');
  if (!grid || !services?.length) return;
  const featured = services.filter((s) => s.is_featured).slice(0, 4);
  const items = featured.length ? featured : services.slice(0, 4);

  grid.textContent = '';
  items.forEach((svc) => {
    const key = svc.photo_key || photoKeyFor(svc.name);
    const article = document.createElement('article');
    article.className = 'service';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'media';
    btn.dataset.photo = key;
    btn.dataset.title = svc.name;
    btn.dataset.desc = svc.description || '';
    btn.dataset.duration = String(svc.duration_minutes ?? 30);
    btn.dataset.serviceId = String(svc.id ?? '');
    btn.setAttribute('aria-label', `View details: ${svc.name}`);

    const picture = document.createElement('picture');
    const srcWebp = document.createElement('source');
    srcWebp.type = 'image/webp';
    srcWebp.srcset = `assets/images/photos/${key}-480.webp 480w, assets/images/photos/${key}-960.webp 960w`;
    srcWebp.sizes = '(max-width: 760px) 90vw, 24vw';

    const img = document.createElement('img');
    img.src = `assets/images/photos/${key}-480.jpg`;
    img.srcset = `assets/images/photos/${key}-480.jpg 480w, assets/images/photos/${key}-960.jpg 960w`;
    img.sizes = '(max-width: 760px) 90vw, 24vw';
    img.alt = svc.name;
    img.width = 480;
    img.height = 360;
    img.loading = 'lazy';
    img.decoding = 'async';

    picture.append(srcWebp, img);
    btn.append(picture);

    const body = document.createElement('div');
    body.className = 'service-body';

    const h3 = document.createElement('h3');
    h3.className = 'heading-6';
    h3.textContent = svc.name;

    const p = document.createElement('p');
    p.className = 'body-6';
    p.textContent = svc.description || '';

    const meta = document.createElement('div');
    meta.className = 'service-meta';

    const dur = document.createElement('span');
    dur.className = 'service-duration caption-3';
    dur.textContent = `${svc.duration_minutes ?? 30} mins`;

    const more = document.createElement('span');
    more.className = 'service-more caption-3';
    more.setAttribute('aria-hidden', 'true');
    const moreLabel = document.createElement('span');
    moreLabel.textContent = 'View details';
    more.append(moreLabel, createArrowIcon());

    meta.append(dur, more);
    body.append(h3, p, meta);
    article.append(btn, body);
    grid.append(article);
  });
}

// ---------- PART 4: One scroll loop for home motion ----------
const reduceMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
const compactMotion = () => Boolean(window.matchMedia?.('(max-width: 760px)').matches);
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

// ---------- Focal moment: three-line tagline line-by-line scroll reveal ----------
function initTaglineReveal() {
  const el = document.getElementById('taglineRevealText');
  if (!el) return;

  // Rebuild the original <br> separated copy into three masked lines that reveal line-by-line on scroll.
  const rawLines = [''];
  [...el.childNodes].forEach((node) => {
    if (node.nodeName === 'BR') {
      rawLines.push('');
      return;
    }
    rawLines[rawLines.length - 1] += String(node.textContent || '');
  });

  const cleanLines = rawLines.map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!cleanLines.length) return;

  el.textContent = '';
  const lines = [];

  cleanLines.forEach((text, index) => {
    const mask = document.createElement('span');
    mask.className = 'reveal-line-mask';

    const line = document.createElement('span');
    line.className = 'reveal-line';
    line.dataset.lineIndex = String(index);
    line.textContent = text;

    mask.append(line);
    el.append(mask);
    lines.push(line);
  });

  if (reduceMotion()) {
    lines.forEach((line) => {
      line.style.setProperty('--line-wipe', '1');
      line.classList.add('is-lit', 'is-complete');
    });
    return;
  }

  // Script arms the line-by-line reveal, so a failed script never hides the sentence.
  el.classList.add('is-armed');
  scrollTasks.push(() => {
    if (reduceMotion()) {
      lines.forEach((line) => {
        line.style.setProperty('--line-wipe', '1');
        line.classList.add('is-lit', 'is-complete');
      });
      return;
    }
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || 800;
    const start = vh * 0.86;
    const distance = rect.height + vh * 0.44;
    const progress = distance > 0 ? clamp01((start - rect.top) / distance) : 1;

    lines.forEach((line, index) => {
      const local = clamp01((progress - index / lines.length) * lines.length);
      line.style.setProperty('--line-wipe', local.toFixed(3));
      line.classList.toggle('is-lit', local >= 0.14);
      line.classList.toggle('is-complete', local >= 0.92);
    });
  });
}

// ---------- Continuity: the hero hands off to the content ----------
function initHeroHandoff() {
  const hero = document.querySelector('.hero');
  if (!hero) return;

  scrollTasks.push(() => {
    if (reduceMotion() || compactMotion()) {
      hero.style.setProperty('--hero-out', '0');
      return;
    }
    const rect = hero.getBoundingClientRect();
    const progress = rect.height > 0 ? clamp01(-rect.top / rect.height) : 0;
    hero.style.setProperty('--hero-out', progress.toFixed(3));
  });
}

// ---------- Continuity: the three booking steps draw as they pass ----------
function initStepperProgress() {
  const steps = document.querySelector('#howItWorks .how-steps');
  if (!steps) return;
  const badges = [...steps.querySelectorAll('.how-step-num')];
  if (!badges.length) return;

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

// ---------- Layered depth parallax (bounded, viewport-gated) ----------
function initLayeredParallax() {
  const nodes = [...document.querySelectorAll('[data-parallax]')];
  if (!nodes.length) return;

  const active = new Set();
  const clearAll = () => {
    nodes.forEach((n) => {
      n.style.transform = '';
    });
  };

  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) active.add(entry.target);
          else active.delete(entry.target);
        }
        scheduleScrollUpdate();
      },
      { rootMargin: '120px 0px' }
    );
    nodes.forEach((n) => io.observe(n));
  } else {
    nodes.forEach((n) => active.add(n));
  }

  scrollTasks.push(() => {
    if (reduceMotion() || compactMotion()) {
      clearAll();
      return;
    }
    const vh = window.innerHeight || 900;
    const centerY = vh / 2;
    const targets = active.size ? active : nodes;
    for (const el of targets) {
      const speed = Number.parseFloat(el.dataset.parallax || '0');
      if (!Number.isFinite(speed) || speed === 0) continue;
      const rect = el.getBoundingClientRect();
      const offset = (rect.top + rect.height / 2 - centerY) * speed;
      const clamped = Math.max(-28, Math.min(28, offset));
      el.style.transform = `translate3d(0, ${clamped.toFixed(1)}px, 0)`;
    }
  });
}

wireServiceCardClicks();
initTaglineReveal();
initHeroHandoff();
initStepperProgress();
initLayeredParallax();
initHomeData();
scheduleScrollUpdate();
