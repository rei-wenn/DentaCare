// Home page (index.html):
// 1. Keeps the hero background video playing on a loop (respecting reduced motion).
// 2. Powers the interactive "Quick Availability Peek" widget inside the hero.
// 3. Hydrates featured services from clinic-data.js (with static HTML fallback).
// 4. Wires the interactive "Before Your First Visit" timeline tabs.
import { supabase } from '../core/supabase.js';
import { getClinicData } from '../core/clinic-data.js';
import { fmtDate, fmtTime, todayInManila, dayOfWeek, peso } from '../core/format.js';
import { ROUTES, route } from '../core/routes.js';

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

// ---------- PART 3: Hydrate featured services & Quick Availability Peek ----------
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

function nextBookableDates(limit = 5) {
  const start = new Date(`${todayInManila()}T12:00:00+08:00`);
  const list = [];
  for (let i = 0; i < 14 && list.length < limit; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const iso = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
    if (dayOfWeek(iso) !== 0) list.push(iso);
  }
  return list;
}

async function initHomeData() {
  const data = await getClinicData();
  hydrateFeaturedServices(data.services);
  await wireQuickPeek(data.services, data.dentists);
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
    btn.dataset.price = String(svc.price ?? '');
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

    const h3 = document.createElement('h3');
    h3.textContent = svc.name;

    const p = document.createElement('p');
    p.textContent = svc.description || '';

    const meta = document.createElement('div');
    meta.className = 'service-meta';
    const dur = document.createElement('span');
    dur.textContent = `${svc.duration_minutes ?? 30} mins`;
    meta.append(dur);
    if (svc.price != null) {
      const fee = document.createElement('span');
      fee.className = 'sample-badge';
      fee.textContent = `Sample fee: ${peso(svc.price)}`;
      meta.append(fee);
    }

    article.append(btn, h3, p, meta);
    grid.append(article);
  });
}

async function wireQuickPeek(services, dentists) {
  const select = document.getElementById('peekService');
  const result = document.getElementById('peekResult');
  const bookLink = document.getElementById('peekBookLink');
  if (!select || !result || !bookLink) return;

  select.textContent = '';
  services.forEach((s) => {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = `${s.name} (${s.duration_minutes ?? 30}m)`;
    select.append(opt);
  });

  async function lookupNext() {
    const svc = services.find((s) => String(s.id) === select.value) || services[0];
    if (!svc) return;

    result.textContent = '';
    const sk = document.createElement('span');
    sk.className = 'skeleton skeleton--text';
    result.append(sk);

    bookLink.href = route(ROUTES.book, { service: svc.id });

    const liveDentists = dentists.filter((d) => !String(d.id).startsWith('sample-'));
    if (String(svc.id).startsWith('sample-') || !liveDentists.length) {
      result.textContent = 'Mon–Sat · Open times shown live when you book';
      return;
    }

    const dates = nextBookableDates(5);
    for (const day of dates) {
      const checks = await Promise.all(
        liveDentists.map((d) =>
          supabase
            .rpc('get_available_slots', {
              p_dentist_id: d.id,
              p_date: day,
              p_service_id: svc.id,
            })
            .then((res) => ({ dentist: d, day, first: res.error ? null : res.data?.[0] ?? null }))
            .catch(() => ({ dentist: d, day, first: null }))
        )
      );
      const hit = checks.find((c) => c.first);
      if (hit) {
        result.textContent = `Next open: ${fmtDate(hit.day, 'short')} at ${fmtTime(hit.first.slot_start)} with ${hit.dentist.full_name}`;
        bookLink.href = route(ROUTES.book, {
          service: svc.id,
          dentist: hit.dentist.id,
          date: hit.day,
        });
        return;
      }
    }
    result.textContent = 'Check the full calendar for upcoming open dates.';
  }

  select.addEventListener('change', lookupNext);
  await lookupNext();
}

initHomeData();
