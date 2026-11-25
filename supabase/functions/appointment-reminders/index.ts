import { verifyWebhookSecret } from '../_shared/auth.ts';
import { getCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts';
import { AppError, errorResponse, jsonResponse } from '../_shared/errors.ts';
import { createServiceClient } from '../_shared/supabase.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function handler(
  req: Request,
  deps: {
    serviceClient?: any;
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
      return jsonResponse({ ok: true, service: 'appointment-reminders' }, 200, corsHeaders);
    }

    if (!verifyWebhookSecret(req, deps.webhookSecret)) {
      throw new AppError(
        'UNAUTHORIZED',
        'Valid webhook secret is required for appointment reminders.',
        401
      );
    }

    if (req.method !== 'POST') {
      throw new AppError('METHOD_NOT_ALLOWED', 'Only POST requests are supported.', 405);
    }

    const now = deps.now ?? new Date();
    const windowStart = new Date(now.getTime() + 23 * 3600_000).toISOString();
    const windowEnd = new Date(now.getTime() + 25 * 3600_000).toISOString();
    const nowIso = now.toISOString();

    const serviceClient = deps.serviceClient ?? createServiceClient();

    const { data: appointments, error: queryErr } = await serviceClient
      .from('appointments')
      .select(
        'id, starts_at, ends_at, type, notes, reminder_sent_at, patient:profiles(id, full_name, email, email_notifications, reminder_notifications), dentist:dentists!appointments_dentist_id_fkey(full_name), service:services(name, duration_minutes)'
      )
      .eq('status', 'confirmed')
      .is('reminder_sent_at', null)
      .gte('starts_at', windowStart)
      .lte('starts_at', windowEnd);

    if (queryErr) {
      throw new AppError('REMINDER_QUERY_FAILED', 'Unable to query upcoming appointments.', 500);
    }

    let queued = 0;
    let skipped = 0;

    for (const appt of appointments ?? []) {
      const patient = Array.isArray(appt.patient) ? appt.patient[0] : appt.patient;
      const dentist = Array.isArray(appt.dentist) ? appt.dentist[0] : appt.dentist;
      const service = Array.isArray(appt.service) ? appt.service[0] : appt.service;

      const email = String(patient?.email ?? '').trim();
      const canEmail =
        EMAIL_RE.test(email) &&
        patient?.email_notifications !== false &&
        patient?.reminder_notifications !== false;

      if (!canEmail) {
        skipped += 1;
        continue;
      }

      const eventVersion = `reminder_24h:${String(appt.starts_at)}`;
      const { error: insertErr } = await serviceClient.from('email_outbox').insert({
        appointment_id: appt.id,
        recipient_email: email,
        recipient_name: patient?.full_name ?? 'Valued Patient',
        template_key: 'appt_reminder_24h',
        event_version: eventVersion,
        status: 'queued',
        scheduled_for: nowIso,
        payload: {
          patient_name: patient?.full_name ?? 'Valued Patient',
          service_name: service?.name ?? 'Dental Appointment',
          dentist_name: dentist?.full_name ?? 'DentaCare Dentist',
          duration_minutes: service?.duration_minutes ?? 30,
          starts_at: appt.starts_at,
          ends_at: appt.ends_at ?? null,
          notes: appt.notes ?? null,
          type: appt.type ?? 'scheduled',
          email_notifications: true,
        },
      });

      if (!insertErr) {
        await serviceClient
          .from('appointments')
          .update({ reminder_sent_at: nowIso })
          .eq('id', appt.id);
        queued += 1;
      }
    }

    return jsonResponse(
      {
        ok: true,
        windowStart,
        windowEnd,
        scanned: (appointments ?? []).length,
        queued,
        skipped,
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
