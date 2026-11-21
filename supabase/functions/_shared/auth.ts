import { AppError } from './errors.ts';
import { createUserClient, extractBearerToken, getEnv } from './supabase.ts';

export type CallerProfile = {
  id: string;
  username: string | null;
  full_name: string | null;
  email: string | null;
  role: string;
  phone?: string | null;
  age?: number | null;
};

export type CallerContext = {
  user: { id: string; email?: string | null } | null;
  profile: CallerProfile | null;
  isAdmin: boolean;
  token: string | null;
};

type SupabaseLike = ReturnType<typeof createUserClient>;

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  if (bufA.length !== bufB.length) return false;
  let diff = 0;
  for (let i = 0; i < bufA.length; i++) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}

export function verifyWebhookSecret(
  req: Request,
  expectedSecret?: string
): boolean {
  const incoming = req.headers.get('x-webhook-secret');
  const expected = expectedSecret ?? getEnv('INTERNAL_WEBHOOK_SECRET');
  if (!incoming || !expected) return false;
  return constantTimeEqual(incoming, expected);
}

function isAnonToken(token: string | null, anonKeyOverride?: string): boolean {
  if (!token) return true;
  const anonKey = anonKeyOverride ?? getEnv('SUPABASE_ANON_KEY') ?? getEnv('VITE_SUPABASE_ANON_KEY');
  if (anonKey && token === anonKey) return true;
  if (token.startsWith('sb_publishable_')) return true;
  return false;
}

export async function getCallerProfile(
  req: Request,
  userClient?: SupabaseLike,
  anonKeyOverride?: string
): Promise<CallerContext> {
  const token = extractBearerToken(req);
  if (isAnonToken(token, anonKeyOverride)) {
    return { user: null, profile: null, isAdmin: false, token: null };
  }

  const client = userClient ?? createUserClient(req);
  const { data: userData, error: authError } = await client.auth.getUser(token!);
  if (authError || !userData?.user) {
    throw new AppError(
      'UNAUTHORIZED',
      'Invalid or expired authentication token.',
      401
    );
  }

  const { data: profile, error: profileError } = await client
    .from('profiles')
    .select('id, username, full_name, email, role, phone, age')
    .eq('id', userData.user.id)
    .single();

  if (profileError && profileError.code !== 'PGRST116') {
    throw new AppError(
      'PROFILE_LOOKUP_FAILED',
      'Unable to verify caller profile.',
      500
    );
  }

  const typedProfile = (profile as CallerProfile | null) ?? null;
  return {
    user: userData.user,
    profile: typedProfile,
    isAdmin: typedProfile?.role === 'admin',
    token,
  };
}

export async function requireAdmin(
  req: Request,
  userClient?: SupabaseLike,
  anonKeyOverride?: string
): Promise<{
  user: { id: string; email?: string | null };
  profile: CallerProfile;
  token: string;
}> {
  const token = extractBearerToken(req);
  if (isAnonToken(token, anonKeyOverride)) {
    throw new AppError('UNAUTHORIZED', 'Authentication token required.', 401);
  }

  const caller = await getCallerProfile(req, userClient, anonKeyOverride);
  if (!caller.user) {
    throw new AppError('UNAUTHORIZED', 'Authentication token required.', 401);
  }
  if (!caller.isAdmin || !caller.profile) {
    throw new AppError('FORBIDDEN', 'Admin access required.', 403);
  }

  return {
    user: caller.user,
    profile: caller.profile,
    token: caller.token!,
  };
}

export async function requireWebhookOrAdmin(
  req: Request,
  userClient?: SupabaseLike,
  expectedSecret?: string
): Promise<
  | { mode: 'webhook'; user: null; profile: null }
  | {
      mode: 'admin';
      user: { id: string; email?: string | null };
      profile: CallerProfile;
    }
> {
  if (verifyWebhookSecret(req, expectedSecret)) {
    return { mode: 'webhook', user: null, profile: null };
  }

  const providedSecret = req.headers.get('x-webhook-secret');
  const bearer = extractBearerToken(req);
  if (providedSecret && !bearer) {
    throw new AppError('UNAUTHORIZED', 'Invalid webhook secret.', 401);
  }

  const admin = await requireAdmin(req, userClient);
  return { mode: 'admin', user: admin.user, profile: admin.profile };
}
