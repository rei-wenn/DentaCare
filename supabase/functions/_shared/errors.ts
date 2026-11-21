// Normalized JSON error and response helpers for Supabase Edge Functions.
// Uses erasable TypeScript syntax so it runs in both Deno and Node.js v24+.

export class AppError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    status = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

export function errorResponse(
  err: unknown,
  corsHeaders: Record<string, string> = {}
): Response {
  if (err instanceof AppError) {
    const errorBody: Record<string, unknown> = {
      code: err.code,
      message: err.message,
    };
    if (err.details) {
      errorBody.details = err.details;
    }
    return jsonResponse({ ok: false, error: errorBody }, err.status, corsHeaders);
  }

  console.error('[Edge Function Error]', err);
  return jsonResponse(
    {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected server error occurred.',
      },
    },
    500,
    corsHeaders
  );
}
