// Starts the DentaCare server: the website and its JSON API on one port.
//   npm run dev    (restarts when a backend file changes)
//   npm start
import { createApp } from './app.js';

// Read .env when present (Node 20.12+). Missing file is fine: config.js has defaults.
try {
  process.loadEnvFile();
} catch {
  // no .env
}

const PORT = Number(process.env.PORT) || 8080;
const app = createApp();

// `npm run dev` restarts the process on every save. The previous instance can
// still be releasing the port for a moment, and on Windows that surfaces as
// EADDRINUSE even though nothing is really running. Retry briefly instead of
// dying and leaving the watcher idle.
const MAX_ATTEMPTS = 10;
const RETRY_DELAY_MS = 300;

let server;
let attempts = 0;

function start() {
  attempts += 1;

  // Express 5 calls this callback on failure too, so check the error first.
  server = app.listen(PORT, (err) => {
    if (!err) {
      console.log(`DentaCare running at http://localhost:${PORT}`);
      console.log(`API health check:  http://localhost:${PORT}/api/health`);
      return;
    }

    if (err.code === 'EADDRINUSE' && attempts < MAX_ATTEMPTS) {
      setTimeout(start, RETRY_DELAY_MS);
      return;
    }

    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use (another DentaCare server is probably still running).`);
      console.error('Stop it, or set a different PORT in .env, e.g. PORT=3000');
      console.error(`Find the process holding it: netstat -ano | findstr :${PORT}`);
    } else {
      console.error('Could not start the server:', err.message);
    }
    process.exit(1);
  });
}

start();

function shutdown() {
  // Drop keep-alive connections so a restart can bind again immediately.
  server?.closeAllConnections?.();
  server?.close(() => process.exit(0));
  // Never hang on a stuck socket.
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
