// GET /api/health  — is the server up, and can it reach the database?
import { Router } from 'express';

export function healthRoutes({ supabase }) {
  const router = Router();

  router.get('/health', async (req, res) => {
    let database = 'ok';
    try {
      const { error } = await supabase.publicClient().from('services').select('id').limit(1);
      if (error) database = 'error';
    } catch {
      database = 'unreachable';
    }
    res.set('Cache-Control', 'no-store');
    res.status(database === 'ok' ? 200 : 503).json({
      status: database === 'ok' ? 'ok' : 'degraded',
      server: 'ok',
      database,
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString(),
    });
  });

  return router;
}
