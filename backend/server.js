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

const server = app.listen(PORT, () => {
  console.log(`DentaCare running at http://localhost:${PORT}`);
  console.log(`API health check:  http://localhost:${PORT}/api/health`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Stop the other server or set PORT in .env.`);
    process.exit(1);
  }
  throw err;
});

function shutdown() {
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
