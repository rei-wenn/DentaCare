// Services page (pages/services.html):
// - Hydrates all active services via clinic-data.js (with static HTML fallback)
// - Sort controls (Popular, Duration, Sample Fee low/high) + keyword filter
// - Side-by-Side Service Comparison Drawer / Estimator (uses drawer.js)
// - Deep link to Den patient AI assistant ("Not sure which treatment fits? Ask Den")
import { getClinicData } from '../core/clinic-data.js';
import { peso } from '../core/format.js';
import { ROUTES, route } from '../core/routes.js';
import { createDrawer } from '../components/drawer.js';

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
const compareBtn = document.getElementById('compareServicesBtn');
const askDenBtn = document.getElementById('askDenServicesBtn');

let allServices = [];
const comparedIds = new Set();

const compareDrawer = createDrawer({
  id: 'serviceCompareDrawer',
  title: 'Treatment Estimator & Comparison',
  subtitle: 'Sample fees are estimates only; your dentist confirms exact pricing before treatment.',
  width: '34rem',
});

function sortServices(list, mode) {
  const copy = [...list];
  if (mode === 'duration-asc') {
    copy.sort((a, b) => (a.duration_minutes ?? 30) - (b.duration_minutes ?? 30));
  } else if (mode === 'price-asc') {
    copy.sort((a, b) => Number(a.price ?? 0) - Number(b.price ?? 0));
  } else if (mode === 'price-desc') {
    copy.sort((a, b) => Number(b.price ?? 0) - Number(a.price ?? 0));
  } else {
    copy.sort((a, b) => Number(Boolean(b.is_featured)) - Number(Boolean(a.is_featured)));
  }
  return copy;
}

function updateCompareButton() {
  if (!compareBtn) return;
  const n = comparedIds.size;
  compareBtn.textContent = n > 0 ? `Compare / Estimate (${n})` : 'Compare / Estimate';
  compareBtn.disabled = n === 0;
}

function openCompareDrawer() {
  const selected = allServices.filter((s) => comparedIds.has(String(s.id)));
  const wrap = document.createElement('div');
  wrap.className = 'compare-wrap';

  if (!selected.length) {
    const empty = document.createElement('p');
    empty.className = 'note';
    empty.textContent = 'Select one or more treatments on the page to compare duration and sample fees side by side.';
    wrap.append(empty);
  } else {
    let totalMins = 0;
    let totalFee = 0;

    const list = document.createElement('div');
    list.className = 'compare-cards';
    selected.forEach((svc) => {
      const mins = Number(svc.duration_minutes ?? 30);
      const fee = Number(svc.price ?? 0);
      totalMins += mins;
      totalFee += fee;

      const card = document.createElement('article');
      card.className = 'compare-card';

      const head = document.createElement('div');
      head.className = 'compare-card-head';
      const title = document.createElement('h3');
      title.textContent = svc.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'link-btn';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => {
        comparedIds.delete(String(svc.id));
        renderServices();
        updateCompareButton();
        openCompareDrawer();
      });
      head.append(title, remove);

      const desc = document.createElement('p');
      desc.className = 'note';
      desc.textContent = svc.description || '';

      const meta = document.createElement('div');
      meta.className = 'service-meta';
      const dur = document.createElement('span');
      dur.className = 'badge';
      dur.textContent = `${mins} mins`;
      const priceBadge = document.createElement('span');
      priceBadge.className = 'sample-badge';
      priceBadge.textContent = `Sample fee: ${peso(fee)}`;
      meta.append(dur, priceBadge);

      const book = document.createElement('a');
      book.className = 'btn btn-ghost btn-sm';
      book.href = route(ROUTES.book, { service: svc.id });
      book.textContent = `Book ${svc.name}`;

      card.append(head, desc, meta, book);
      list.append(card);
    });

    const totals = document.createElement('div');
    totals.className = 'compare-totals';
    const tHead = document.createElement('strong');
    tHead.textContent = 'Combined Estimate (Sample)';
    const tDetail = document.createElement('p');
    tDetail.textContent = `${selected.length} treatment${selected.length === 1 ? '' : 's'} · ~${totalMins} mins · ${peso(totalFee)} sample total`;
    totals.append(tHead, tDetail);

    wrap.append(list, totals);
  }

  const askBtn = document.createElement('button');
  askBtn.type = 'button';
  askBtn.className = 'btn btn-ghost';
  askBtn.textContent = 'Ask Den which fits best';
  askBtn.addEventListener('click', () => {
    const names = selected.map((s) => s.name).join(', ');
    compareDrawer.close();
    window.dispatchEvent(
      new CustomEvent('dentacare:open-den', {
        detail: {
          context: names || 'Services',
          prompt: names
            ? `Help me compare these treatments: ${names}. Which should I book first?`
            : 'I am not sure which dental treatment fits my needs. Can you help me decide?',
        },
      })
    );
  });

  const bookFirst = document.createElement('a');
  bookFirst.className = 'btn btn-solid';
  bookFirst.href = selected[0] ? route(ROUTES.book, { service: selected[0].id }) : ROUTES.book;
  bookFirst.textContent = 'Book an appointment';

  compareDrawer.open({
    content: wrap,
    footer: [askBtn, bookFirst],
  });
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
    countLabel.textContent = `Showing ${filtered.length} of ${allServices.length} clinical services`;
  }

  grid.textContent = '';
  if (!filtered.length) {
    const empty = document.createElement('p');
    empty.className = 'note';
    empty.textContent = 'No services match that search. Try another keyword or clear the filter.';
    grid.append(empty);
    return;
  }

  filtered.forEach((svc) => {
    const key = svc.photo_key || photoKeyFor(svc.name);
    const idStr = String(svc.id);
    const isChecked = comparedIds.has(idStr);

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
    btn.dataset.serviceId = idStr;
    btn.setAttribute('aria-label', `View details: ${svc.name}`);

    const picture = document.createElement('picture');
    const source = document.createElement('source');
    source.type = 'image/webp';
    source.srcset = `assets/images/photos/${key}-480.webp 480w, assets/images/photos/${key}-960.webp 960w`;
    source.sizes = '(max-width: 760px) 90vw, 24vw';

    const img = document.createElement('img');
    img.src = `assets/images/photos/${key}-480.jpg`;
    img.srcset = `assets/images/photos/${key}-480.jpg 480w, assets/images/photos/${key}-960.jpg 960w`;
    img.sizes = '(max-width: 760px) 90vw, 24vw';
    img.alt = svc.name;
    img.width = 480;
    img.height = 360;
    img.loading = 'lazy';
    img.decoding = 'async';

    picture.append(source, img);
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

    const actions = document.createElement('div');
    actions.className = 'service-card-actions';

    const cmpToggle = document.createElement('button');
    cmpToggle.type = 'button';
    cmpToggle.className = 'btn btn-ghost btn-sm compare-toggle';
    cmpToggle.setAttribute('aria-pressed', String(isChecked));
    cmpToggle.textContent = isChecked ? '✓ Added to compare' : '+ Compare';
    cmpToggle.addEventListener('click', () => {
      if (comparedIds.has(idStr)) comparedIds.delete(idStr);
      else comparedIds.add(idStr);
      updateCompareButton();
      renderServices();
    });

    const bookLink = document.createElement('a');
    bookLink.className = 'btn btn-solid btn-sm';
    bookLink.href = route(ROUTES.book, { service: svc.id });
    bookLink.textContent = 'Book';

    actions.append(cmpToggle, bookLink);
    article.append(btn, h3, p, meta, actions);
    grid.append(article);
  });
}

async function initServicesPage() {
  const data = await getClinicData();
  allServices = data.services || [];
  renderServices();
  updateCompareButton();

  sortSelect?.addEventListener('change', renderServices);
  searchInput?.addEventListener('input', renderServices);
  compareBtn?.addEventListener('click', openCompareDrawer);
  askDenBtn?.addEventListener('click', () => {
    window.dispatchEvent(
      new CustomEvent('dentacare:open-den', {
        detail: {
          context: 'Services catalog',
          prompt: 'I am not sure which dental treatment fits my needs. Can you help me choose?',
        },
      })
    );
  });
}

initServicesPage();
