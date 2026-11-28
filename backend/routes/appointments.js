// Booking.
//   GET  /api/slots?dentistId=&serviceId=&date=   open times for one dentist on one day
//   POST /api/appointments                        book a visit (login required)
//
// The open-time rules and the double-booking check live in the database
// functions get_available_slots() and book_appointment(). The API checks the
// input first, then calls them. Booking forwards the patient's login token,
// so the database records the appointment under the right patient.
import { Router } from 'express';
import { fromSupabase } from '../lib/http-error.js';
import { requireUuid, requireDate, validateBooking } from '../lib/validate.js';
import { requireAuth } from '../middleware/index.js';

export function appointmentRoutes({ supabase }) {
  const router = Router();

  router.get('/slots', async (req, res) => {
    const params = {
      p_dentist_id: requireUuid(req.query.dentistId, 'dentistId'),
      p_service_id: requireUuid(req.query.serviceId, 'serviceId'),
      p_date: requireDate(req.query.date, 'date'),
    };
    const { data, error } = await supabase.publicClient().rpc('get_available_slots', params);
    if (error) throw fromSupabase(error);
    res.set('Cache-Control', 'no-store');
    res.json(data ?? []);
  });

  router.post('/appointments', requireAuth, async (req, res) => {
    const params = validateBooking(req.body);
    const db = supabase.clientForUser(req.accessToken);
    const { data, error } = await db.rpc('book_appointment', params);
    if (error) throw fromSupabase(error);
    res.status(201).json(data);
  });

  return router;
}
