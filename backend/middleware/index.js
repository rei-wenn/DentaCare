// Express middleware: logging, security headers, rate limiting, login check,
// 404s and the single error handler.
import path from 'node:path';
import { HttpError, unauthorized } from '../lib/http-error.js';

// ---------- Request log: "GET /api/services 200 12ms" ----------
export function requestLogger({ silent = false } = {}) {
  return (req, res, next) => {
    if (silent) return next();
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      if (req.originalUrl.startsWith('/api') || res.statusCode >= 400) {
        console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(0)}ms`);
      }
    });
    next();
  };
}

// ---------- Basic security headers ----------
export function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // geolocation=(self): the contact page's "Locate me" button needs it.
    // An empty list "()" would block it before the browser even asks.
    // Never add microphone=() here: Robi's voice and wake word use the mic.
    'Permissions-Policy': 'geolocation=(self), payment=()',
  });
  next();
}

// ---------- Simple in-memory rate limit (per IP address) ----------
export function rateLimit({ windowMs = 60_000, max = 5 } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || 'unknown';
    const entry = hits.get(key);
    if (!entry || now - entry.start > windowMs) {
      hits.set(key, { start: now, count: 1 });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.start + windowMs - now) / 1000)));
      return next(new HttpError(429, 'RATE_LIMITED', 'Too many requests. Please wait a minute, then try again.'));
    }
    next();
  };
}

// ---------- Login check: reads "Authorization: Bearer <token>" ----------
export function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const match = header.match(/^Bearer\s+(\S+)$/i);
  if (!match) return next(unauthorized());
  req.accessToken = match[1];
  next();
}

// ---------- 404s ----------
export function apiNotFound(req, res, next) {
  next(new HttpError(404, 'NOT_FOUND', `No API route for ${req.method} ${req.originalUrl}.`));
}

export function pageNotFound(frontendDir) {
  return (req, res) => {
    res.status(404).sendFile(path.join(frontendDir, '404.html'));
  };
}

// ---------- One error handler for every route ----------
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  // Body was not valid JSON, or was too large
  if (err?.type === 'entity.parse.failed') {
    err = new HttpError(400, 'INVALID_JSON', 'The request body is not valid JSON.');
  } else if (err?.type === 'entity.too.large') {
    err = new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.');
  }

  const known = err instanceof HttpError;
  const status = known ? err.status : 500;
  if (!known) console.error('[api] Unexpected error:', err);

  const body = {
    error: {
      code: known ? err.code : 'INTERNAL_ERROR',
      // Never leak stack traces or internal messages for unexpected errors.
      message: known ? err.message : 'Something went wrong on the server. Please try again.',
    },
  };
  if (known && err.details) body.error.details = err.details;
  res.status(status).json(body);
}
