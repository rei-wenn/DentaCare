// Contact form.
//   POST /api/inquiries   { name, email, phone?, subject?, message }
// Anyone may send a message; only staff can read them (row-level security).
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { fromSupabase } from '../lib/http-error.js';
import { validateInquiry } from '../lib/validate.js';
import { rateLimit } from '../middleware/index.js';

const MISSING_COLUMN = /column|schema cache|PGRST204|42703/i;

export function inquiryRoutes({ supabase, limit = { windowMs: 60_000, max: 5 } }) {
  const router = Router();

  router.post('/inquiries', rateLimit(limit), async (req, res) => {
    const row = { id: randomUUID(), ...validateInquiry(req.body) };
    const db = supabase.publicClient();

    // The id is made here, not read back: only staff may read inquiries.
    let { error } = await db.from('inquiries').insert(row);

    // Older database without phone/subject columns: fold them into the message
    // so no inquiry is ever lost.
    if (error && (row.phone || row.subject) && MISSING_COLUMN.test(`${error.code} ${error.message}`)) {
      const header = [row.subject && `Subject: ${row.subject}`, row.phone && `Phone: ${row.phone}`]
        .filter(Boolean)
        .join('\n');
      ({ error } = await db
        .from('inquiries')
        .insert({ id: row.id, name: row.name, email: row.email, message: `${header}\n\n${row.message}` }));
    }
    if (error) throw fromSupabase(error);

    res.status(201).json({ id: row.id, reference: `INQ-${row.id.slice(0, 8).toUpperCase()}` });
  });

  return router;
}
