/* ============================================
   AskOli — SQLite Database & Migration Manager
   Uses Node.js built-in node:sqlite (DatabaseSync)
   ============================================ */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { DEFAULT_CATEGORIES, SEED_ENTRIES } = require('./seedData');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

/**
 * Initialize SQLite database, run SQL migrations, and seed initial data if empty.
 * @param {string} dbPath - Path to SQLite file or ':memory:'
 * @param {object} options
 * @returns {DatabaseSync}
 */
function initDatabase(dbPath = path.join(__dirname, '..', 'data', 'askoli.db'), options = {}) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  // Run migrations from db/migrations/
  const migrationsDir = path.join(__dirname, 'migrations');
  const migrationFiles = fs.readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort();

  // Ensure schema_migrations exists before checking
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const checkMigration = db.prepare('SELECT version FROM schema_migrations WHERE version = ?');
  const insertMigration = db.prepare('INSERT INTO schema_migrations (version) VALUES (?)');

  for (const file of migrationFiles) {
    const existing = checkMigration.get(file);
    if (!existing) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      db.exec(sql);
      insertMigration.run(file);
    }
  }

  seedInitialData(db, options);
  return db;
}

function seedInitialData(db, options = {}) {
  // 1. Seed categories if empty
  const catCount = db.prepare('SELECT COUNT(*) AS cnt FROM categories').get().cnt;
  if (catCount === 0) {
    const insertCat = db.prepare('INSERT OR IGNORE INTO categories (name) VALUES (?)');
    for (const cat of DEFAULT_CATEGORIES) {
      insertCat.run(cat);
    }
  }

  // 2. Seed knowledge_entries if empty
  const kbCount = db.prepare('SELECT COUNT(*) AS cnt FROM knowledge_entries').get().cnt;
  if (kbCount === 0) {
    const insertEntry = db.prepare(`
      INSERT OR IGNORE INTO knowledge_entries (id, title, category, content, source, status, date_added, last_updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const e of SEED_ENTRIES) {
      insertEntry.run(e.id, e.title, e.category, e.content, e.source || '', e.status || 'active', e.dateAdded, e.lastUpdated);
    }
  }

  // 3. Seed ai_settings singleton (row id = 1)
  const aiRow = db.prepare('SELECT id FROM ai_settings WHERE id = 1').get();
  if (!aiRow) {
    const defaultProvider = options.defaultAiProvider || process.env.DEFAULT_AI_PROVIDER || 'gemini';
    const defaultModel = options.defaultAiModel || process.env.DEFAULT_AI_MODEL || 'gemini-3.8-flash';
    const defaultApiKey = options.defaultAiApiKey || process.env.DEFAULT_AI_API_KEY || '';
    db.prepare(`
      INSERT INTO ai_settings (id, enabled, provider, mode, api_key, model, custom_base_url, temperature, max_tokens)
      VALUES (1, ?, ?, 'hybrid_rag', ?, ?, 'https://api.openai.com/v1', 0.2, 1000)
    `).run(defaultApiKey ? 1 : 0, defaultProvider, defaultApiKey, defaultModel);
  }

  // 4. Seed system_settings singleton (row id = 1)
  const sysRow = db.prepare('SELECT id FROM system_settings WHERE id = 1').get();
  if (!sysRow) {
    db.prepare(`
      INSERT INTO system_settings (id, voice_enabled, voice_auto_read, voice_uri, voice_rate, voice_pitch)
      VALUES (1, 1, 0, '', 1.0, 1.0)
    `).run();
  }

  // 5. Seed default administrator if none exists
  const adminCount = db.prepare('SELECT COUNT(*) AS cnt FROM administrators').get().cnt;
  if (adminCount === 0) {
    const envPass = options.adminPassword || process.env.ADMIN_PASSWORD;
    const isProd = (options.nodeEnv || process.env.NODE_ENV) === 'production';
    let initialPassword = envPass;
    if (!initialPassword) {
      if (isProd) {
        throw new Error('ADMIN_PASSWORD environment variable is required in production.');
      }
      // Development-only initial password matching existing prototype
      initialPassword = 'jidikun2026';
    }
    db.prepare('INSERT INTO administrators (username, password_hash) VALUES (?, ?)')
      .run('admin', hashPassword(initialPassword));
  }
}

module.exports = {
  initDatabase,
  hashPassword,
  verifyPassword
};
