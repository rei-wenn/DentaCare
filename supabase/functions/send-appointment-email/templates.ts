// Branded responsive HTML + plain-text email templates (Asia/Manila formatting).

export type RenderedEmailTemplate = {
  subject: string;
  html: string;
  text: string;
  attachIcs: boolean;
  icsMethod: 'REQUEST' | 'PUBLISH' | 'CANCEL';
  icsStatus: 'CONFIRMED' | 'CANCELLED';
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatManilaDateTime(isoString: unknown): {
  dateLabel: string;
  timeLabel: string;
  fullLabel: string;
} {
  const d = new Date(String(isoString ?? ''));
  if (Number.isNaN(d.getTime())) {
    return {
      dateLabel: 'Scheduled date TBD',
      timeLabel: 'Time TBD',
      fullLabel: 'Schedule TBD (Asia/Manila)',
    };
  }

  const dateLabel = d.toLocaleDateString('en-US', {
    timeZone: 'Asia/Manila',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const timeLabel = d.toLocaleTimeString('en-US', {
    timeZone: 'Asia/Manila',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  return {
    dateLabel,
    timeLabel: `${timeLabel} (Asia/Manila)`,
    fullLabel: `${dateLabel} at ${timeLabel} (Asia/Manila)`,
  };
}

type TemplateCopy = {
  subjectPrefix: string;
  badgeText: string;
  badgeBg: string;
  badgeColor: string;
  heading: string;
  intro: string;
  attachIcs: boolean;
  icsMethod: 'REQUEST' | 'PUBLISH' | 'CANCEL';
  icsStatus: 'CONFIRMED' | 'CANCELLED';
};

const TEMPLATE_META: Record<string, TemplateCopy> = {
  appt_pending: {
    subjectPrefix: 'Booking Request Received',
    badgeText: 'Pending Confirmation',
    badgeBg: '#fef3c7',
    badgeColor: '#92400e',
    heading: 'We received your appointment request',
    intro: 'Our clinic staff will review your slot and send a confirmation email shortly.',
    attachIcs: false,
    icsMethod: 'PUBLISH',
    icsStatus: 'CONFIRMED',
  },
  appt_confirmed: {
    subjectPrefix: 'Appointment Confirmed',
    badgeText: 'Confirmed',
    badgeBg: '#ccfbf1',
    badgeColor: '#0f766e',
    heading: 'Your dental visit is confirmed',
    intro: 'We look forward to seeing you! A calendar invite (.ics) is attached for your schedule.',
    attachIcs: true,
    icsMethod: 'REQUEST',
    icsStatus: 'CONFIRMED',
  },
  appt_rescheduled: {
    subjectPrefix: 'Appointment Rescheduled',
    badgeText: 'Updated Schedule',
    badgeBg: '#e0f2fe',
    badgeColor: '#0369a1',
    heading: 'Your appointment schedule was updated',
    intro: 'Your visit has been moved to the new date and time below. An updated calendar invite is attached.',
    attachIcs: true,
    icsMethod: 'REQUEST',
    icsStatus: 'CONFIRMED',
  },
  appt_cancelled: {
    subjectPrefix: 'Appointment Cancelled',
    badgeText: 'Cancelled',
    badgeBg: '#fee2e2',
    badgeColor: '#991b1b',
    heading: 'Your appointment has been cancelled',
    intro: 'This appointment slot has been released. If you would like to rebook, visit your Patient Portal anytime.',
    attachIcs: true,
    icsMethod: 'CANCEL',
    icsStatus: 'CANCELLED',
  },
  appt_completed: {
    subjectPrefix: 'Thank You for Visiting DentaCare',
    badgeText: 'Completed',
    badgeBg: '#dcfce7',
    badgeColor: '#166534',
    heading: 'Thank you for visiting DentaCare Clinic',
    intro: 'Your visit has been marked complete. Visit notes and receipts remain available in your Patient Portal.',
    attachIcs: false,
    icsMethod: 'PUBLISH',
    icsStatus: 'CONFIRMED',
  },
  appt_no_show: {
    subjectPrefix: 'We Missed You Today',
    badgeText: 'Missed Visit',
    badgeBg: '#f1f5f9',
    badgeColor: '#334155',
    heading: 'We missed you at your scheduled appointment',
    intro: 'Life gets busy — please let us know if you would like to pick a new date.',
    attachIcs: false,
    icsMethod: 'PUBLISH',
    icsStatus: 'CONFIRMED',
  },
  appt_reminder_24h: {
    subjectPrefix: 'Reminder: Dental Appointment Tomorrow',
    badgeText: '24-Hour Reminder',
    badgeBg: '#ccfbf1',
    badgeColor: '#0f766e',
    heading: 'Friendly reminder for your visit tomorrow',
    intro: 'Please arrive 10 minutes early. Call or use your Patient Portal if you need to reschedule.',
    attachIcs: true,
    icsMethod: 'PUBLISH',
    icsStatus: 'CONFIRMED',
  },
};

function resolveTemplateKey(
  templateKey: string,
  payload: Record<string, unknown>
): string {
  if (TEMPLATE_META[templateKey]) return templateKey;

  const status = String(payload.status ?? '').toLowerCase();
  if (templateKey === 'appointment_created') {
    return status === 'confirmed' ? 'appt_confirmed' : 'appt_pending';
  }
  if (templateKey === 'appointment_status_changed') {
    if (status === 'confirmed' || status === 'approved') return 'appt_confirmed';
    if (status === 'cancelled' || status === 'rejected') return 'appt_cancelled';
    if (status === 'completed') return 'appt_completed';
    if (status === 'no_show') return 'appt_no_show';
    return 'appt_pending';
  }
  if (templateKey === 'appointment_rescheduled' || templateKey === 'appointment_updated') {
    return status === 'cancelled' ? 'appt_cancelled' : 'appt_rescheduled';
  }
  return templateKey;
}

export function renderEmailTemplate(
  templateKey: string,
  payload: Record<string, unknown> = {}
): RenderedEmailTemplate {
  const canonicalKey = resolveTemplateKey(templateKey, payload);

  if (canonicalKey === 'inquiry_reply') {
    const patientName = String(payload.patient_name ?? payload.recipient_name ?? 'Valued Patient');
    const replyBody = String(
      payload.replyBody ?? payload.reply_body ?? 'Thank you for contacting DentaCare Clinic.'
    ).trim();
    const siteBaseUrl = String(payload.site_url ?? 'http://localhost:8080').replace(/\/+$/, '');
    const bookUrl = `${siteBaseUrl}/pages/appointment.html`;
    const escapedReplyHtml = escapeHtml(replyBody).replace(/\r?\n/g, '<br />');

    return {
      subject: 'Reply to Your Inquiry — DentaCare Clinic',
      text: [
        `Hi ${patientName},`,
        '',
        replyBody,
        '',
        `Book an appointment online: ${bookUrl}`,
        '',
        'Warm regards,',
        'DentaCare Clinic Front Desk',
      ].join('\n'),
      html: `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#0e7c82;padding:20px 24px;color:#ffffff;">
        <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">DentaCare Clinic</div>
        <div style="font-size:13px;opacity:0.9;margin-top:4px;">Front Desk Response</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:600;background:#ccfbf1;color:#0f766e;">
          Clinic Inquiry Reply
        </span>
        <h1 style="font-size:20px;margin:14px 0 12px;color:#0f172a;">Hi ${escapeHtml(patientName)},</h1>
        <p style="margin:0 0 18px;line-height:1.6;color:#334155;">${escapedReplyHtml}</p>
        <p style="margin:0;"><a href="${escapeHtml(bookUrl)}" style="display:inline-block;padding:10px 16px;background:#0e7c82;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">Book an Appointment</a></p>
      </td>
    </tr>
    <tr>
      <td style="padding:16px 24px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
        DentaCare Clinic · Alangilan, Batangas, Philippines
      </td>
    </tr>
  </table>
</body>
</html>`,
      attachIcs: false,
      icsMethod: 'PUBLISH',
      icsStatus: 'CONFIRMED',
    };
  }

  const meta = TEMPLATE_META[canonicalKey] ?? {
    subjectPrefix: 'DentaCare Appointment Update',
    badgeText: 'Update',
    badgeBg: '#e2e8f0',
    badgeColor: '#1e293b',
    heading: 'Appointment update from DentaCare Clinic',
    intro: 'Here are the latest details for your dental visit.',
    attachIcs: false,
    icsMethod: 'PUBLISH' as const,
    icsStatus: 'CONFIRMED' as const,
  };

  const patientName = String(payload.patient_name ?? payload.recipient_name ?? 'Valued Patient');
  const serviceName = String(payload.service_name ?? 'Dental Consultation');
  const dentistName = String(payload.dentist_name ?? 'DentaCare Dentist');
  const clinicLocation = String(payload.clinic_address ?? 'DentaCare Clinic, Alangilan, Batangas, Philippines');
  const reason = payload.status_reason ? String(payload.status_reason) : '';
  const notes = payload.notes ? String(payload.notes) : '';
  const { dateLabel, timeLabel, fullLabel } = formatManilaDateTime(payload.starts_at);
  const hasPreviousTime =
    canonicalKey === 'appt_rescheduled' && Boolean(payload.old_starts_at);
  const previousFormatted = hasPreviousTime
    ? formatManilaDateTime(payload.old_starts_at)
    : null;
  const siteBaseUrl = String(payload.site_url ?? 'http://localhost:8080').replace(/\/+$/, '');
  const preferencesUrl = `${siteBaseUrl}/account/portal.html#preferences`;

  const subject = `${meta.subjectPrefix}: ${serviceName} (${dateLabel})`;

  const textLines = [
    `Hi ${patientName},`,
    '',
    meta.heading,
    meta.intro,
    '',
    `Service: ${serviceName}`,
    `Dentist: ${dentistName}`,
  ];
  if (previousFormatted) {
    textLines.push(`Schedule Change: Previous Time: ${previousFormatted.fullLabel} -> New Time: ${fullLabel}`);
  } else {
    textLines.push(`When: ${fullLabel}`);
  }
  textLines.push(`Location: ${clinicLocation}`);
  if (reason) textLines.push(`Reason / Staff Note: ${reason}`);
  if (notes) textLines.push(`Patient Notes: ${notes}`);
  textLines.push(
    '',
    'Warm regards,',
    'DentaCare Clinic',
    `Manage email preferences or unsubscribe: ${preferencesUrl}`
  );

  const html = `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#0e7c82;padding:20px 24px;color:#ffffff;">
        <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">DentaCare Clinic</div>
        <div style="font-size:13px;opacity:0.9;margin-top:4px;">Care you can smile about</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:600;background:${meta.badgeBg};color:${meta.badgeColor};">
          ${escapeHtml(meta.badgeText)}
        </span>
        <h1 style="font-size:20px;margin:14px 0 8px;color:#0f172a;">${escapeHtml(meta.heading)}</h1>
        <p style="margin:0 0 18px;line-height:1.5;color:#475569;">Hi ${escapeHtml(patientName)}, ${escapeHtml(meta.intro)}</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="8" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:14px;">
          <tr><td style="color:#64748b;width:120px;">Treatment</td><td style="font-weight:600;color:#0f172a;">${escapeHtml(serviceName)}</td></tr>
          <tr><td style="color:#64748b;">Dentist</td><td style="font-weight:600;color:#0f172a;">${escapeHtml(dentistName)}</td></tr>
          ${
            previousFormatted
              ? `<tr><td style="color:#64748b;">Previous Time</td><td style="color:#64748b;text-decoration:line-through;">${escapeHtml(previousFormatted.fullLabel)}</td></tr>
                 <tr><td style="color:#64748b;">New Time</td><td style="font-weight:600;color:#0e7c82;">${escapeHtml(fullLabel)}</td></tr>`
              : `<tr><td style="color:#64748b;">Date</td><td style="color:#0f172a;">${escapeHtml(dateLabel)}</td></tr>
                 <tr><td style="color:#64748b;">Time</td><td style="color:#0f172a;">${escapeHtml(timeLabel)}</td></tr>`
          }
          <tr><td style="color:#64748b;">Clinic</td><td style="color:#0f172a;">${escapeHtml(clinicLocation)}</td></tr>
          ${reason ? `<tr><td style="color:#64748b;">Note</td><td style="color:#0f172a;">${escapeHtml(reason)}</td></tr>` : ''}
          ${notes ? `<tr><td style="color:#64748b;">Details</td><td style="color:#0f172a;">${escapeHtml(notes)}</td></tr>` : ''}
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:16px 24px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
        DentaCare Clinic · All appointment times are shown in Asia/Manila (UTC+8).<br />
        <a href="${escapeHtml(preferencesUrl)}" style="color:#0e7c82;text-decoration:underline;">Manage notification preferences</a>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    subject,
    html,
    text: textLines.join('\n'),
    attachIcs: meta.attachIcs,
    icsMethod: meta.icsMethod,
    icsStatus: meta.icsStatus,
  };
}
