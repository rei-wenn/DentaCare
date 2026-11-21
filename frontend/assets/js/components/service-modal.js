// Enriched Service details modal (index.html, pages/services.html).
// Shows semantic photo, typical steps, duration, sample fee badge, live next 3
// open slots across active dentists via get_available_slots, and an "Ask Den" CTA.
import { supabase } from '../core/supabase.js';
import { getClinicData } from '../core/clinic-data.js';
import { fmtDate, fmtTime, todayInManila, dayOfWeek, peso } from '../core/format.js';
import { ROUTES, route } from '../core/routes.js';

const SERVICE_STEPS = {
  'Check-up and Cleaning': [
    'Comprehensive oral exam of teeth, gums, and bite',
    'Ultrasonic scaling and polishing to remove plaque and tartar',
    'Personalized home-care tips and optional treatment plan',
  ],
  'Fillings and Restoration': [
    'Gentle local numbing (when needed) and cavity preparation',
    'Layering of tooth-colored composite resin matched to your enamel',
    'Light curing, shaping, and bite polish in a single visit',
  ],
  'Braces and Alignment': [
    'Orthodontic assessment, bite review, and record taking',
    'Custom alignment plan with timeline and adjustment schedule',
    'Routine monthly adjustments to guide teeth comfortably',
  ],
  'Teeth Whitening': [
    'Quick enamel and gum health check before whitening',
    'Protective gum barrier followed by dentist-supervised whitening gel',
    'Shade review and aftercare guidance for lasting brightness',
  ],
  'Tooth Extraction': [
    'Thorough numbing so the area stays comfortable throughout',
    'Gentle removal of the affected tooth with minimal tissue stress',
    'Clear gauze, healing, and aftercare instructions before you leave',
  ],
  'Dental X-ray': [
    'Quick protective positioning with minimal radiation exposure',
    'High-clarity imaging between teeth and beneath the gum line',
    'Immediate dentist review so you see and understand any findings',
  ],
  'Root Canal Treatment': [
    'Local anesthesia for a calm, pain-free procedure',
    'Careful removal of infected nerve tissue and canal disinfection',
    'Protective sealing and restoration plan to save your natural tooth',
  ],
  'Dentures and Crowns': [
    'Precise tooth preparation and comfortable dental impressions',
    'Custom fabrication matched for natural look and balanced bite',
    'Fitting and fine adjustments for everyday chewing comfort',
  ],
};

function nextBookableDays(count = 4) {
  const start = new Date(`${todayInManila()}T12:00:00+08:00`);
  const days = [];
  for (let offset = 0; offset < 14 && days.length < count; offset++) {
    const d = new Date(start);
    d.setDate(start.getDate() + offset);
    const iso = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
    if (dayOfWeek(iso) !== 0) days.push(iso);
  }
  return days;
}

async function fetchNextSlotsForService(serviceName, serviceId) {
  const data = await getClinicData();
  const svc =
    data.services.find((s) => s.id === serviceId) ||
    data.services.find((s) => s.name.toLowerCase() === String(serviceName || '').toLowerCase());
  if (!svc || String(svc.id).startsWith('sample-')) return [];

  const dentists = data.dentists.filter((d) => !String(d.id).startsWith('sample-'));
  if (!dentists.length) return [];

  const days = nextBookableDays(4);
  const found = [];

  for (const day of days) {
    if (found.length >= 3) break;
    const calls = dentists.map((dentist) =>
      supabase
        .rpc('get_available_slots', {
          p_dentist_id: dentist.id,
          p_date: day,
          p_service_id: svc.id,
        })
        .then((res) => ({ dentist, day, slots: res.error ? [] : res.data ?? [] }))
        .catch(() => ({ dentist, day, slots: [] }))
    );
    const results = await Promise.all(calls);
    for (const r of results) {
      for (const s of r.slots) {
        found.push({
          startsAt: s.slot_start,
          date: r.day,
          dentist: r.dentist,
          service: svc,
        });
        if (found.length >= 3) break;
      }
      if (found.length >= 3) break;
    }
  }
  return found.slice(0, 3);
}

const modal = document.getElementById('serviceModal');

if (modal) {
  const photoBox = document.getElementById('modalPhoto');
  const titleEl = document.getElementById('modalTitle');
  const descEl = document.getElementById('modalDesc');
  const metaEl = document.getElementById('modalMeta');
  const stepsEl = document.getElementById('modalSteps');
  const slotsEl = document.getElementById('modalSlots');
  const bookBtn = document.getElementById('modalBookBtn');
  const askDenBtn = document.getElementById('modalAskDenBtn');

  let currentServiceTitle = '';

  async function openServiceModal(btn) {
    const title = btn.dataset.title || 'Dental Service';
    const desc = btn.dataset.desc || '';
    const photoKey = (btn.dataset.photo || 'checkup').replace(/^s-/, '');
    const duration = btn.dataset.duration || '';
    const price = btn.dataset.price || '';
    const serviceId = btn.dataset.serviceId || '';

    currentServiceTitle = title;
    titleEl.textContent = title;
    descEl.textContent = desc;

    if (photoBox) {
      photoBox.textContent = '';
      const picture = document.createElement('picture');
      const source = document.createElement('source');
      source.type = 'image/webp';
      source.srcset = `assets/images/photos/${photoKey}-480.webp 480w, assets/images/photos/${photoKey}-960.webp 960w`;
      source.sizes = '(max-width: 760px) 92vw, 760px';

      const img = document.createElement('img');
      img.src = `assets/images/photos/${photoKey}-960.jpg`;
      img.alt = title;
      img.width = 760;
      img.height = 428;
      img.decoding = 'async';

      picture.append(source, img);
      photoBox.append(picture);
    }

    if (metaEl) {
      metaEl.textContent = '';
      if (duration) {
        const dBadge = document.createElement('span');
        dBadge.className = 'badge';
        dBadge.textContent = `${duration} mins`;
        metaEl.append(dBadge);
      }
      if (price) {
        const pBadge = document.createElement('span');
        pBadge.className = 'sample-badge';
        pBadge.textContent = `Sample fee: ${peso(Number(price))}`;
        metaEl.append(pBadge);
      }
    }

    if (stepsEl) {
      stepsEl.textContent = '';
      const steps = SERVICE_STEPS[title] || [
        'Gentle assessment with your dentist',
        'Clear explanation of options and costs',
        'Comfortable treatment and aftercare tips',
      ];
      steps.forEach((step) => {
        const li = document.createElement('li');
        li.textContent = step;
        stepsEl.append(li);
      });
    }

    if (bookBtn) {
      bookBtn.href = route(ROUTES.book, { service: serviceId || title });
    }

    if (slotsEl) {
      slotsEl.textContent = '';
      for (let i = 0; i < 3; i++) {
        const sk = document.createElement('span');
        sk.className = 'skeleton skeleton--pill';
        slotsEl.append(sk);
      }
    }

    modal.showModal();

    if (slotsEl) {
      try {
        const slots = await fetchNextSlotsForService(title, serviceId);
        if (currentServiceTitle !== title) return;
        slotsEl.textContent = '';
        if (!slots.length) {
          const note = document.createElement('span');
          note.className = 'note';
          note.textContent = 'Check live times directly on the booking calendar.';
          slotsEl.append(note);
          return;
        }
        slots.forEach((slot) => {
          const a = document.createElement('a');
          a.className = 'slot-pill';
          a.href = route(ROUTES.book, {
            dentist: slot.dentist.id,
            service: slot.service.id,
            date: slot.date,
          });
          a.textContent = `${fmtDate(slot.date, 'short')} · ${fmtTime(slot.startsAt)} (${slot.dentist.full_name.split(' ').slice(-1)[0]})`;
          slotsEl.append(a);
        });
      } catch {
        if (currentServiceTitle !== title) return;
        slotsEl.textContent = '';
        const note = document.createElement('span');
        note.className = 'note';
        note.textContent = 'Open slots will load on the booking page.';
        slotsEl.append(note);
      }
    }
  }

  document.addEventListener('click', (event) => {
    const btn = event.target.closest?.('.media[data-title]');
    if (!btn) return;
    openServiceModal(btn);
  });

  askDenBtn?.addEventListener('click', () => {
    modal.close();
    window.dispatchEvent(
      new CustomEvent('dentacare:open-den', {
        detail: {
          context: currentServiceTitle,
          prompt: `Tell me what to expect for ${currentServiceTitle} and how to prepare.`,
        },
      })
    );
  });

  // Close with the X, Book button, or click outside (Esc works natively on <dialog>).
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('[data-close]')) modal.close();
  });
}
