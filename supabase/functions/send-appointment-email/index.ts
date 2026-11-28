import { requireWebhookOrAdmin } from '../_shared/auth.ts';
import { getCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts';
import { AppError, errorResponse, jsonResponse } from '../_shared/errors.ts';
import { createServiceClient, getEnv } from '../_shared/supabase.ts';
import { generateAppointmentIcs } from './ics.ts';
import { renderEmailTemplate } from './templates.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_RETRY_ATTEMPTS = 3;

export type EmailSendRequest = {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: Array<{ filename: string; content: string; contentType: string }>;
};

export type EmailSendResult = {
  id: string;
};

export type SendEmailFn = (
  payload: EmailSendRequest
) => Promise<EmailSendResult>;

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) {
    bin += String.fromCharCode(b);
  }
  return btoa(bin);
}

async function defaultResendEmail(payload: EmailSendRequest): Promise<EmailSendResult> {
  const apiKey = getEnv('RESEND_API_KEY');
  const from = getEnv('EMAIL_FROM') ?? 'DentaCare Clinic <appointments@dentacareclinic.ph>';

  if (!apiKey) {
    const err = new AppError('EMAIL_PROVIDER_UNCONFIGURED', 'RESEND_API_KEY is not configured.', 500);
    throw err;
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [payload.to],
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
      attachments: payload.attachments?.map((att) => ({
        filename: att.filename,
        content: toBase64(att.content),
      })),
    }),
  });

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    const err = new AppError(
      res.status >= 400 && res.status < 500 ? 'EMAIL_PERMANENT_FAILURE' : 'EMAIL_TRANSIENT_FAILURE',
      `Email provider rejected request (${res.status}): ${bodyText.slice(0, 160)}`,
      res.status
    );
    throw err;
  }

  const data = await res.json();
  return { id: String(data?.id ?? `resend-${Date.now()}`) };
}

function isPermanentHttpError(err: unknown): boolean {
  const status = Number(
    (err as { status?: number; statusCode?: number })?.status ??
      (err as { status?: number; statusCode?: number })?.statusCode ??
      0
  );
  return status >= 400 && status < 500;
}

export async function handler(
  req: Request,
  deps: {
    userClient?: any;
    serviceClient?: any;
    sendEmail?: SendEmailFn;
    webhookSecret?: string;
    now?: Date;
    allowedOrigins?: string[];
  } = {}
): Promise<Response> {
  const preflight = handleCorsPreflight(req, deps.allowedOrigins);
  if (preflight) return preflight;

  const corsHeaders = getCorsHeaders(req, deps.allowedOrigins);
  const url = new URL(req.url);

  try {
    if (req.method === 'GET' && url.pathname.endsWith('/health')) {
      return jsonResponse({ ok: true, service: 'send-appointment-email' }, 200, corsHeaders);
    }

    if (req.method !== 'POST') {
      throw new AppError('METHOD_NOT_ALLOWED', 'Only POST requests are supported.', 405);
    }

    const caller = await requireWebhookOrAdmin(req, deps.userClient, deps.webhookSecret);

    const body = await req.json().catch(() => ({}));
    const outboxId = body?.outboxId ? String(body.outboxId) : null;
    const forceImmediate = caller.mode === 'admin' && Boolean(body?.forceImmediate ?? outboxId);
    const allowAdminManualRetry = Boolean(caller.mode === 'admin' && outboxId && forceImmediate);
    const limit = Math.min(25, Math.max(1, Number(body?.limit ?? 10)));
    const now = deps.now ?? new Date();
    const nowIso = now.toISOString();

    const serviceClient = deps.serviceClient ?? createServiceClient();
    const sendEmail = deps.sendEmail ?? defaultResendEmail;

    let query = serviceClient
      .from('email_outbox')
      .select('*')
      .in('status', ['queued', 'failed'])
      .order('scheduled_for', { ascending: true })
      .limit(limit);

    if (!allowAdminManualRetry) {
      query = query.lt('attempts', MAX_RETRY_ATTEMPTS);
    }

    if (outboxId) {
      query = query.eq('id', outboxId);
    } else if (!forceImmediate) {
      query = query.lte('scheduled_for', nowIso);
    }

    const { data: candidates, error: listErr } = await query;
    if (listErr) {
      throw new AppError('OUTBOX_QUERY_FAILED', 'Unable to query email outbox.', 500);
    }

    const processed: Array<{ id: string; outcome: string; error?: string }> = [];

    for (const row of candidates ?? []) {
      const priorAttempts = Number(row.attempts ?? 0);
      const nextAttempt =
        allowAdminManualRetry && priorAttempts >= MAX_RETRY_ATTEMPTS
          ? 1
          : priorAttempts + 1;

      // Atomically claim the row so concurrent webhook/cron executions do not double-send.
      let claimQuery = serviceClient
        .from('email_outbox')
        .update({ status: 'sending', attempts: nextAttempt })
        .eq('id', row.id)
        .in('status', ['queued', 'failed']);

      if (!allowAdminManualRetry) {
        claimQuery = claimQuery.lt('attempts', MAX_RETRY_ATTEMPTS);
      }

      const { data: claimed, error: claimErr } = await claimQuery
        .select('*')
        .maybeSingle();

      if (claimErr || !claimed) {
        continue;
      }

      const payload = (claimed.payload ?? {}) as Record<string, unknown>;
      const email = String(claimed.recipient_email ?? '').trim();
      const isWalkInWithoutEmail = payload.type === 'walk-in' && !EMAIL_RE.test(email);
      const optedOut = payload.email_notifications === false;

      if (!EMAIL_RE.test(email) || isWalkInWithoutEmail || optedOut) {
        await serviceClient
          .from('email_outbox')
          .update({
            status: 'skipped',
            last_error: optedOut
              ? 'Patient opted out of email notifications.'
              : 'Walk-in or missing valid recipient email.',
          })
          .eq('id', claimed.id);

        processed.push({ id: claimed.id, outcome: 'skipped' });
        continue;
      }

      const rendered = renderEmailTemplate(claimed.template_key, {
        ...payload,
        recipient_name: claimed.recipient_name,
      });

      const attachments: EmailSendRequest['attachments'] = [];
      if (rendered.attachIcs && payload.starts_at) {
        const icsText = generateAppointmentIcs({
          appointmentId: claimed.appointment_id ?? undefined,
          summary: `DentaCare: ${String(payload.service_name ?? 'Dental Visit')}`,
          description: `Dentist: ${String(payload.dentist_name ?? 'DentaCare Dentist')}`,
          location: String(payload.clinic_address ?? 'DentaCare Clinic, Alangilan, Batangas, Philippines'),
          startsAt: String(payload.starts_at),
          endsAt: payload.ends_at ? String(payload.ends_at) : null,
          durationMinutes: Number(payload.duration_minutes ?? 30),
          method: rendered.icsMethod,
          status: rendered.icsStatus,
          now,
        });
        attachments.push({
          filename: 'invite.ics',
          content: icsText,
          contentType: 'text/calendar; charset=utf-8',
        });
      }

      try {
        const providerRes = await sendEmail({
          to: email,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          attachments,
        });

        await serviceClient
          .from('email_outbox')
          .update({
            status: 'sent',
            provider_message_id: providerRes.id,
            sent_at: nowIso,
            last_error: null,
          })
          .eq('id', claimed.id);

        if (claimed.appointment_id) {
          await serviceClient.from('appointment_events').insert({
            appointment_id: claimed.appointment_id,
            actor_id: caller.user?.id ?? null,
            event_type: 'email_sent',
            metadata: {
              outbox_id: claimed.id,
              template_key: claimed.template_key,
              provider_message_id: providerRes.id,
            },
          });
        }

        processed.push({ id: claimed.id, outcome: 'sent' });
      } catch (sendErr) {
        const errMsg =
          sendErr instanceof Error ? sendErr.message : 'Email provider request failed.';
        const permanent = isPermanentHttpError(sendErr);

        await serviceClient
          .from('email_outbox')
          .update({
            status: 'failed',
            attempts: permanent ? MAX_RETRY_ATTEMPTS : nextAttempt,
            last_error: errMsg.slice(0, 500),
          })
          .eq('id', claimed.id);

        if (claimed.appointment_id) {
          await serviceClient.from('appointment_events').insert({
            appointment_id: claimed.appointment_id,
            actor_id: caller.user?.id ?? null,
            event_type: 'email_failed',
            metadata: {
              outbox_id: claimed.id,
              template_key: claimed.template_key,
              permanent,
              attempts: permanent ? MAX_RETRY_ATTEMPTS : nextAttempt,
              error: errMsg.slice(0, 300),
            },
          });
        }

        processed.push({
          id: claimed.id,
          outcome: permanent ? 'failed_permanent' : 'failed_retryable',
          error: errMsg,
        });
      }
    }

    return jsonResponse(
      {
        ok: true,
        processedCount: processed.length,
        processed,
      },
      200,
      corsHeaders
    );
  } catch (err) {
    return errorResponse(err, corsHeaders);
  }
}

const denoRuntime = (
  globalThis as { Deno?: { serve?: (fn: (req: Request) => Promise<Response>) => void } }
).Deno;
if (typeof denoRuntime?.serve === 'function') {
  denoRuntime.serve((req: Request) => handler(req));
}
