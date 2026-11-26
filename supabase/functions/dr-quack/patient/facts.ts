// Live clinic facts placed straight into Dr. Quack's system prompt.
//
// "What services do you have?", "who are your dentists?" and "what time do
// you open?" are most of what people ask. Answered through tools, each one
// cost two model round trips (ask for the tool, then answer from it), which
// on Gemini's free tier was most of the wait. These rows are public and
// small, so they are read in parallel with the rate-limit check (tens of
// milliseconds) and the model answers in one round. The tools stay available
// for anything the summary leaves out.

type RunTool = (name: string, args?: Record<string, unknown>) => Promise<Record<string, any>>;

/** A slow database never holds up the reply: without facts, the model just uses its tools. */
const FACTS_TIMEOUT_MS = 1500;
const MAX_DESCRIPTION_CHARS = 140;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const peso = (value: unknown) =>
  `${Number(value ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} pesos`;

const clip = (text: unknown, max: number) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

const hhmm = (t: unknown) => String(t ?? '').slice(0, 5);

function describeHours(hours: unknown): string {
  if (!Array.isArray(hours) || !hours.length) return '';
  return hours
    .map((h: any) => {
      if (typeof h === 'string') return h;
      if (!h || typeof h !== 'object') return '';
      const label = h.day ?? h.days ?? h.label ?? '';
      const time = h.hours ?? h.time ?? (h.open || h.close ? `${h.open ?? ''}–${h.close ?? ''}` : '');
      return [label, time].filter(Boolean).join(' ');
    })
    .filter(Boolean)
    .join('; ');
}

export function formatClinicFacts({
  services,
  dentists,
  clinicInfo,
}: {
  services?: any[] | null;
  dentists?: any[] | null;
  clinicInfo?: Record<string, any> | null;
}): string {
  const lines: string[] = [];
  if (clinicInfo) {
    const hours = describeHours(clinicInfo.clinic_hours);
    if (clinicInfo.name) lines.push(`Clinic: ${clinicInfo.name}`);
    if (hours) lines.push(`Hours: ${hours}`);
    if (clinicInfo.address) lines.push(`Address: ${clinicInfo.address}`);
    if (clinicInfo.phone) lines.push(`Phone: ${clinicInfo.phone}`);
    if (clinicInfo.email) lines.push(`Email: ${clinicInfo.email}`);
  }
  if (services?.length) {
    lines.push('Services (name: fee, duration, about):');
    for (const s of services) {
      const about = clip(s.description, MAX_DESCRIPTION_CHARS);
      const duration = s.duration_minutes ? `, ${s.duration_minutes} min` : '';
      lines.push(`- ${s.name}: ${peso(s.price)}${duration}${about ? `. ${about}` : ''}`);
    }
  }
  if (dentists?.length) {
    lines.push('Dentists (name, specialty, weekly hours):');
    for (const d of dentists) {
      const days = (d.schedules ?? [])
        .slice()
        .sort((a: any, b: any) => a.day_of_week - b.day_of_week)
        .map((s: any) => `${DAYS[s.day_of_week] ?? s.day_of_week} ${hhmm(s.start_time)}–${hhmm(s.end_time)}`)
        .join(', ');
      const bio = clip(d.bio, 120);
      lines.push(
        `- ${d.full_name}${d.specialization ? ` (${d.specialization})` : ''}${days ? `: ${days}` : ''}${bio ? ` — ${bio}` : ''}`
      );
    }
  }
  return lines.join('\n');
}

/** Reads the public clinic rows side by side; returns '' when nothing arrives in time. */
export async function loadClinicFacts(runTool: RunTool, timeoutMs = FACTS_TIMEOUT_MS): Promise<string> {
  const settle = (p: Promise<Record<string, any>>) => p.catch(() => null);
  const work = Promise.all([
    settle(runTool('list_services')),
    settle(runTool('list_dentists')),
    settle(runTool('get_clinic_info')),
  ]).then(([services, dentists, info]) =>
    formatClinicFacts({
      services: services?.ok ? services.services : null,
      dentists: dentists?.ok ? dentists.dentists : null,
      clinicInfo: info?.ok ? info.clinicInfo : null,
    })
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(''), timeoutMs);
  });
  try {
    return await Promise.race([work.catch(() => ''), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
