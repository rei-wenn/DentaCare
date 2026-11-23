// Home page (index.html):
// 1. Keeps the hero background video playing on a loop (respecting reduced motion).
// 2. Wires the interactive "Before Your First Visit" timeline tabs.
// 3. Hydrates featured services from clinic-data.js (with static HTML fallback).
// 4. Drives one authored scroll sequence (tagline, word by word), a booking-step
//    progress cue, the hero handoff, and layered parallax depth through a single rAF loop.
// 5. Hero proof signal: the real next open time from get_available_slots.
import { getClinicData } from '../core/clinic-data.js';
import { supabase } from '../core/supabase.js';
import { fmtDate, fmtTime, todayInManila, dayOfWeek } from '../core/format.js';

// ---------- PART 1: Hero film (local video) ----------
// Plays muted only when motion is welcome, pauses when off screen or hidden,
// and the visitor can pause it for good with the round control.
const video = document.querySelector('.hero-video');
const filmToggle = document.getElementById('filmToggle');
if (video) {
  video.muted = true;
  let userPaused = false;
  const sync = () => {
    const paused = video.paused;
    filmToggle?.setAttribute('aria-pressed', String(paused));
    filmToggle?.setAttribute('aria-label', paused ? 'Play the background video' : 'Pause the background video');
  };
  const play = () => video.play().catch(() => {}).finally(sync);
  video.addEventListener('play', sync);
  video.addEventListener('pause', sync);
  filmToggle?.addEventListener('click', () => {
    if (video.paused) {
      userPaused = false;
      play();
    } else {
      userPaused = true;
      video.pause();
    }
  });
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const saveData = Boolean(navigator.connection?.saveData);
  if (reduced || saveData) {
    sync();
  } else if (typeof IntersectionObserver !== 'undefined') {
    new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !userPaused && !document.hidden) play();
        else if (!entry.isIntersecting && !video.paused) video.pause();
      },
      { threshold: 0.2 }
    ).observe(video);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) video.pause();
      else if (!userPaused) play();
    });
  } else {
    play();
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
  showNextOpenTime(data).catch(() => {});
}

// ---------- PART 5: Hero proof signal, the real next open time ----------
// Uses the live schedule only. With sample data or no answer, the static
// sentence stays in place: no invented times.
async function showNextOpenTime(data) {
  const el = document.getElementById('heroNextOpen');
  if (!el) return;
  const isSample = (row) => !row || String(row.id).startsWith('sample-');
  const service = data.services.find((s) => /^check/i.test(s.name)) || data.services[0];
  const dentists = data.dentists.filter((d) => !isSample(d));
  if (isSample(service) || !dentists.length) return;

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
  items.forEach((svc) => {
    const key = svc.photo_key || photoKeyFor(svc.name);
    const li = document.createElement('li');
    li.className = 'service index-row';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'media';
    btn.dataset.photo = key;
    btn.dataset.title = svc.name;
    btn.dataset.desc = svc.description || '';
    btn.dataset.duration = String(svc.duration_minutes ?? 30);
    btn.dataset.serviceId = String(svc.id ?? '');
    btn.setAttribute('aria-label', `View details: ${svc.name}`);

    const go = span('index-go');
    go.setAttribute('aria-hidden', 'true');
    go.append(createArrowIcon());

    btn.append(
      span('index-name', svc.name),
      span('index-desc', svc.description || ''),
      span('index-time', `${svc.duration_minutes ?? 30} min`),
      go
    );
    li.append(btn);
    list.append(li);
  });
}

// ---------- Signature: the arch opens to full width as you scroll ----------
// Wide screens with motion welcome only. Everything else keeps the static arch
// that the CSS draws, so the film is always framed and readable.
function initArchOpening() {
  const hero = document.querySelector('.hero');
  const track = hero?.querySelector('.hero-track');
  const sticky = hero?.querySelector('.hero-sticky');
  const slot = hero?.querySelector('.arch-slot');
  const media = hero?.querySelector('.arch-media');
  if (!hero || !track || !sticky || !slot || !media || !window.matchMedia) return;

  const query = window.matchMedia('(min-width: 1024px) and (prefers-reduced-motion: no-preference)');
  let queued = false;

  const update = () => {
    queued = false;
    if (!hero.classList.contains('is-live')) return;
    const vh = window.innerHeight || 900;
    const t = track.getBoundingClientRect();
    const travel = Math.max(1, (t.height - vh) * 0.82);
    const p = Math.max(0, Math.min(1, -t.top / travel));
    const st = sticky.getBoundingClientRect();
    const sr = slot.getBoundingClientRect();
    const k = 1 - p;
    const top = (sr.top - st.top) * k;
    const left = (sr.left - st.left) * k;
    const right = (st.right - sr.right) * k;
    const bottom = (st.bottom - sr.bottom) * k;
    const radius = (sr.width / 2) * k;
    media.style.clipPath = `inset(${top.toFixed(1)}px ${right.toFixed(1)}px ${bottom.toFixed(1)}px ${left.toFixed(1)}px round ${radius.toFixed(1)}px ${radius.toFixed(1)}px 0 0)`;
    hero.style.setProperty('--p', p.toFixed(3));
    // Once the opened film reaches the top of the viewport, the header turns light-on-veil.
    document.body.classList.toggle('hero-under', top < 2 && t.bottom > 80);
    media.style.setProperty('--ir', `${right.toFixed(1)}px`);
    media.style.setProperty('--ib', `${bottom.toFixed(1)}px`);
    media.style.setProperty('--il', `${left.toFixed(1)}px`);
    // Keep the patient's face inside the closed arch; drift back to the true frame as it opens.
    const faceShift = (sr.left + sr.width / 2) - st.width * 0.55;
    media.style.setProperty('--vx', `${(faceShift * k).toFixed(1)}px`);
  };
  const schedule = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(update);
    }
  };
  const apply = () => {
    const live = query.matches;
    hero.classList.toggle('is-live', live);
    if (!live) {
      media.style.clipPath = '';
      hero.style.removeProperty('--p');
      document.body.classList.remove('hero-under');
    }
    schedule();
  };

  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  query.addEventListener?.('change', apply);
  apply();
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

// ---------- Focal moment: tagline reveal, word by word on scroll ----------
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
  const words = [];

  cleanLines.forEach((text, index) => {
    const mask = document.createElement('span');
    mask.className = 'reveal-line-mask';

    const line = document.createElement('span');
    line.className = 'reveal-line';
    line.dataset.lineIndex = String(index);

    // Each word gets its own span so it can light up on its own (B11).
    text.split(' ').forEach((word, i) => {
      if (i > 0) line.append(' ');
      const w = document.createElement('span');
      w.className = 'reveal-word';
      w.textContent = word;
      line.append(w);
      words.push(w);
    });

    mask.append(line);
    el.append(mask);
    lines.push(line);
  });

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
    // the trigger line (rAF throttled through scheduleScrollUpdate).
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || 800;
    const start = vh * 0.8;
    const distance = rect.height + vh * 0.35;
    const progress = distance > 0 ? clamp01((start - rect.top) / distance) : 1;
    const litCount = Math.round(progress * words.length);
    words.forEach((w, i) => w.classList.toggle('is-lit', i < litCount));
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
initArchOpening();
initTaglineReveal();
initHeroHandoff();
initStepperProgress();
initLayeredParallax();
initHomeData();
scheduleScrollUpdate();
