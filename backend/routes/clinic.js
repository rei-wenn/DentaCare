// Public clinic data: clinic info, services and dentists (with weekly schedules).
//   GET /api/clinic              everything the public pages need, in one call
//   GET /api/clinic/info         clinic name, address, hours, map pin
//   GET /api/services            active services   (?featured=true for the home page)
//   GET /api/dentists            active dentists + their weekly schedules
import { Router } from 'express';
import { HttpError, fromSupabase } from '../lib/http-error.js';

const INFO_COLUMNS =
  'id, name, tagline, intro, background, mission, vision, values, address, phone, email, clinic_hours, map_lat, map_lng';
const SERVICE_COLUMNS = 'id, name, description, duration_minutes, price, is_featured';
const DENTIST_COLUMNS = 'id, full_name, specialization, bio';

async function loadInfo(db) {
  const { data, error } = await db.from('clinic_info').select(INFO_COLUMNS).eq('id', 1).maybeSingle();
  if (error) throw fromSupabase(error);
  return data;
}

async function loadServices(db, { featuredOnly = false } = {}) {
  let query = db.from('services').select(SERVICE_COLUMNS).eq('is_active', true);
  if (featuredOnly) query = query.eq('is_featured', true);
  const { data, error } = await query.order('is_featured', { ascending: false }).order('name');
  if (error) throw fromSupabase(error);
  return data ?? [];
}

async function loadDentists(db) {
  const [dentistsRes, schedulesRes] = await Promise.all([
    db.from('dentists').select(DENTIST_COLUMNS).eq('is_active', true).order('full_name'),
    db.from('dentist_schedules').select('dentist_id, day_of_week, start_time, end_time').order('day_of_week'),
  ]);
  if (dentistsRes.error) throw fromSupabase(dentistsRes.error);

  // Group schedules by dentist. A schedule error only hides the schedule badges.
  const byDentist = new Map();
  for (const row of schedulesRes.error ? [] : schedulesRes.data ?? []) {
    const list = byDentist.get(row.dentist_id) ?? [];
    list.push({ day_of_week: row.day_of_week, start_time: row.start_time, end_time: row.end_time });
    byDentist.set(row.dentist_id, list);
  }
  return (dentistsRes.data ?? []).map((d) => ({ ...d, schedules: byDentist.get(d.id) ?? [] }));
}

// Public data changes rarely: let browsers reuse it for a minute.
function cachePublic(res) {
  res.set('Cache-Control', 'public, max-age=60');
}

export function clinicRoutes({ supabase }) {
  const router = Router();

  router.get('/clinic', async (req, res) => {
    const db = supabase.publicClient();
    const [info, services, dentists] = await Promise.allSettled([
      loadInfo(db),
      loadServices(db),
      loadDentists(db),
    ]);
    const value = (r, empty) => (r.status === 'fulfilled' ? r.value : empty);
    const payload = {
      clinicInfo: value(info, null),
      services: value(services, []),
      dentists: value(dentists, []),
    };
    if (!payload.clinicInfo && !payload.services.length && !payload.dentists.length) {
      throw new HttpError(503, 'DATABASE_UNAVAILABLE', 'Clinic data could not be loaded right now.');
    }
    cachePublic(res);
    res.json(payload);
  });

  router.get('/clinic/info', async (req, res) => {
    const info = await loadInfo(supabase.publicClient());
    if (!info) throw new HttpError(404, 'NOT_FOUND', 'Clinic information has not been set up yet.');
    cachePublic(res);
    res.json(info);
  });

  router.get('/services', async (req, res) => {
    const featuredOnly = req.query.featured === 'true';
    cachePublic(res);
    res.json(await loadServices(supabase.publicClient(), { featuredOnly }));
  });

  router.get('/dentists', async (req, res) => {
    cachePublic(res);
    res.json(await loadDentists(supabase.publicClient()));
  });

  return router;
}
