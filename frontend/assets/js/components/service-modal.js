// Enriched Service details modal (index.html, pages/services.html).
// Shows semantic photo, duration, live next 3 open slots across active
// dentists via get_available_slots, and an "Ask Dr. Quack" CTA.
// With #modalDetails (services page) it also shows what the treatment is for,
// what happens, its benefits and general information; with only #modalSteps
// (home page) it shows the steps alone.
import { supabase } from '../core/supabase.js';
import { getClinicData } from '../core/clinic-data.js';
import { fmtDate, fmtTime, todayInManila, dayOfWeek } from '../core/format.js';
import { ROUTES, route } from '../core/routes.js';

// General patient information, not a diagnosis: the dentist confirms what
// applies after an exam (the modal says so under the details).
const SERVICE_DETAILS = {
  'Check-up and Cleaning': {
    purpose:
      'Finds small problems early, before they turn into pain or bigger treatment, and removes the hardened tartar that brushing at home cannot reach.',
    steps: [
      'Comprehensive oral exam of teeth, gums, and bite',
      'Ultrasonic scaling and polishing to remove plaque and tartar',
      'Personalized home-care tips and optional treatment plan',
    ],
    benefits: [
      'Catches cavities and gum problems while they are small',
      'Cleaner, smoother teeth and fresher breath',
      'A clear picture of your oral health and what to watch',
    ],
    info: {
      Visits: 'One visit. Your dentist will suggest how often to come back, often every six months.',
      Comfort: 'No numbing needed. Scaling can feel a little sensitive.',
      Afterwards: 'You can eat and drink straight away.',
    },
  },
  'Fillings and Restoration': {
    purpose:
      'Repairs a tooth with a cavity, a chip or a small crack, so decay stops spreading and the tooth works normally again.',
    steps: [
      'Gentle local numbing (when needed) and cavity preparation',
      'Layering of tooth-colored composite resin matched to your enamel',
      'Light curing, shaping, and bite polish in a single visit',
    ],
    benefits: [
      'Stops decay before it reaches the nerve',
      'Tooth-colored material that blends with your teeth',
      'Usually done in a single visit',
    ],
    info: {
      Visits: 'Usually one visit per tooth.',
      Comfort: 'The area is numbed when needed.',
      Afterwards: 'Wait for the numbness to wear off before eating. Mild sensitivity for a few days is normal.',
    },
  },
  'Braces and Alignment': {
    purpose:
      'Moves crooked, crowded or gapped teeth into better positions, and corrects how the upper and lower teeth meet.',
    steps: [
      'Orthodontic assessment, bite review, and record taking',
      'Custom alignment plan with timeline and adjustment schedule',
      'Routine monthly adjustments to guide teeth comfortably',
    ],
    benefits: [
      'Teeth that are easier to brush and floss',
      'A more even bite for comfortable chewing',
      'A straighter smile',
    ],
    info: {
      Visits: 'An assessment first, then regular adjustment visits. Your plan gives the expected timeline.',
      Comfort: 'No numbing needed. Teeth may feel sore for a few days after fitting and adjustments.',
      Afterwards: 'You get a cleaning routine and a list of foods to avoid while braces are on.',
    },
  },
  'Teeth Whitening': {
    purpose: 'Lightens stains and yellowing on natural teeth from coffee, tea, smoking or age.',
    steps: [
      'Quick enamel and gum health check before whitening',
      'Protective gum barrier followed by dentist-supervised whitening gel',
      'Shade review and aftercare guidance for lasting brightness',
    ],
    benefits: [
      'A brighter smile in one visit',
      'Done under a dentist’s supervision, with your gums protected',
      'Your shade checked before and after',
    ],
    info: {
      Visits: 'One visit.',
      Comfort: 'No numbing needed. Some short-lived sensitivity is common.',
      Afterwards:
        'Avoid dark drinks and food such as coffee, tea and red wine for a day or two. Fillings and crowns do not change color.',
    },
  },
  'Tooth Extraction': {
    purpose: 'Removes a tooth that is too damaged or decayed to save, or one that is crowding other teeth.',
    steps: [
      'Thorough numbing so the area stays comfortable throughout',
      'Gentle removal of the affected tooth with minimal tissue stress',
      'Clear gauze, healing, and aftercare instructions before you leave',
    ],
    benefits: [
      'Ends pain from a badly damaged tooth',
      'Stops infection from spreading',
      'Makes room when teeth are crowded',
    ],
    info: {
      Visits: 'One visit. Your dentist will talk you through ways to replace the tooth if needed.',
      Comfort: 'The area is fully numbed first.',
      Afterwards:
        'Bite on the gauze and rest for the day. Avoid smoking, spitting and drinking through a straw while it heals.',
    },
  },
  'Dental X-ray': {
    purpose:
      'Shows what an exam cannot: decay between teeth, problems under the gum line and in the jawbone, and the roots of your teeth.',
    steps: [
      'Quick protective positioning with minimal radiation exposure',
      'High-clarity imaging between teeth and beneath the gum line',
      'Immediate dentist review so you see and understand any findings',
    ],
    benefits: [
      'Finds hidden problems early',
      'Helps your dentist plan treatment accurately',
      'Quick and painless',
    ],
    info: {
      Visits: 'A few minutes, often during a check-up.',
      Comfort: 'No numbing needed. Tell the team if you are or might be pregnant.',
      Afterwards: 'Nothing to do. Your dentist goes over the images with you.',
    },
  },
  'Root Canal Treatment': {
    purpose:
      'Saves a tooth whose nerve is infected or inflamed, usually after deep decay or a crack, instead of removing it.',
    steps: [
      'Local anesthesia for a calm, pain-free procedure',
      'Careful removal of infected nerve tissue and canal disinfection',
      'Protective sealing and restoration plan to save your natural tooth',
    ],
    benefits: [
      'Relieves toothache from an infected nerve',
      'Keeps your natural tooth',
      'Stops the infection from spreading',
    ],
    info: {
      Visits: 'Often one or two visits. A crown is sometimes needed afterwards.',
      Comfort: 'The tooth is numbed first. Most people say it feels like a long filling.',
      Afterwards: 'The tooth may be tender for a few days. Avoid chewing hard food on it until it is fully restored.',
    },
  },
  'Dentures and Crowns': {
    purpose: 'A crown covers and protects a weak or broken tooth. Dentures replace missing teeth.',
    steps: [
      'Precise tooth preparation and comfortable dental impressions',
      'Custom fabrication matched for natural look and balanced bite',
      'Fitting and fine adjustments for everyday chewing comfort',
    ],
    benefits: [
      'Brings back comfortable chewing and speaking',
      'Protects weak teeth from breaking',
      'Natural-looking teeth matched to yours',
    ],
    info: {
      Visits: 'Usually two or more: one to prepare and take impressions, one to fit.',
      Comfort: 'Numbing is used when a tooth needs preparing.',
      Afterwards: 'New dentures take a few weeks to get used to. Come back for an adjustment if anything rubs.',
    },
  },
};

const FALLBACK_STEPS = [
  'Gentle assessment with your dentist',
  'Clear explanation of options and costs',
  'Comfortable treatment and aftercare tips',
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function listOf(tag, className, items) {
  const list = el(tag, className);
  items.forEach((item) => list.append(el('li', null, item)));
  return list;
}

// Purpose, what happens, benefits and general information for one service.
function renderServiceDetails(container, title) {
  container.textContent = '';
  const details = SERVICE_DETAILS[title];

  if (details?.purpose) {
    const purpose = el('section', 'modal-detail modal-detail--purpose');
    purpose.append(el('h4', null, 'What it’s for'), el('p', null, details.purpose));
    container.append(purpose);
  }

  const pair = el('div', 'modal-detail-pair');
  const steps = el('section', 'modal-detail');
  steps.append(el('h4', null, 'What happens'), listOf('ol', 'modal-steps', details?.steps || FALLBACK_STEPS));
  pair.append(steps);
  if (details?.benefits) {
    const benefits = el('section', 'modal-detail');
    benefits.append(el('h4', null, 'Benefits'), listOf('ul', 'modal-benefits', details.benefits));
    pair.append(benefits);
  }
  container.append(pair);

  if (details?.info) {
    const info = el('section', 'modal-detail');
    const ledger = el('dl', 'ap-ledger modal-ledger');
    Object.entries(details.info).forEach(([label, value]) => {
      const row = el('div', 'ap-ledger-row');
      row.append(el('dt', null, label), el('dd', null, value));
      ledger.append(row);
    });
    info.append(el('h4', null, 'Good to know'), ledger);
    container.append(info);
  }

  container.append(
    el('p', 'modal-detail-note', 'General information only. Your dentist confirms what applies to you after an exam.')
  );
}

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
  const detailsEl = document.getElementById('modalDetails');
  const slotsEl = document.getElementById('modalSlots');
  const bookBtn = document.getElementById('modalBookBtn');
  const askDrQuackBtn = document.getElementById('modalAskDrQuackBtn');

  let currentServiceTitle = '';

  async function openServiceModal(btn) {
    const title = btn.dataset.title || 'Dental Service';
    const desc = btn.dataset.desc || '';
    const photoKey = (btn.dataset.photo || 'checkup').replace(/^s-/, '');
    const duration = btn.dataset.duration || '';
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
    }

    if (detailsEl) {
      renderServiceDetails(detailsEl, title);
    } else if (stepsEl) {
      stepsEl.textContent = '';
      (SERVICE_DETAILS[title]?.steps || FALLBACK_STEPS).forEach((step) => stepsEl.append(el('li', null, step)));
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

  askDrQuackBtn?.addEventListener('click', () => {
    modal.close();
    window.dispatchEvent(
      new CustomEvent('dentacare:open-dr-quack', {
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
