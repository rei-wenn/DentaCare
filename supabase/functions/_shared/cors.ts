import { AppError, errorResponse } from './errors.ts';
import { getEnv } from './supabase.ts';

const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:8080',
  'http://127.0.0.1:8080',
  'http://localhost:8090',
  'http://127.0.0.1:8090',
  'https://dentacare.clinic',
];

export function getAllowedOrigins(envOverride?: string): string[] {
  const raw = envOverride ?? getEnv('ALLOWED_ORIGINS');
  if (!raw || !raw.trim()) {
    return [...DEFAULT_ALLOWED_ORIGINS];
  }
  const parsed = raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return parsed.length ? parsed : [...DEFAULT_ALLOWED_ORIGINS];
}

/**
 * A local dev server opened from another device or a VM adapter
 * (http://192.168.56.1:8080, http://10.0.0.5:8090): plain http on a
 * private-network address and one of the dev ports. Without this the browser
 * blocked every Dr. Quack message from such an address and the widget fell
 * back to its offline answers. Auth is by JWT header, not cookies, so this
 * opens no session to another site. ALLOWED_ORIGINS_PRIVATE_DEV=false turns it off.
 */
const DEV_PORTS = new Set(['8080', '8090']);

export function isPrivateDevOrigin(origin: string): boolean {
  if ((getEnv('ALLOWED_ORIGINS_PRIVATE_DEV') ?? '').trim().toLowerCase() === 'false') return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' || !DEV_PORTS.has(url.port)) return false;
  const host = url.hostname;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export function isOriginAllowed(
  origin: string | null,
  allowedOrigins?: string[]
): boolean {
  if (!origin) return true; // Server-to-server (pg_net / pg_cron / curl)
  const list = allowedOrigins ?? getAllowedOrigins();
  const normalized = origin.trim().replace(/\/+$/, '');
  return list.includes(normalized) || isPrivateDevOrigin(normalized);
}

export function getCorsHeaders(
  req: Request,
  allowedOrigins?: string[]
): Record<string, string> {
  const origin = req.headers.get('origin');
  const list = allowedOrigins ?? getAllowedOrigins();
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-webhook-secret, x-session-token, x-assistant-role',
  };

  if (origin && isOriginAllowed(origin, list)) {
    headers['Access-Control-Allow-Origin'] = origin.trim().replace(/\/+$/, '');
  }

  return headers;
}

export function handleCorsPreflight(
  req: Request,
  allowedOrigins?: string[]
): Response | null {
  if (req.method !== 'OPTIONS') return null;
  const origin = req.headers.get('origin');
  const list = allowedOrigins ?? getAllowedOrigins();
  if (origin && !isOriginAllowed(origin, list)) {
    return errorResponse(
      new AppError('CORS_FORBIDDEN', 'Origin not allowed.', 403),
      { Vary: 'Origin' }
    );
  }
  return new Response(null, {
    status: 204,
    headers: getCorsHeaders(req, list),
  });
}
