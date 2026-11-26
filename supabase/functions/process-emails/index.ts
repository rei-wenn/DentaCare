// process-emails: sends queued patient appointment emails from email_outbox through Gmail SMTP.
//
// Called every minute by pg_cron (see supabase/setup/process_emails_cron.sql) with the
// x-webhook-secret header. Each run:
//   1. takes up to 5 rows with status 'queued' whose scheduled_for has passed,
//   2. claims each row (queued -> sending) so overlapping runs never send twice,
//   3. fills in patient / service / dentist names from the appointment and renders the
//      clinic's HTML template (the same one send-appointment-email uses),
//   4. sends it with Nodemailer via smtp.gmail.com:465,
//   5. marks the row 'sent' (sent_at = now) or 'failed' (last_error).
//
// Secrets: GMAIL_USER, GMAIL_APP_PASSWORD, INTERNAL_WEBHOOK_SECRET,
//          EMAIL_FROM_NAME (optional, default "DentaCare Clinic").

import { verifyWebhookSecret } from '../_shared/auth.ts';
import { AppError, errorResponse, jsonResponse } from '../_shared/errors.ts';
import { createServiceClient, getEnv } from '../_shared/supabase.ts';
import { generateAppointmentIcs } from '../send-appointment-email/ics.ts';
import { renderEmailTemplate } from '../send-appointment-email/templates.ts';

const BATCH_SIZE = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type MailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: Array<{ filename: string; content: string; contentType: string }>;
};

export type SendMailFn = (message: MailMessage) => Promise<{ id: string }>;

// Gmail transport. Supabase blocks outbound port 587, so this uses implicit TLS on 465.
export async function createGmailSender(): Promise<SendMailFn> {
  const user = getEnv('GMAIL_USER');
  // App Passwords are displayed with spaces ("abcd efgh ijkl mnop"); SMTP wants them without.
  const pass = getEnv('GMAIL_APP_PASSWORD')?.replace(/\s+/g, '');
  if (!user || !pass) {
    throw new AppError(
      'EMAIL_PROVIDER_UNCONFIGURED',
      'GMAIL_USER and GMAIL_APP_PASSWORD secrets are not set.',
      500
    );
  }

  // Loaded at run time on Supabase (Deno); the Node test suite injects a fake sender instead.
  const { default: nodemailer } = await import('npm:nodemailer@6.9.16');
  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass },
  });
  const from = `${getEnv('EMAIL_FROM_NAME') ?? 'DentaCare Clinic'} <${user}>`;

  return async (message) => {
    const info = await transporter.sendMail({
      from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      attachments: (message.attachments ?? []).map((att) => ({
        filename: att.filename,
        content: att.content,
        contentType: att.contentType,
      })),
    });
    return { id: String(info?.messageId ?? `gmail-${Date.now()}`) };
  };
}

type AppointmentDetails = {
  starts_at?: string | null;
  ends_at?: string | null;
  status?: string | null;
  type?: string | null;
  notes?: string | null;
  walk_in_name?: string | null;
  patient?: { full_name?: string | null; username?: string | null } | null;
  dentist?: { full_name?: string | null } | null;
  service?: { name?: string | null; duration_minutes?: number | null } | null;
};

// The live trigger's payload only carries ids, status and time, so the names come from here.
async function loadAppointment(client: any, appointmentId: unknown): Promise<AppointmentDetails | null> {
  if (!appointmentId) return null;
  const { data, error } = await client
    .from('appointments')
    .select(
      'starts_at, ends_at, status, type, notes, walk_in_name, ' +
        'patient:profiles(full_name, username), ' +
        'dentist:dentists!appointments_dentist_id_fkey(full_name), ' +
        'service:services(name, duration_minutes)'
    )
    .eq('id', String(appointmentId))
    .maybeSingle();
  if (error) return null; // still send, with the generic wording from the payload
  return data ?? null;
}

export function buildEmailPayload(
  payload: Record<string, unknown>,
  appt: AppointmentDetails | null
): Record<string, unknown> {
  const pick = (...values: unknown[]) =>
    values.find((v) => v !== undefined && v !== null && v !== '') ?? undefined;
  return {
    ...payload,
    patient_name: pick(
      payload.patient_name,
      appt?.patient?.full_name,
      appt?.patient?.username,
      appt?.walk_in_name,
      'Valued Patient'
    ),
    service_name: pick(payload.service_name, appt?.service?.name, 'Dental Visit'),
    dentist_name: pick(payload.dentist_name, appt?.dentist?.full_name, 'DentaCare Dentist'),
    duration_minutes: pick(payload.duration_minutes, appt?.service?.duration_minutes, 30),
    // The payload records the status and time at the moment of the change; keep those.
    starts_at: pick(payload.starts_at, appt?.starts_at),
    ends_at: pick(payload.ends_at, appt?.ends_at),
    status: pick(payload.status, appt?.status),
    type: pick(payload.type, appt?.type, 'online'),
    notes: pick(payload.notes, appt?.notes),
  };
}

export async function handler(
  req: Request,
  deps: { serviceClient?: any; sendMail?: SendMailFn; webhookSecret?: string; now?: Date } = {}
): Promise<Response> {
  try {
    if (req.method !== 'POST') {
      throw new AppError('METHOD_NOT_ALLOWED', 'Only POST requests are supported.', 405);
    }
    if (!verifyWebhookSecret(req, deps.webhookSecret)) {
      throw new AppError('UNAUTHORIZED', 'Missing or invalid x-webhook-secret.', 401);
    }

    const client = deps.serviceClient ?? createServiceClient();
    const now = deps.now ?? new Date();
    const nowIso = now.toISOString();

    const { data: rows, error: listErr } = await client
      .from('email_outbox')
      .select('*')
      .eq('status', 'queued')
      .lte('scheduled_for', nowIso)
      .order('scheduled_for', { ascending: true })
      .limit(BATCH_SIZE);
    if (listErr) {
      throw new AppError('OUTBOX_QUERY_FAILED', `Unable to read email_outbox: ${listErr.message}`, 500);
    }
    if (!rows?.length) {
      return jsonResponse({ ok: true, processedCount: 0, processed: [] }, 200);
    }

    // Connect to Gmail only when there is something to send.
    const sendMail = deps.sendMail ?? (await createGmailSender());
    const processed: Array<{ id: string; outcome: 'sent' | 'failed' | 'skipped'; error?: string }> = [];

    for (const row of rows) {
      // Claim the row; if another run already took it, skip.
      const { data: claimed } = await client
        .from('email_outbox')
        .update({ status: 'sending', attempts: Number(row.attempts ?? 0) + 1 })
        .eq('id', row.id)
        .eq('status', 'queued')
        .select('*')
        .maybeSingle();
      if (!claimed) continue;

      const to = String(claimed.recipient_email ?? '').trim();
      const rawPayload = (claimed.payload ?? {}) as Record<string, unknown>;

      if (!EMAIL_RE.test(to) || rawPayload.email_notifications === false) {
        const reason = !EMAIL_RE.test(to)
          ? 'No valid recipient email.'
          : 'Patient opted out of email notifications.';
        await client.from('email_outbox').update({ status: 'skipped', last_error: reason }).eq('id', claimed.id);
        processed.push({ id: claimed.id, outcome: 'skipped', error: reason });
        continue;
      }

      try {
        const appt = await loadAppointment(client, claimed.appointment_id ?? rawPayload.appointment_id);
        const payload = buildEmailPayload(rawPayload, appt);
        const rendered = renderEmailTemplate(String(claimed.template_key ?? ''), {
          ...payload,
          recipient_name: claimed.recipient_name ?? payload.patient_name,
        });

        const attachments: MailMessage['attachments'] = [];
        if (rendered.attachIcs && payload.starts_at) {
          attachments.push({
            filename: 'invite.ics',
            contentType: 'text/calendar; charset=utf-8',
            content: generateAppointmentIcs({
              appointmentId: claimed.appointment_id ?? undefined,
              summary: `DentaCare: ${String(payload.service_name)}`,
              description: `Dentist: ${String(payload.dentist_name)}`,
              location: 'DentaCare Clinic, Alangilan, Batangas, Philippines',
              startsAt: String(payload.starts_at),
              endsAt: payload.ends_at ? String(payload.ends_at) : null,
              durationMinutes: Number(payload.duration_minutes ?? 30),
              method: rendered.icsMethod,
              status: rendered.icsStatus,
              now,
            }),
          });
        }

        await sendMail({ to, subject: rendered.subject, html: rendered.html, text: rendered.text, attachments });

        await client
          .from('email_outbox')
          .update({ status: 'sent', sent_at: new Date().toISOString(), last_error: null })
          .eq('id', claimed.id);
        processed.push({ id: claimed.id, outcome: 'sent' });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await client
          .from('email_outbox')
          .update({ status: 'failed', last_error: message.slice(0, 500) })
          .eq('id', claimed.id);
        processed.push({ id: claimed.id, outcome: 'failed', error: message.slice(0, 200) });
      }
    }

    return jsonResponse({ ok: true, processedCount: processed.length, processed }, 200);
  } catch (err) {
    return errorResponse(err);
  }
}

const denoRuntime = (
  globalThis as { Deno?: { serve?: (fn: (req: Request) => Promise<Response>) => void } }
).Deno;
if (typeof denoRuntime?.serve === 'function') {
  denoRuntime.serve((req: Request) => handler(req));
}
