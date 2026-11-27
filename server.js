/* ============================================
   AskOli — Server Entrypoint
   ============================================ */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const dns = require('node:dns');

dns.setDefaultResultOrder('ipv4first');

// Load .env if present (without external dotenv dependency)
function loadEnvFile() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile();

const { initDatabase } = require('./db/database');
const { cleanupExpiredSessions, getSessionSecret } = require('./server/session');
const { createApp } = require('./server/app');

const PORT = Number(process.env.PORT || 3000);

// Railway mounts persistent volumes at /data — support via env var or default to local ./data
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, 'data');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const db = initDatabase(path.join(DATA_DIR, 'askoli.db'));

// Ensure session secret is valid at startup
getSessionSecret();

// Periodic expired session cleanup (every 15 minutes)
cleanupExpiredSessions(db);
const cleanupTimer = setInterval(() => {
  try {
    cleanupExpiredSessions(db);
  } catch (err) {
    console.error('Session cleanup error:', err);
  }
}, 15 * 60 * 1000);
cleanupTimer.unref();

const handler = createApp(db);
const server = http.createServer(handler);

server.listen(PORT, () => {
  console.log(`AskOli server running at http://localhost:${PORT}`);
});
