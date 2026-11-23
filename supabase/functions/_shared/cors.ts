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

export function isOriginAllowed(
  origin: string | null,
  allowedOrigins?: string[]
): boolean {
  if (!origin) return true; // Server-to-server (pg_net / pg_cron / curl)
  const list = allowedOrigins ?? getAllowedOrigins();
  const normalized = origin.trim().replace(/\/+$/, '');
  return list.includes(normalized);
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
