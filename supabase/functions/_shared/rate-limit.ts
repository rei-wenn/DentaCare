import { AppError } from './errors.ts';

type RateLimitBucket = {
  bucket_key: string;
  window_start: string;
  request_count: number;
};

type RateLimitResult = {
  allowed: true;
  remaining: number;
  count: number;
};

const memoryBuckets = new Map<string, RateLimitBucket>();

export function resetRateLimitMemory(): void {
  memoryBuckets.clear();
}

export async function hashIdentifier(value: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(String(value || 'anonymous'))
  );
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function checkRateLimit({
  serviceClient,
  bucketKey,
  maxRequests,
  windowMs = 3600_000,
  now = new Date(),
}: {
  serviceClient?: {
    from: (table: string) => any;
  } | null;
  bucketKey: string;
  maxRequests: number;
  windowMs?: number;
  now?: Date;
}): Promise<RateLimitResult> {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  // Database-backed rate limiting when a serviceClient is available
  if (serviceClient && typeof serviceClient.from === 'function') {
    const { data: existing, error: selError } = await serviceClient
      .from('ai_rate_limits')
      .select('bucket_key, window_start, request_count')
      .eq('bucket_key', bucketKey)
      .maybeSingle();

    if (!selError) {
      if (!existing || nowMs - new Date(existing.window_start).getTime() >= windowMs) {
        const { error: upError } = await serviceClient
          .from('ai_rate_limits')
          .upsert(
            { bucket_key: bucketKey, window_start: nowIso, request_count: 1 },
            { onConflict: 'bucket_key' }
          );
        if (!upError) {
          return {
            allowed: true,
            remaining: Math.max(0, maxRequests - 1),
            count: 1,
          };
        }
      } else {
        const currentCount = Number(existing.request_count ?? 0);
        if (currentCount >= maxRequests) {
          const retryAfterSeconds = Math.max(
            1,
            Math.ceil((new Date(existing.window_start).getTime() + windowMs - nowMs) / 1000)
          );
          throw new AppError(
            'RATE_LIMITED',
            'Rate limit exceeded. Please wait before trying again.',
            429,
            { limit: maxRequests, retryAfterSeconds }
          );
        }

        const nextCount = currentCount + 1;
        await serviceClient
          .from('ai_rate_limits')
          .update({ request_count: nextCount })
          .eq('bucket_key', bucketKey);

        return {
          allowed: true,
          remaining: Math.max(0, maxRequests - nextCount),
          count: nextCount,
        };
      }
    }
  }

  // Process-local fallback (used during offline unit tests or when service key is unset)
  const mem = memoryBuckets.get(bucketKey);
  if (!mem || nowMs - new Date(mem.window_start).getTime() >= windowMs) {
    memoryBuckets.set(bucketKey, {
      bucket_key: bucketKey,
      window_start: nowIso,
      request_count: 1,
    });
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - 1),
      count: 1,
    };
  }

  if (mem.request_count >= maxRequests) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((new Date(mem.window_start).getTime() + windowMs - nowMs) / 1000)
    );
    throw new AppError(
      'RATE_LIMITED',
      'Rate limit exceeded. Please wait before trying again.',
      429,
      { limit: maxRequests, retryAfterSeconds }
    );
  }

  mem.request_count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - mem.request_count),
    count: mem.request_count,
  };
}
