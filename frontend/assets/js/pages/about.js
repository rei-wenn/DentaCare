// About page (pages/about.html):
// - Hydrates dentist cards from clinic-data.js with specialization tags, schedule badges, and booking CTAs
// - Powers a keyboard-navigable & swipe-friendly gallery lightbox (Left/Right arrows + image counter)
import { getClinicData } from '../core/clinic-data.js';
import { ROUTES, route } from '../core/routes.js';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DENTIST_PHOTOS = ['dentist1', 'dentist2', 'dentist3'];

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

async function hydrateDentists() {
  const grid = document.getElementById('teamGrid');
  if (!grid) return;

  const { dentists } = await getClinicData();
  if (!dentists?.length) return;

  grid.textContent = '';
  dentists.forEach((dentist, index) => {
    const photoKey = DENTIST_PHOTOS[index % DENTIST_PHOTOS.length];
    const card = document.createElement('article');
    card.className = 'dentist';

    const media = document.createElement('div');
    media.className = 'dentist-photo';
    const picture = document.createElement('picture');
    const source = document.createElement('source');
    source.type = 'image/webp';
    source.srcset = `assets/images/photos/${photoKey}-480.webp 480w, assets/images/photos/${photoKey}-960.webp 960w`;
    source.sizes = '(max-width: 760px) 90vw, 30vw';

    const img = document.createElement('img');
    img.src = `assets/images/photos/${photoKey}-480.jpg`;
    img.srcset = `assets/images/photos/${photoKey}-480.jpg 480w, assets/images/photos/${photoKey}-960.jpg 960w`;
    img.sizes = '(max-width: 760px) 90vw, 30vw';
    img.alt = dentist.full_name;
    img.width = 480;
    img.height = 640;
    img.loading = 'lazy';
    img.decoding = 'async';

    picture.append(source, img);
    media.append(picture);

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
    bio.textContent = dentist.bio || '';

    const cta = document.createElement('a');
    cta.className = 'ap-link';
    cta.href = route(ROUTES.book, { dentist: dentist.id });
    cta.textContent = `Book with ${shortSurname(dentist.full_name)}`;

    card.append(media, name, tags, bio, cta);
    grid.append(card);
  });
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

hydrateDentists();
initGalleryLightbox();
