// The DentaCare Express application.
//
//   /api/*   JSON API (routes/)        -> Supabase Postgres
//   /*       the website (frontend/)    static HTML, CSS, JS
//
// createApp() builds the app without starting it, so tests can run it on a
// random port with a fake database.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { supabaseFactory } from './lib/supabase.js';
import {
  requestLogger,
  securityHeaders,
  apiNotFound,
  pageNotFound,
  errorHandler,
} from './middleware/index.js';
import { healthRoutes } from './routes/health.js';
import { clinicRoutes } from './routes/clinic.js';
import { appointmentRoutes } from './routes/appointments.js';
import { inquiryRoutes } from './routes/inquiries.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const FRONTEND_DIR = path.resolve(here, '..', 'frontend');

export function createApp({ supabase = supabaseFactory, logRequests = true, inquiryLimit } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(requestLogger({ silent: !logRequests }));
  app.use(securityHeaders);

  // ---------- JSON API ----------
  const api = express.Router();
  api.use(express.json({ limit: '20kb' }));
  api.use(healthRoutes({ supabase }));
  api.use(clinicRoutes({ supabase }));
  api.use(appointmentRoutes({ supabase }));
  api.use(inquiryRoutes({ supabase, limit: inquiryLimit }));
  api.use(apiNotFound);
  app.use('/api', api);

  // ---------- Website ----------
  // Browsers ask for /favicon.ico on their own; the site's icon is an SVG.
  app.get('/favicon.ico', (req, res) => res.redirect(301, '/assets/images/brand/favicon.svg'));
  app.use(express.static(FRONTEND_DIR, { index: 'index.html', extensions: ['html'] }));
  app.use(pageNotFound(FRONTEND_DIR));

  app.use(errorHandler);
  return app;
}
