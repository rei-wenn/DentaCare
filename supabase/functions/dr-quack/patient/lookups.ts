// Read helpers behind the patient tools: name-or-id lookups for open-time
// checks, Manila-time labels, and the human-readable lines on Confirm cards.
// Every query runs through the caller's own client, so RLS still applies.
import { AppError } from '../../_shared/errors.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DENTISTS_PER_SLOT_CHECK = 6;
/** Days searched for the next opening when no date is given. */
const NEXT_OPEN_SEARCH_DAYS = 14;

/** "Tue, Nov 25, 2026, 9:30 AM" in clinic time, so the model never converts UTC itself. */
export function manilaLabel(value: unknown): string | null {
  if (!value) return null;
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('en-US', {
    timeZone: 'Asia/Manila',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function manilaTime(value: unknown): string | null {
  if (!value) return null;
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
}

export function manilaToday(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
}

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function normalizeDate(value: unknown): string | null {
  const m = String(value ?? '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function nameMatches(candidate: unknown, query: string): boolean {
  const name = String(candidate ?? '').toLowerCase();
  const q = query
    .toLowerCase()
    .replace(/^(dr\.?|dra\.?|doctor)\s+/, '')
    .trim();
  if (!q) return false;
  return name.includes(q) || q.split(/\s+/).every((word) => name.includes(word));
}

/** Spelling-blind key: "Kasal me", "Casalme" and "Cassalme" all become "casalme". */
function soundKey(value: string): string {
  return value
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/ck|k|q/g, 'c')
    .replace(/z/g, 's')
    .replace(/y/g, 'i')
    .replace(/(.)\1+/g, '$1');
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

/** The ways someone might say a dentist's name: surname, first name, full name. */
function dentistKeys(fullName: unknown): string[] {
  const words = String(fullName ?? '')
    .toLowerCase()
    .replace(/^(dr|dra|doctor)\.?\s+/, '')
    .split(/\s+/)
    .filter(Boolean);
  const initial = words.map((w) => /^[a-z]\.?$/.test(w)).lastIndexOf(true);
  const names = words.filter((w) => !/^[a-z]\.?$/.test(w));
  const keys = new Set<string>([soundKey(names.join('')), ...names.map(soundKey)]);
  if (initial >= 0) keys.add(soundKey(words.slice(initial + 1).join('')));
  if (names.length > 1) keys.add(soundKey(names.slice(-2).join('')));
  return [...keys].filter((k) => k.length >= 3);
}

/**
 * Active dentists a spoken or typed name could mean, allowing for typos and
 * speech ("dr kasal me" finds Dr. Casalme). Extra words after the name
 * ("Montalbo tomorrow") are ignored.
 */
export function findDentistsByName<T extends { full_name?: unknown }>(dentists: T[], query: string): T[] {
  const exact = dentists.filter((d) => nameMatches(d.full_name, query));
  if (exact.length) return exact;
  const words = String(query)
    .toLowerCase()
    .replace(/^(dr|dra|doctor)\.?\s+/, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4);
  for (let n = words.length; n >= 1; n--) {
    const asked = soundKey(words.slice(0, n).join(''));
    if (asked.length < 3) continue;
    const allowed = asked.length >= 8 ? 2 : asked.length >= 5 ? 1 : 0;
    const found = dentists.filter((d) => dentistKeys(d.full_name).some((k) => editDistance(asked, k) <= allowed));
    if (found.length) return found;
  }
  return [];
}

const NOT_A_NAME = new Set(
  'is are was were be the a an of for to in on at and or who what which that this can could do does did will would should may might i you me my we our your here there quack available free near open working today tomorrow'.split(' ')
);

/** The name after "Dr."/"Doctor" in a question ("do you know who dr kasal me" → "kasal me"), if any. */
export function dentistNameInQuestion(message: string): string | null {
  const m = String(message)
    .toLowerCase()
    .match(/\b(?:dr|dra|doctor)\.?\s+([a-z][a-z .'-]{1,40})/);
  if (!m) return null;
  const name = m[1].split(/[?.!,]/)[0].trim();
  const first = name.split(/\s+/)[0];
  return name && !NOT_A_NAME.has(first) ? name : null;
}

/** "I couldn't find a dentist by that name. Our current dentists are A, B and C." */
export function unknownDentistReply(names: string[]): string {
  if (!names.length) return "I couldn't find a dentist by that name.";
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  return `I couldn't find a dentist by that name. Our current dentists are ${list}.`;
}

async function loadActive(userClient: any, table: 'services' | 'dentists', columns: string): Promise<any[]> {
  const { data, error } = await userClient
    .from(table)
    .select(columns)
    .eq('is_active', true)
    .order(table === 'services' ? 'name' : 'full_name');
  if (error) throw new AppError('TOOL_EXECUTION_FAILED', error.message, 500);
  return Array.isArray(data) ? data : [];
}

/**
 * Open times for a treatment on a date, for one dentist (by name or id) or
 * every active dentist. Lookups that miss come back as a plain explanation
 * with the valid choices, so the assistant can ask a sensible follow-up.
 */
export async function checkSlots(userClient: any, args: Record<string, unknown>, now: Date = new Date()) {
  const today = manilaToday(now);
  const rawDate = args.date == null ? '' : String(args.date).trim();
  const asked = rawDate ? normalizeDate(rawDate) : null;
  if (rawDate && !asked) {
    return { ok: false, error: 'Dates must look like YYYY-MM-DD.' };
  }
  if (asked && asked < today) {
    return { ok: true, date: asked, slots: [], note: 'That date has already passed.' };
  }

  const serviceRef = String(args.serviceId ?? args.service ?? '').trim();
  const services = await loadActive(userClient, 'services', 'id, name, duration_minutes, price');
  const service = UUID_RE.test(serviceRef)
    ? services.find((s) => s.id === serviceRef) ?? { id: serviceRef, name: 'Selected treatment' }
    : services.find((s) => nameMatches(s.name, serviceRef));
  if (!service) {
    return {
      ok: false,
      error: serviceRef ? `No active treatment matches "${serviceRef}".` : 'A treatment is needed to check open times.',
      availableServices: services.map((s) => s.name),
    };
  }

  const dentistRef = String(args.dentistId ?? args.dentist ?? '').trim();
  const dentists = await loadActive(userClient, 'dentists', 'id, full_name, specialization');
  let chosen: any[];
  if (!dentistRef) {
    chosen = dentists.slice(0, MAX_DENTISTS_PER_SLOT_CHECK);
  } else if (UUID_RE.test(dentistRef)) {
    chosen = [dentists.find((d) => d.id === dentistRef) ?? { id: dentistRef, full_name: 'Selected dentist' }];
  } else {
    chosen = findDentistsByName(dentists, dentistRef);
    if (!chosen.length) {
      return {
        ok: false,
        error: `No active dentist matches "${dentistRef}".`,
        availableDentists: dentists.map((d) => d.full_name),
      };
    }
  }

  // No date given ("book me with Dr. De Guzman"): the next day with an opening.
  const datesToTry = asked ? [asked] : Array.from({ length: NEXT_OPEN_SEARCH_DAYS }, (_, i) => addDays(today, i));
  let date = datesToTry[0];
  let byDentist: DentistSlots[] = [];
  for (const candidate of datesToTry) {
    date = candidate;
    byDentist = await slotsForDate(userClient, chosen, service.id, candidate);
    if (byDentist.some((r) => r.slots.length)) break;
  }

  const slots = byDentist.flatMap((r) =>
    r.slots.map((slot) => ({ ...slot, dentistId: r.dentist.id, dentistName: r.dentist.full_name }))
  );

  let alternatives: unknown[] = [];
  if (!slots.length && args.startsAt && chosen.length === 1) {
    try {
      const altRes = await userClient.rpc('suggest_alternative_dentists', {
        p_dentist_id: chosen[0].id,
        p_starts_at: args.startsAt,
        p_service_id: service.id,
      });
      if (!altRes?.error && Array.isArray(altRes?.data)) alternatives = altRes.data;
    } catch {
      // Optional helper; absent in minimal environments.
    }
  }

  const result: Record<string, unknown> = {
    ok: true,
    date,
    timezone: 'Asia/Manila',
    service: {
      id: service.id,
      name: service.name,
      duration_minutes: service.duration_minutes ?? null,
      price: service.price ?? null,
    },
    byDentist,
    slots,
    alternatives,
  };
  if (!asked) {
    result.searchedFrom = today;
    if (!slots.length) result.note = `No openings in the next ${NEXT_OPEN_SEARCH_DAYS} days.`;
  }
  return result;
}

/** The clinic's booking page; ?dentist= / ?service= / ?date= are preselected there. */
export const BOOKING_PAGE = 'pages/appointment.html';

/**
 * A link to the booking page with the named dentist (and treatment, if given)
 * already picked. Dr. Quack hands people this instead of booking in the chat.
 */
export async function bookingPageLink(userClient: any, args: Record<string, unknown>) {
  const dentistRef = String(args.dentistId ?? args.dentist ?? '').trim();
  const serviceRef = String(args.serviceId ?? args.service ?? '').trim();

  let dentist: any = null;
  if (dentistRef) {
    const dentists = await loadActive(userClient, 'dentists', 'id, full_name, specialization');
    const matches = UUID_RE.test(dentistRef)
      ? dentists.filter((d) => d.id === dentistRef)
      : findDentistsByName(dentists, dentistRef);
    if (matches.length !== 1) {
      return {
        ok: false,
        error: matches.length
          ? `More than one dentist matches "${dentistRef}". Ask which one they mean.`
          : `No active dentist matches "${dentistRef}".`,
        availableDentists: (matches.length ? matches : dentists).map((d) => d.full_name),
      };
    }
    dentist = matches[0];
  }

  let service: any = null;
  if (serviceRef) {
    const services = await loadActive(userClient, 'services', 'id, name, duration_minutes, price');
    // An unknown treatment isn't worth stopping for: the page lets them pick one.
    service = UUID_RE.test(serviceRef)
      ? services.find((s) => s.id === serviceRef) ?? null
      : services.find((s) => nameMatches(s.name, serviceRef)) ?? null;
  }

  const date = normalizeDate(args.date);
  const query = new URLSearchParams();
  if (dentist) query.set('dentist', dentist.id);
  if (service) query.set('service', service.id);
  if (date) query.set('date', date);
  const qs = query.toString();
  return {
    ok: true,
    url: qs ? `${BOOKING_PAGE}?${qs}` : BOOKING_PAGE,
    dentist: dentist ? { id: dentist.id, full_name: dentist.full_name } : null,
    service: service ? { id: service.id, name: service.name } : null,
    date,
    instruction:
      'A button to this booking page is shown under your reply. Tell the person you are taking them to the booking page where they pick the time and confirm. Do not book it for them and do not list times.',
  };
}

type DentistSlots = { dentist: { id: string; full_name: string }; slots: any[]; error?: string };

/** Open times on one date for each chosen dentist, asked for all of them at once. */
async function slotsForDate(userClient: any, chosen: any[], serviceId: string, date: string): Promise<DentistSlots[]> {
  return Promise.all(
    chosen.map(async (dentist): Promise<DentistSlots> => {
      const entry: DentistSlots = { dentist: { id: dentist.id, full_name: dentist.full_name }, slots: [] };
      const { data, error } = await userClient.rpc('get_available_slots', {
        p_dentist_id: dentist.id,
        p_date: date,
        p_service_id: serviceId,
      });
      if (error) {
        entry.error = error.message;
        return entry;
      }
      entry.slots = (Array.isArray(data) ? data : [])
        .filter((s: any) => s && s.is_available !== false && (s.slot_start || s.starts_at))
        .map((s: any) => {
          const startsAt = s.slot_start ?? s.starts_at;
          return { startsAt, endsAt: s.slot_end ?? s.ends_at ?? null, time: manilaTime(startsAt) };
        });
      return entry;
    })
  );
}

/** Human-readable lines for the on-screen Confirm card. Best effort: never blocks the action. */
export async function describePendingAction(
  userClient: any,
  toolName: string,
  args: Record<string, unknown>
): Promise<Array<{ label: string; value: string }>> {
  const details: Array<{ label: string; value: string }> = [];
  const lookup = async (table: string, columns: string, id: unknown): Promise<any> => {
    if (!id || typeof userClient?.from !== 'function') return null;
    try {
      const { data } = await userClient.from(table).select(columns).eq('id', id).maybeSingle();
      return data ?? null;
    } catch {
      return null;
    }
  };

  try {
    if (toolName === 'book_appointment' || toolName === 'reschedule_my_appointment') {
      if (toolName === 'reschedule_my_appointment') {
        const appt = await lookup('appointments', 'id, starts_at, service:services(name)', args.appointmentId);
        const was = manilaLabel(appt?.starts_at);
        if (was) details.push({ label: 'Currently', value: `${appt.service?.name ?? 'Visit'} · ${was}` });
      }
      const service = await lookup('services', 'id, name', args.serviceId);
      const dentist = await lookup('dentists', 'id, full_name', args.dentistId);
      if (service?.name) details.push({ label: 'Treatment', value: service.name });
      if (dentist?.full_name) details.push({ label: 'Dentist', value: dentist.full_name });
      const when = manilaLabel(args.startsAt);
      if (when) details.push({ label: toolName === 'book_appointment' ? 'When' : 'New time', value: when });
    } else if (toolName === 'cancel_my_appointment') {
      const appt = await lookup(
        'appointments',
        'id, starts_at, service:services(name), dentist:dentists!appointments_dentist_id_fkey(full_name)',
        args.appointmentId
      );
      if (appt) {
        details.push({ label: 'Visit', value: appt.service?.name ?? 'Appointment' });
        if (appt.dentist?.full_name) details.push({ label: 'Dentist', value: appt.dentist.full_name });
        const when = manilaLabel(appt.starts_at);
        if (when) details.push({ label: 'When', value: when });
      }
    } else if (toolName === 'submit_clinic_inquiry') {
      if (args.name) details.push({ label: 'Name', value: String(args.name) });
      if (args.email) details.push({ label: 'Email', value: String(args.email) });
      if (args.message) details.push({ label: 'Message', value: String(args.message).slice(0, 200) });
    }
  } catch {
    // Details are a convenience only.
  }
  return details;
}
