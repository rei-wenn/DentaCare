// Services page (pages/services.html):
// - Hydrates all active services via clinic-data.js (with static HTML fallback)
// - Sort controls (Popular, Duration) + keyword filter
// - Deep link to Robi ("Not sure? Ask Robi")
// - Editorial treatment entries: plate, Marcellus title + duration, description,
//   "View details" (opens #serviceModal through the plate button) and "Book"
import { getClinicData } from '../core/clinic-data.js';
import { ROUTES, route } from '../core/routes.js';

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

const photoKeyFor = (name) => PHOTO_MAP[String(name || '').toLowerCase()] || 'checkup';

const grid = document.getElementById('servicesGrid');
const sortSelect = document.getElementById('serviceSort');
const searchInput = document.getElementById('serviceSearch');
const countLabel = document.getElementById('serviceCount');
const askDrQuackBtn = document.getElementById('askDrQuackServicesBtn');

let allServices = [];

function sortServices(list, mode) {
  const copy = [...list];
  if (mode === 'duration-asc') {
    copy.sort((a, b) => (a.duration_minutes ?? 30) - (b.duration_minutes ?? 30));
  } else {
    copy.sort((a, b) => Number(Boolean(b.is_featured)) - Number(Boolean(a.is_featured)));
  }
  return copy;
}

function renderServices() {
  if (!grid) return;
  const query = (searchInput?.value || '').trim().toLowerCase();
  const mode = sortSelect?.value || 'popular';
  const filtered = sortServices(
    allServices.filter(
      (s) =>
        !query ||
        s.name.toLowerCase().includes(query) ||
        (s.description || '').toLowerCase().includes(query)
    ),
    mode
  );

  if (countLabel) {
    countLabel.textContent = `Showing ${filtered.length} of ${allServices.length} treatments`;
  }

  grid.textContent = '';
  if (!filtered.length) {
    const empty = document.createElement('p');
    empty.className = 'services-empty';
    empty.textContent = 'No treatments match that search. Try another word or clear the filter.';
    grid.append(empty);
    return;
  }

  filtered.forEach((svc) => {
    const key = svc.photo_key || photoKeyFor(svc.name);
    const idStr = String(svc.id);

    const article = document.createElement('article');
    article.className = 'service';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'media';
    btn.dataset.photo = key;
    btn.dataset.title = svc.name;
    btn.dataset.desc = svc.description || '';
    btn.dataset.duration = String(svc.duration_minutes ?? 30);
    btn.dataset.serviceId = idStr;
    btn.setAttribute('aria-label', `View details: ${svc.name}`);

    const picture = document.createElement('picture');
    const source = document.createElement('source');
    source.type = 'image/webp';
    source.srcset = `assets/images/photos/${key}-480.webp 480w, assets/images/photos/${key}-960.webp 960w`;
    source.sizes = '(max-width: 600px) 104px, (max-width: 820px) 46vw, (max-width: 1100px) 30vw, 22vw';

    const img = document.createElement('img');
    img.src = `assets/images/photos/${key}-480.jpg`;
    img.srcset = `assets/images/photos/${key}-480.jpg 480w, assets/images/photos/${key}-960.jpg 960w`;
    img.sizes = '(max-width: 600px) 104px, (max-width: 820px) 46vw, (max-width: 1100px) 30vw, 22vw';
    img.alt = svc.name;
    img.width = 480;
    img.height = 360;
    img.loading = 'lazy';
    img.decoding = 'async';

    picture.append(source, img);
    btn.append(picture);

    const head = document.createElement('div');
    head.className = 'service-head';
    const heading = document.createElement('h2');
    heading.textContent = svc.name;
    const dur = document.createElement('span');
    dur.className = 'service-duration';
    dur.textContent = `${svc.duration_minutes ?? 30} min`;
    head.append(heading, dur);

    const p = document.createElement('p');
    p.textContent = svc.description || '';

    const foot = document.createElement('div');
    foot.className = 'service-foot';

    const details = document.createElement('button');
    details.type = 'button';
    details.className = 'ap-link service-details';
    details.textContent = 'View details';
    details.setAttribute('aria-label', `View details: ${svc.name}`);

    const bookLink = document.createElement('a');
    bookLink.className = 'ap-link';
    bookLink.href = route(ROUTES.book, { service: svc.id });
    bookLink.textContent = 'Book';
    bookLink.setAttribute('aria-label', `Book ${svc.name}`);

    foot.append(details, bookLink);
    article.append(btn, head, p, foot);
    grid.append(article);
  });
}

async function initServicesPage() {
  const data = await getClinicData();
  allServices = data.services || [];
  renderServices();

  // "View details" opens the same modal as the plate (service-modal.js listens on .media).
  grid?.addEventListener('click', (event) => {
    const details = event.target.closest?.('.service-details');
    if (!details) return;
    details.closest('.service')?.querySelector('.media[data-title]')?.click();
  });

  sortSelect?.addEventListener('change', renderServices);
  searchInput?.addEventListener('input', renderServices);
  askDrQuackBtn?.addEventListener('click', () => {
    window.dispatchEvent(
      new CustomEvent('dentacare:open-dr-quack', {
        detail: {
          context: 'Services catalog',
          prompt: 'I am not sure which dental treatment fits my needs. Can you help me choose?',
        },
      })
    );
  });
}

initServicesPage();
