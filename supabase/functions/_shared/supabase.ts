import { createClient } from '@supabase/supabase-js';
import { AppError } from './errors.ts';

type DenoLike = {
  env?: {
    get(key: string): string | undefined;
  };
};

export function getEnv(key: string): string | undefined {
  const deno = (globalThis as { Deno?: DenoLike }).Deno;
  if (deno?.env && typeof deno.env.get === 'function') {
    const v = deno.env.get(key);
    if (v !== undefined && v !== '') return v;
  }
  if (typeof process !== 'undefined' && process.env && process.env[key]) {
    return process.env[key];
  }
  return undefined;
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.get('authorization') ?? req.headers.get('Authorization');
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function createUserClient(
  req: Request,
  options?: { supabaseUrl?: string; supabaseAnonKey?: string }
) {
  const url =
    options?.supabaseUrl ??
    getEnv('SUPABASE_URL') ??
    getEnv('VITE_SUPABASE_URL');
  const anonKey =
    options?.supabaseAnonKey ??
    getEnv('SUPABASE_ANON_KEY') ??
    getEnv('VITE_SUPABASE_ANON_KEY');

  if (!url || !anonKey) {
    throw new AppError(
      'CONFIG_ERROR',
      'Supabase client configuration is missing.',
      500
    );
  }

  const token = extractBearerToken(req);
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      headers,
    },
  });
}

export function createServiceClient(options?: {
  supabaseUrl?: string;
  serviceRoleKey?: string;
}) {
  const url =
    options?.supabaseUrl ??
    getEnv('SUPABASE_URL') ??
    getEnv('VITE_SUPABASE_URL');
  const serviceKey =
    options?.serviceRoleKey ?? getEnv('SUPABASE_SERVICE_ROLE_KEY');

  if (!url || !serviceKey) {
    throw new AppError(
      'CONFIG_ERROR',
      'Service role client credentials are not configured.',
      500
    );
  }

  return createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
