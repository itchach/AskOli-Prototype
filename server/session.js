/* ============================================
   AskOli — Session & Cookie Management
   Persistent SQLite-backed anonymous & admin sessions
   ============================================ */

const crypto = require('node:crypto');

const VISITOR_COOKIE = 'askoli_sid';
const ADMIN_COOKIE = 'askoli_admin_sid';

function getSessionSecret(options = {}) {
  const envSecret = options.sessionSecret || process.env.SESSION_SECRET;
  const isProd = (options.nodeEnv || process.env.NODE_ENV) === 'production';
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (isProd) {
    throw new Error('SESSION_SECRET environment variable (min 16 chars) is required in production.');
  }
  // Ephemeral per-process random secret for local development if SESSION_SECRET is unset
  if (!getSessionSecret._devSecret) {
    getSessionSecret._devSecret = crypto.randomBytes(32).toString('hex');
  }
  return getSessionSecret._devSecret;
}

function signValue(value, secret) {
  const sig = crypto.createHmac('sha256', secret).update(value).digest('base64url');
  return `${value}.${sig}`;
}

function verifySignedValue(signed, secret) {
  if (!signed || typeof signed !== 'string') return null;
  const dotIdx = signed.lastIndexOf('.');
  if (dotIdx <= 0) return null;
  const value = signed.slice(0, dotIdx);
  const providedSig = signed.slice(dotIdx + 1);
  const expectedSig = crypto.createHmac('sha256', secret).update(value).digest('base64url');
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length) return null;
  if (!crypto.timingSafeEqual(a, b)) return null;
  return value;
}

function parseCookies(req) {
  const header = req.headers && req.headers.cookie;
  const result = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function isSecureRequest(req, options = {}) {
  const isProd = (options.nodeEnv || process.env.NODE_ENV) === 'production';
  if (!isProd) return false;
  const trustProxy = options.trustProxy ?? (process.env.TRUST_PROXY === 'true');
  if (req.socket && req.socket.encrypted) return true;
  if (trustProxy && req.headers['x-forwarded-proto'] === 'https') return true;
  return true; // In production, always enforce Secure cookie flag
}

function appendSetCookie(res, cookieStr) {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieStr]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [existing, cookieStr]);
  }
}

function buildCookieString(name, value, maxAgeSec, secure) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function sqliteNowPlusHours(hours) {
  const ms = hours * 3600 * 1000;
  return new Date(Date.now() + ms).toISOString().replace('T', ' ').slice(0, 19);
}

function sqliteNow() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function maskSessionId(sessionId) {
  if (!sessionId || typeof sessionId !== 'string') return 'vis_unknown';
  if (sessionId.length <= 10) return `vis_${sessionId.slice(0, 4)}…`;
  return `vis_${sessionId.slice(0, 4)}…${sessionId.slice(-4)}`;
}

/**
 * Mark expired visitor sessions inactive and remove expired admin sessions.
 */
function cleanupExpiredSessions(db) {
  const nowStr = sqliteNow();
  db.prepare(`
    UPDATE visitor_sessions
    SET is_active = 0, ended_at = COALESCE(ended_at, ?), updated_at = ?
    WHERE is_active = 1 AND expires_at <= ?
  `).run(nowStr, nowStr, nowStr);

  db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').run(nowStr);
}

/**
 * Resolve existing valid anonymous visitor session from HttpOnly cookie,
 * or create a new anonymous session in SQLite and set a signed cookie.
 */
function getOrCreateVisitorSession(db, req, res, options = {}) {
  const secret = getSessionSecret(options);
  const ttlHours = Number(options.sessionTtlHours || process.env.SESSION_TTL_HOURS || 24);
  const maxAgeSec = ttlHours * 3600;
  const cookies = parseCookies(req);
  const rawCookie = cookies[VISITOR_COOKIE];
  const sessionId = verifySignedValue(rawCookie, secret);
  const nowStr = sqliteNow();

  if (sessionId) {
    const existing = db.prepare(`
      SELECT id, started_at, last_activity_at, expires_at, is_active
      FROM visitor_sessions
      WHERE id = ?
    `).get(sessionId);

    if (existing && existing.is_active === 1 && existing.expires_at > nowStr) {
      const newExpires = sqliteNowPlusHours(ttlHours);
      db.prepare(`
        UPDATE visitor_sessions
        SET last_activity_at = ?, expires_at = ?, updated_at = ?
        WHERE id = ?
      `).run(nowStr, newExpires, nowStr, existing.id);

      // Refresh cookie expiry (sliding window)
      const signed = signValue(existing.id, secret);
      appendSetCookie(res, buildCookieString(VISITOR_COOKIE, signed, maxAgeSec, isSecureRequest(req, options)));
      return { ...existing, expires_at: newExpires, isNew: false };
    }

    // Mark expired session inactive if it existed
    if (existing && existing.is_active === 1) {
      db.prepare(`
        UPDATE visitor_sessions
        SET is_active = 0, ended_at = COALESCE(ended_at, ?), updated_at = ?
        WHERE id = ?
      `).run(nowStr, nowStr, existing.id);
    }
  }

  // Create brand new anonymous visitor session (no PII stored; UA truncated for aggregate analytics)
  const newId = crypto.randomUUID();
  const expiresAt = sqliteNowPlusHours(ttlHours);
  const userAgent = req.headers['user-agent'] ? String(req.headers['user-agent']).slice(0, 250) : null;

  db.prepare(`
    INSERT INTO visitor_sessions (id, started_at, last_activity_at, expires_at, is_active, user_agent, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?, ?)
  `).run(newId, nowStr, nowStr, expiresAt, userAgent, nowStr, nowStr);

  db.prepare(`
    INSERT INTO analytics_events (event_type, session_id, created_at)
    VALUES ('session_created', ?, ?)
  `).run(newId, nowStr);

  const signed = signValue(newId, secret);
  appendSetCookie(res, buildCookieString(VISITOR_COOKIE, signed, maxAgeSec, isSecureRequest(req, options)));

  return {
    id: newId,
    started_at: nowStr,
    last_activity_at: nowStr,
    expires_at: expiresAt,
    is_active: 1,
    isNew: true
  };
}

/**
 * Create an authenticated admin session (fresh random ID prevents session fixation).
 */
function createAdminSession(db, adminId, req, res, options = {}) {
  const secret = getSessionSecret(options);
  const ttlHours = Number(options.adminSessionTtlHours || process.env.ADMIN_SESSION_TTL_HOURS || 12);
  const maxAgeSec = ttlHours * 3600;
  const sessionId = crypto.randomBytes(32).toString('hex');
  const expiresAt = sqliteNowPlusHours(ttlHours);
  const nowStr = sqliteNow();

  db.prepare(`
    INSERT INTO admin_sessions (id, admin_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(sessionId, adminId, expiresAt, nowStr);

  const signed = signValue(sessionId, secret);
  appendSetCookie(res, buildCookieString(ADMIN_COOKIE, signed, maxAgeSec, isSecureRequest(req, options)));
  return { id: sessionId, adminId, expiresAt };
}

function getAdminSession(db, req, options = {}) {
  const secret = getSessionSecret(options);
  const cookies = parseCookies(req);
  const sessionId = verifySignedValue(cookies[ADMIN_COOKIE], secret);
  if (!sessionId) return null;
  const nowStr = sqliteNow();
  const row = db.prepare(`
    SELECT s.id, s.admin_id, s.expires_at, a.username
    FROM admin_sessions s
    JOIN administrators a ON a.id = s.admin_id
    WHERE s.id = ? AND s.expires_at > ?
  `).get(sessionId, nowStr);
  return row || null;
}

function destroyAdminSession(db, req, res, options = {}) {
  const secret = getSessionSecret(options);
  const cookies = parseCookies(req);
  const sessionId = verifySignedValue(cookies[ADMIN_COOKIE], secret);
  if (sessionId) {
    db.prepare('DELETE FROM admin_sessions WHERE id = ?').run(sessionId);
  }
  appendSetCookie(res, buildCookieString(ADMIN_COOKIE, '', 0, isSecureRequest(req, options)));
}

/**
 * Simple in-memory sliding-window rate limiter.
 */
function createRateLimiter(maxRequests, windowMs) {
  const buckets = new Map();
  return function checkRateLimit(key) {
    const now = Date.now();
    const cutoff = now - windowMs;
    const timestamps = (buckets.get(key) || []).filter(ts => ts > cutoff);
    if (timestamps.length >= maxRequests) {
      buckets.set(key, timestamps);
      return false;
    }
    timestamps.push(now);
    buckets.set(key, timestamps);
    return true;
  };
}

module.exports = {
  VISITOR_COOKIE,
  ADMIN_COOKIE,
  getSessionSecret,
  signValue,
  verifySignedValue,
  parseCookies,
  maskSessionId,
  sqliteNow,
  cleanupExpiredSessions,
  getOrCreateVisitorSession,
  createAdminSession,
  getAdminSession,
  destroyAdminSession,
  createRateLimiter
};
