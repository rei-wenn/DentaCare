// Cached public database loader (clinic_info, active services, active dentists + schedules).
// Uses sessionStorage with a 5-minute TTL and falls back cleanly to static sample
// data if Supabase is unreachable so public marketing pages never break offline.
import { supabase } from './supabase.js';

const CACHE_KEY = 'dentacare:clinic-data:v1';
const CACHE_TTL_MS = 5 * 60 * 1000;

export const STATIC_FALLBACK = {
  clinicInfo: {
    id: 1,
    name: 'DentaCare Clinic',
    tagline: 'Better Care for Healthier Smiles',
    address: 'Batangas, Philippines',
    phone: '+63 900 000 0000',
    email: 'hello@dentacare.example',
    clinic_hours: [
      { days: 'Mon-Sat', hours: '9:00 AM - 5:00 PM' },
      { days: 'Sun', hours: 'Closed' },
    ],
    map_lat: 13.7565,
    map_lng: 121.0583,
    is_sample: true,
  },
  services: [
    {
      id: 'sample-checkup',
      name: 'Check-up and Cleaning',
      description: 'Routine exams and professional cleaning to keep problems from starting.',
      duration_minutes: 30,
      price: 800,
      is_featured: true,
      photo_key: 'checkup',
    },
    {
      id: 'sample-fillings',
      name: 'Fillings and Restoration',
      description: 'Repair cavities and damaged teeth so you can chew and smile comfortably.',
      duration_minutes: 45,
      price: 1000,
      is_featured: true,
      photo_key: 'fillings',
    },
    {
      id: 'sample-braces',
      name: 'Braces and Alignment',
      description: 'Straighten your teeth with a plan that fits your age and schedule.',
      duration_minutes: 30,
      price: 500,
      is_featured: true,
      photo_key: 'braces',
    },
    {
      id: 'sample-whitening',
      name: 'Teeth Whitening',
      description: 'Brighten your smile safely with treatment done by our dentists.',
      duration_minutes: 60,
      price: 3500,
      is_featured: true,
      photo_key: 'whitening',
    },
    {
      id: 'sample-extraction',
      name: 'Tooth Extraction',
      description: 'Gentle removal of teeth that are damaged, decayed or crowded.',
      duration_minutes: 45,
      price: 1200,
      is_featured: false,
      photo_key: 'extraction',
    },
    {
      id: 'sample-xray',
      name: 'Dental X-ray',
      description: 'Clear images that show what cannot be seen during an exam.',
      duration_minutes: 30,
      price: 600,
      is_featured: false,
      photo_key: 'xray',
    },
    {
      id: 'sample-rootcanal',
      name: 'Root Canal Treatment',
      description: 'Relieve pain and save a tooth with an infected or damaged nerve.',
      duration_minutes: 60,
      price: 2500,
      is_featured: false,
      photo_key: 'rootcanal',
    },
    {
      id: 'sample-dentures',
      name: 'Dentures and Crowns',
      description: 'Replace or protect teeth to restore your bite and your smile.',
      duration_minutes: 60,
      price: 4000,
      is_featured: false,
      photo_key: 'dentures',
    },
  ],
  dentists: [
    {
      id: 'sample-d1',
      full_name: 'Dr. Rheywen M. De Guzman',
      specialization: 'General Dentist',
      bio: 'Leads our check-ups, cleanings and fillings with a calm, patient approach that puts nervous patients at ease.',
      schedules: [
        { day_of_week: 1, start_time: '09:00', end_time: '17:00' },
        { day_of_week: 3, start_time: '09:00', end_time: '17:00' },
        { day_of_week: 5, start_time: '09:00', end_time: '17:00' },
      ],
    },
    {
      id: 'sample-d2',
      full_name: 'Dr. Bianca A. Montalbo',
      specialization: 'Orthodontist',
      bio: 'Plans and monitors braces and teeth alignment for children, teens and adults.',
      schedules: [
        { day_of_week: 2, start_time: '10:00', end_time: '18:00' },
        { day_of_week: 4, start_time: '10:00', end_time: '18:00' },
      ],
    },
    {
      id: 'sample-d3',
      full_name: 'Dr. Jade Jagger M. Casalme',
      specialization: 'Prosthodontist',
      bio: 'Focuses on whitening, crowns and restorations that look natural and last.',
      schedules: [{ day_of_week: 6, start_time: '09:00', end_time: '12:00' }],
    },
  ],
};

let inflight = null;

function readCache() {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.ts !== 'number' || Date.now() - parsed.ts > CACHE_TTL_MS) {
      sessionStorage.removeItem(CACHE_KEY);
      return null;
    }
    return { ...parsed.payload, source: 'cache' };
  } catch {
    return null;
  }
}

function writeCache(payload) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), payload }));
  } catch {
    // Storage quota or private browsing: skip caching silently.
  }
}

export function clearClinicDataCache() {
  inflight = null;
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(CACHE_KEY);
  } catch {
    // ignore
  }
}

async function fetchFromSupabase() {
  const [infoRes, servicesRes, dentistsRes, schedulesRes] = await Promise.all([
    supabase
      .from('clinic_info')
      .select('id, name, tagline, intro, background, mission, vision, values, address, phone, email, clinic_hours, map_lat, map_lng')
      .eq('id', 1)
      .maybeSingle(),
    supabase
      .from('services')
      .select('id, name, description, duration_minutes, price, is_featured')
      .eq('is_active', true)
      .order('is_featured', { ascending: false })
      .order('name'),
    supabase
      .from('dentists')
      .select('id, full_name, specialization, bio')
      .eq('is_active', true)
      .order('full_name'),
    supabase
      .from('dentist_schedules')
      .select('dentist_id, day_of_week, start_time, end_time')
      .order('day_of_week'),
  ]);

  const anyLive =
    (!infoRes.error && infoRes.data) ||
    (!servicesRes.error && servicesRes.data?.length) ||
    (!dentistsRes.error && dentistsRes.data?.length);

  if (!anyLive) {
    return { ...STATIC_FALLBACK, source: 'fallback' };
  }

  const schedulesByDentist = new Map();
  if (!schedulesRes.error && Array.isArray(schedulesRes.data)) {
    for (const row of schedulesRes.data) {
      const list = schedulesByDentist.get(row.dentist_id) ?? [];
      list.push({
        day_of_week: row.day_of_week,
        start_time: row.start_time,
        end_time: row.end_time,
      });
      schedulesByDentist.set(row.dentist_id, list);
    }
  }

  const dentists =
    !dentistsRes.error && dentistsRes.data?.length
      ? dentistsRes.data.map((d) => ({
          ...d,
          schedules: schedulesByDentist.get(d.id) ?? [],
        }))
      : STATIC_FALLBACK.dentists;

  const payload = {
    clinicInfo: !infoRes.error && infoRes.data ? infoRes.data : STATIC_FALLBACK.clinicInfo,
    services:
      !servicesRes.error && servicesRes.data?.length ? servicesRes.data : STATIC_FALLBACK.services,
    dentists,
  };

  writeCache(payload);
  return { ...payload, source: 'live' };
}

export async function getClinicData({ force = false } = {}) {
  if (!force) {
    const cached = readCache();
    if (cached) return cached;
  }
  if (inflight) return inflight;

  inflight = fetchFromSupabase()
    .catch(() => ({ ...STATIC_FALLBACK, source: 'fallback' }))
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export async function getClinicInfo(opts) {
  return (await getClinicData(opts)).clinicInfo;
}

export async function getServices(opts) {
  return (await getClinicData(opts)).services;
}

export async function getDentists(opts) {
  return (await getClinicData(opts)).dentists;
}
