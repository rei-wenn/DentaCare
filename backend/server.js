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

// Express 5 calls this callback on failure too, so check the error first.
const server = app.listen(PORT, (err) => {
  if (err) {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use (another DentaCare server is probably still running).`);
      console.error('Stop it, or set a different PORT in .env, e.g. PORT=3000');
    } else {
      console.error('Could not start the server:', err.message);
    }
    process.exit(1);
  }
  console.log(`DentaCare running at http://localhost:${PORT}`);
  console.log(`API health check:  http://localhost:${PORT}/api/health`);
});

function shutdown() {
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
