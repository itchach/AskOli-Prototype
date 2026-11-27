/* ============================================
   AskOli — HTTP Application & API Router
   ============================================ */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const { verifyPassword } = require('../db/database');
const {
  maskSessionId,
  sqliteNow,
  getOrCreateVisitorSession,
  createAdminSession,
  getAdminSession,
  destroyAdminSession,
  createRateLimiter
} = require('./session');
const rag = require('./rag');
const aiClient = require('./aiClient');
const analytics = require('./analytics');

const ROOT_DIR = path.join(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  // Block access to server/db/tests/hidden files
  const firstSeg = relPath.split('/')[0];
  const allowedRoots = new Set(['index.html', 'admin.html', 'css', 'js', 'assets']);
  if (!allowedRoots.has(firstSeg)) {
    return sendJson(res, 404, { error: 'Not found' });
  }

  const fullPath = path.resolve(ROOT_DIR, relPath);
  if (!fullPath.startsWith(ROOT_DIR)) {
    return sendJson(res, 403, { error: 'Forbidden' });
  }

  fs.readFile(fullPath, (err, data) => {
    if (err) {
      return sendJson(res, 404, { error: 'Not found' });
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

function createApp(db, options = {}) {
  const chatRateLimiter = createRateLimiter(options.chatRateLimit || 60, 60 * 1000);
  const loginRateLimiter = createRateLimiter(options.loginRateLimit || 15, 5 * 60 * 1000);

  return async function handleRequest(req, res) {
    try {
      const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = urlObj.pathname;
      const method = req.method.toUpperCase();

      // Security headers
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');

      // ── Static Files ──
      if (!pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }
        return serveStatic(req, res, pathname);
      }

      // ── Health Check ──
      if (pathname === '/api/health' && method === 'GET') {
        return sendJson(res, 200, { status: 'ok' });
      }

      // ── Public Non-Sensitive Settings (Voice & AI status, NEVER apiKey) ──
      if (pathname === '/api/settings/public' && method === 'GET') {
        const ai = db.prepare('SELECT enabled, provider, mode, model FROM ai_settings WHERE id = 1').get();
        const sys = db.prepare('SELECT voice_enabled, voice_auto_read, voice_uri, voice_rate, voice_pitch FROM system_settings WHERE id = 1').get();
        return sendJson(res, 200, {
          ai: {
            enabled: Boolean(ai?.enabled),
            provider: ai?.provider || 'gemini',
            mode: ai?.mode || 'hybrid_rag',
            model: ai?.model || 'gemini-3.6-flash'
          },
          voice: {
            enabled: Boolean(sys?.voice_enabled ?? 1),
            autoRead: Boolean(sys?.voice_auto_read ?? 0),
            voiceURI: sys?.voice_uri || '',
            rate: sys?.voice_rate ?? 1.0,
            pitch: sys?.voice_pitch ?? 1.0
          }
        });
      }

      // ================================================================
      // VISITOR SESSION & CHAT ENDPOINTS
      // ================================================================

      if (pathname === '/api/session/init' && method === 'GET') {
        const session = getOrCreateVisitorSession(db, req, res, options);
        const latestConv = db.prepare(`
          SELECT id, title, created_at, updated_at
          FROM conversations
          WHERE session_id = ? AND is_active = 1
          ORDER BY updated_at DESC, rowid DESC
          LIMIT 1
        `).get(session.id);

        let messages = [];
        if (latestConv) {
          messages = db.prepare(`
            SELECT id, role, content, html, source, model_used, created_at
            FROM messages
            WHERE conversation_id = ? AND session_id = ?
            ORDER BY id ASC
          `).all(latestConv.id, session.id);
        }

        return sendJson(res, 200, {
          sessionRef: maskSessionId(session.id),
          expiresAt: session.expires_at,
          isNewSession: session.isNew,
          activeConversationId: latestConv ? latestConv.id : null,
          messages
        });
      }

      if (pathname === '/api/chat/new' && method === 'POST') {
        const session = getOrCreateVisitorSession(db, req, res, options);
        const convId = 'conv_' + crypto.randomUUID();
        const nowStr = sqliteNow();

        db.prepare(`
          INSERT INTO conversations (id, session_id, title, is_active, created_at, updated_at)
          VALUES (?, ?, 'New Conversation', 1, ?, ?)
        `).run(convId, session.id, nowStr, nowStr);

        db.prepare(`
          INSERT INTO analytics_events (event_type, session_id, conversation_id, created_at)
          VALUES ('conversation_created', ?, ?, ?)
        `).run(session.id, convId, nowStr);

        return sendJson(res, 201, { conversationId: convId });
      }

      if (pathname === '/api/conversations' && method === 'GET') {
        const session = getOrCreateVisitorSession(db, req, res, options);
        const rows = db.prepare(`
          SELECT id, title, created_at, updated_at
          FROM conversations
          WHERE session_id = ? AND is_active = 1
          ORDER BY updated_at DESC, rowid DESC
        `).all(session.id);
        return sendJson(res, 200, { conversations: rows });
      }

      if (pathname === '/api/conversations' && method === 'DELETE') {
        const session = getOrCreateVisitorSession(db, req, res, options);
        db.prepare('DELETE FROM conversations WHERE session_id = ?').run(session.id);
        return sendJson(res, 200, { cleared: true });
      }

      const convMsgMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/messages$/);
      if (convMsgMatch && method === 'GET') {
        const session = getOrCreateVisitorSession(db, req, res, options);
        const convId = decodeURIComponent(convMsgMatch[1]);
        const conv = db.prepare('SELECT id, session_id FROM conversations WHERE id = ?').get(convId);
        if (!conv || conv.session_id !== session.id) {
          return sendJson(res, 403, { error: 'Forbidden: conversation does not belong to your session.' });
        }
        const messages = db.prepare(`
          SELECT id, role, content, html, source, model_used, created_at
          FROM messages
          WHERE conversation_id = ? AND session_id = ?
          ORDER BY id ASC
        `).all(convId, session.id);
        return sendJson(res, 200, { conversationId: convId, messages });
      }

      if (pathname === '/api/chat/message' && method === 'POST') {
        const session = getOrCreateVisitorSession(db, req, res, options);
        if (!chatRateLimiter(session.id)) {
          return sendJson(res, 429, { error: 'Too many requests. Please wait a moment.' });
        }

        const body = await readJsonBody(req);
        const userText = typeof body.message === 'string' ? body.message.trim() : '';
        if (!userText || userText.length > 2000) {
          return sendJson(res, 400, { error: 'Message must be between 1 and 2000 characters.' });
        }

        let convId = typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
        const nowStr = sqliteNow();

        if (convId) {
          const conv = db.prepare('SELECT id, session_id, title FROM conversations WHERE id = ?').get(convId);
          if (!conv || conv.session_id !== session.id) {
            return sendJson(res, 403, { error: 'Forbidden: conversation does not belong to your session.' });
          }
          if (conv.title === 'New Conversation') {
            db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?')
              .run(userText.slice(0, 48), nowStr, convId);
          }
        } else {
          convId = 'conv_' + crypto.randomUUID();
          db.prepare(`
            INSERT INTO conversations (id, session_id, title, is_active, created_at, updated_at)
            VALUES (?, ?, ?, 1, ?, ?)
          `).run(convId, session.id, userText.slice(0, 48), nowStr, nowStr);

          db.prepare(`
            INSERT INTO analytics_events (event_type, session_id, conversation_id, created_at)
            VALUES ('conversation_created', ?, ?, ?)
          `).run(session.id, convId, nowStr);
        }

        // Retrieve prior context ONLY from this visitor's conversation BEFORE inserting current message
        const priorHistory = db.prepare(`
          SELECT role, content
          FROM messages
          WHERE conversation_id = ? AND session_id = ?
          ORDER BY id DESC
          LIMIT 6
        `).all(convId, session.id).reverse();

        // Save user message
        const userInsert = db.prepare(`
          INSERT INTO messages (conversation_id, session_id, role, content, created_at)
          VALUES (?, ?, 'user', ?, ?)
        `).run(convId, session.id, userText, nowStr);

        db.prepare(`
          INSERT INTO analytics_events (event_type, session_id, conversation_id, created_at)
          VALUES ('inquiry_submitted', ?, ?, ?)
        `).run(session.id, convId, nowStr);

        const startTimeMs = Date.now();
        let botRaw = '';
        let botHtml = '';
        let modelUsed = 'AskOli Core';
        let source = null;
        let category = null;
        let topic = null;
        let isUnanswered = 0;
        let answerStatus = 'answered';
        let unansweredReason = null;
        let kbRetrieved = 0;
        let kbEntryId = null;

        // 1. Greetings / Thanks / Help
        let handled = false;
        for (const p of rag.GREETING_PATTERNS) {
          if (p.test(userText)) {
            botRaw = rag.randomFrom(rag.GREETING_RESPONSES);
            botHtml = rag.formatMarkdown(botRaw);
            category = 'Greeting';
            topic = 'Greeting';
            handled = true;
            break;
          }
        }
        if (!handled) {
          for (const p of rag.THANKS_PATTERNS) {
            if (p.test(userText)) {
              botRaw = rag.randomFrom(rag.THANKS_RESPONSES);
              botHtml = rag.formatMarkdown(botRaw);
              category = 'Greeting';
              topic = 'Greeting';
              handled = true;
              break;
            }
          }
        }
        if (!handled) {
          for (const p of rag.HELP_PATTERNS) {
            if (p.test(userText)) {
              botRaw = rag.HELP_RESPONSE;
              botHtml = rag.formatMarkdown(botRaw);
              category = 'Help';
              topic = 'Assistant Capabilities';
              handled = true;
              break;
            }
          }
        }

        // 2. RAG + External AI or Local KB Fallback
        const kbResults = rag.searchKnowledgeBase(db, userText).filter(r => r.entry.status === 'active');
        if (kbResults.length > 0 && kbResults[0].score >= 3) {
          kbRetrieved = 1;
          kbEntryId = kbResults[0].entry.id;
          category = kbResults[0].entry.category;
          topic = kbResults[0].entry.title;
          db.prepare(`
            INSERT INTO analytics_events (event_type, session_id, conversation_id, category, kb_entry_id, created_at)
            VALUES ('kb_retrieved', ?, ?, ?, ?, ?)
          `).run(session.id, convId, category, kbEntryId, nowStr);
        }

        if (!handled) {
          const aiSettings = db.prepare('SELECT * FROM ai_settings WHERE id = 1').get();
          const inScope = rag.isInScope(userText, db);
          const classified = rag.classifyInquiryTopic(userText, kbRetrieved ? kbResults[0].entry : null);
          if (!category) category = classified.category;
          if (!topic) topic = classified.topic;

          // Map DB snake_case fields to camelCase expected by aiClient.generateResponse
          const aiSettingsMapped = aiSettings ? {
            enabled: Boolean(aiSettings.enabled),
            provider: aiSettings.provider,
            mode: aiSettings.mode,
            apiKey: aiSettings.api_key,
            model: aiSettings.model,
            customBaseUrl: aiSettings.custom_base_url,
            temperature: aiSettings.temperature,
            max_tokens: aiSettings.max_tokens
          } : null;

          if (aiSettingsMapped && aiSettingsMapped.enabled && aiSettingsMapped.apiKey && aiSettingsMapped.mode !== 'local_only') {
            try {
              const aiResp = await aiClient.generateResponse(aiSettingsMapped, userText, priorHistory, kbResults);
              if (aiResp && aiResp.text) {
                botRaw = aiResp.text;
                botHtml = rag.formatMarkdown(botRaw);
                modelUsed = aiResp.modelUsed;
                if (kbRetrieved && kbResults[0].entry.source) {
                  source = kbResults[0].entry.source;
                }
                if (rag.detectUnansweredText(botRaw)) {
                  isUnanswered = 1;
                  answerStatus = 'unanswered';
                  unansweredReason = 'Insufficient Information';
                }
                handled = true;
              }
            } catch (err) {
              const errCat = rag.classifyErrorCategory(err.message);
              db.prepare(`
                INSERT INTO analytics_events (event_type, session_id, conversation_id, category, metadata_json, created_at)
                VALUES ('ai_response_failed', ?, ?, ?, ?, ?)
              `).run(session.id, convId, category, JSON.stringify({ errorCategory: errCat, message: err.message }), nowStr);
              // Surface the AI error as a helpful bot message so the admin can diagnose
              botRaw = `⚠️ **AskOli AI is currently unavailable.**\n\nError: ${err.message}\n\nPlease contact the administrator to verify the AI configuration.`;
              botHtml = rag.formatMarkdown(botRaw);
              modelUsed = 'Error';
              answerStatus = 'unanswered';
              isUnanswered = 1;
              unansweredReason = errCat;
              handled = true;
            }
          }

          if (!handled) {
            if (!inScope) {
              botRaw = rag.randomFrom(rag.REJECTION_MESSAGES);
              botHtml = rag.formatMarkdown(botRaw);
              modelUsed = 'Knowledge Filter';
              category = 'Out of Scope';
              topic = 'Out of Scope';
              isUnanswered = 1;
              answerStatus = 'out_of_scope';
              unansweredReason = 'Out of Scope';
            } else if (!kbRetrieved) {
              botRaw = rag.randomFrom(rag.NO_MATCH_MESSAGES);
              botHtml = rag.formatMarkdown(botRaw);
              modelUsed = 'Knowledge Filter';
              isUnanswered = 1;
              answerStatus = 'unanswered';
              unansweredReason = 'Information Not Found';
            } else {
              const topEntry = kbResults[0].entry;
              botRaw = topEntry.content;
              botHtml = rag.formatKbEntryResponse(topEntry);
              source = topEntry.source || null;
              modelUsed = 'Local KB Match';
              category = topEntry.category;
              topic = topEntry.title;
              answerStatus = 'answered';
            }
          }
        }

        const hasSource = source ? 1 : 0;
        const responseTimeMs = Math.max(1, Date.now() - startTimeMs);
        const botNowStr = sqliteNow();

        // Update user message with classified category/topic for accurate inquiry analytics
        db.prepare(`UPDATE messages SET category = ?, topic = ? WHERE id = ?`)
          .run(category, topic, Number(userInsert.lastInsertRowid));

        const botInsert = db.prepare(`
          INSERT INTO messages (
            conversation_id, session_id, role, content, html, source, model_used,
            category, topic, is_unanswered, answer_status, unanswered_reason,
            kb_retrieved, kb_entry_id, has_source, response_time_ms, created_at
          )
          VALUES (?, ?, 'bot', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          convId, session.id, botRaw, botHtml, source, modelUsed,
          category, topic, isUnanswered, answerStatus, unansweredReason,
          kbRetrieved, kbEntryId, hasSource, responseTimeMs, botNowStr
        );

        db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(botNowStr, convId);

        db.prepare(`
          INSERT INTO analytics_events (event_type, session_id, conversation_id, category, response_time_ms, created_at)
          VALUES ('ai_response_generated', ?, ?, ?, ?, ?)
        `).run(session.id, convId, category, responseTimeMs, botNowStr);

        if (isUnanswered) {
          db.prepare(`
            INSERT INTO analytics_events (event_type, session_id, conversation_id, category, created_at)
            VALUES ('unanswered_inquiry', ?, ?, ?, ?)
          `).run(session.id, convId, category, botNowStr);
        }

        return sendJson(res, 200, {
          conversationId: convId,
          userMessage: { id: Number(userInsert.lastInsertRowid), role: 'user', content: userText, created_at: nowStr },
          botMessage: {
            id: Number(botInsert.lastInsertRowid),
            role: 'bot',
            content: botRaw,
            html: botHtml,
            source,
            modelUsed,
            category,
            topic,
            isUnanswered: Boolean(isUnanswered),
            answerStatus,
            responseTimeMs,
            created_at: botNowStr
          }
        });
      }

      if (pathname === '/api/chat/feedback' && method === 'POST') {
        const session = getOrCreateVisitorSession(db, req, res, options);
        const body = await readJsonBody(req);
        const messageId = Number(body.messageId);
        const rating = body.rating === 'helpful' ? 'helpful' : (body.rating === 'not_helpful' ? 'not_helpful' : null);

        if (!Number.isInteger(messageId) || messageId <= 0 || !rating) {
          return sendJson(res, 400, { error: 'Valid messageId and rating (helpful or not_helpful) are required.' });
        }

        const msg = db.prepare(`
          SELECT id, conversation_id, session_id, role, topic, category
          FROM messages
          WHERE id = ?
        `).get(messageId);

        if (!msg || msg.session_id !== session.id || msg.role !== 'bot') {
          return sendJson(res, 403, { error: 'Forbidden: message does not belong to your session.' });
        }

        const nowStr = sqliteNow();
        db.prepare(`
          INSERT INTO message_feedback (message_id, session_id, conversation_id, rating, topic, category, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(message_id, session_id) DO UPDATE SET rating = excluded.rating, created_at = excluded.created_at
        `).run(msg.id, session.id, msg.conversation_id, rating, msg.topic || null, msg.category || null, nowStr);

        return sendJson(res, 200, { saved: true, messageId: msg.id, rating });
      }

      // ================================================================
      // ADMIN AUTHENTICATION
      // ================================================================

      if (pathname === '/api/admin/login' && method === 'POST') {
        const rateKey = req.socket?.remoteAddress || 'local';
        if (!loginRateLimiter(rateKey)) {
          return sendJson(res, 429, { error: 'Too many login attempts. Please try again later.' });
        }
        const body = await readJsonBody(req);
        const password = typeof body.password === 'string' ? body.password : '';
        const admin = db.prepare('SELECT id, username, password_hash FROM administrators WHERE username = ?').get('admin');
        if (!admin || !verifyPassword(password, admin.password_hash)) {
          return sendJson(res, 401, { error: 'Invalid administrator password.' });
        }
        createAdminSession(db, admin.id, req, res, options);
        return sendJson(res, 200, { authenticated: true, username: admin.username });
      }

      if (pathname === '/api/admin/logout' && method === 'POST') {
        destroyAdminSession(db, req, res, options);
        return sendJson(res, 200, { authenticated: false });
      }

      if (pathname === '/api/admin/me' && method === 'GET') {
        const adminSession = getAdminSession(db, req, options);
        if (!adminSession) {
          return sendJson(res, 401, { authenticated: false });
        }
        return sendJson(res, 200, { authenticated: true, username: adminSession.username });
      }

      // ================================================================
      // ADMIN-PROTECTED ROUTES
      // ================================================================
      if (pathname.startsWith('/api/admin/')) {
        const adminSession = getAdminSession(db, req, options);
        if (!adminSession) {
          return sendJson(res, 401, { error: 'Unauthorized: administrator authentication required.' });
        }

        // ── Knowledge Base ──
        if (pathname === '/api/admin/kb' && method === 'GET') {
          const entries = db.prepare(`
            SELECT id, title, category, content, source, status, date_added AS dateAdded, last_updated AS lastUpdated
            FROM knowledge_entries
            ORDER BY last_updated DESC
          `).all();
          return sendJson(res, 200, { entries });
        }

        if (pathname === '/api/admin/kb' && method === 'POST') {
          const body = await readJsonBody(req);
          const title = String(body.title || '').trim();
          const category = String(body.category || '').trim();
          const content = String(body.content || '').trim();
          const source = String(body.source || '').trim();
          const status = body.status === 'draft' ? 'draft' : 'active';
          if (!title || !category || !content) {
            return sendJson(res, 400, { error: 'Title, category, and content are required.' });
          }
          const id = 'kb_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex');
          const nowIso = new Date().toISOString();
          db.prepare(`
            INSERT INTO knowledge_entries (id, title, category, content, source, status, date_added, last_updated)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(id, title, category, content, source, status, nowIso, nowIso);
          return sendJson(res, 201, { entry: { id, title, category, content, source, status, dateAdded: nowIso, lastUpdated: nowIso } });
        }

        const kbIdMatch = pathname.match(/^\/api\/admin\/kb\/([^/]+)$/);
        if (kbIdMatch && method === 'PUT') {
          const id = decodeURIComponent(kbIdMatch[1]);
          const existing = db.prepare('SELECT * FROM knowledge_entries WHERE id = ?').get(id);
          if (!existing) return sendJson(res, 404, { error: 'Entry not found.' });
          const body = await readJsonBody(req);
          const title = body.title !== undefined ? String(body.title).trim() : existing.title;
          const category = body.category !== undefined ? String(body.category).trim() : existing.category;
          const content = body.content !== undefined ? String(body.content).trim() : existing.content;
          const source = body.source !== undefined ? String(body.source).trim() : existing.source;
          const status = body.status === 'draft' || body.status === 'active' ? body.status : existing.status;
          const nowIso = new Date().toISOString();
          db.prepare(`
            UPDATE knowledge_entries
            SET title = ?, category = ?, content = ?, source = ?, status = ?, last_updated = ?
            WHERE id = ?
          `).run(title, category, content, source, status, nowIso, id);
          return sendJson(res, 200, { entry: { id, title, category, content, source, status, dateAdded: existing.date_added, lastUpdated: nowIso } });
        }

        if (kbIdMatch && method === 'DELETE') {
          const id = decodeURIComponent(kbIdMatch[1]);
          const info = db.prepare('DELETE FROM knowledge_entries WHERE id = ?').run(id);
          if (info.changes === 0) return sendJson(res, 404, { error: 'Entry not found.' });
          return sendJson(res, 200, { deleted: true });
        }

        // ── Categories ──
        if (pathname === '/api/admin/categories' && method === 'GET') {
          const cats = db.prepare('SELECT name FROM categories ORDER BY id ASC').all().map(r => r.name);
          return sendJson(res, 200, { categories: cats });
        }

        if (pathname === '/api/admin/categories' && method === 'POST') {
          const body = await readJsonBody(req);
          const name = String(body.name || '').trim();
          if (!name) return sendJson(res, 400, { error: 'Category name is required.' });
          db.prepare('INSERT OR IGNORE INTO categories (name) VALUES (?)').run(name);
          const cats = db.prepare('SELECT name FROM categories ORDER BY id ASC').all().map(r => r.name);
          return sendJson(res, 201, { categories: cats });
        }

        const catMatch = pathname.match(/^\/api\/admin\/categories\/([^/]+)$/);
        if (catMatch && method === 'DELETE') {
          const name = decodeURIComponent(catMatch[1]);
          db.prepare('DELETE FROM categories WHERE name = ?').run(name);
          const cats = db.prepare('SELECT name FROM categories ORDER BY id ASC').all().map(r => r.name);
          return sendJson(res, 200, { categories: cats });
        }

        // ── AI & Voice Settings ──
        if (pathname === '/api/admin/settings' && method === 'GET') {
          const ai = db.prepare('SELECT * FROM ai_settings WHERE id = 1').get();
          const sys = db.prepare('SELECT * FROM system_settings WHERE id = 1').get();
          return sendJson(res, 200, {
            ai: {
              enabled: Boolean(ai.enabled),
              provider: ai.provider,
              mode: ai.mode,
              apiKey: ai.api_key || '',
              model: ai.model,
              customBaseUrl: ai.custom_base_url,
              temperature: ai.temperature,
              maxTokens: ai.max_tokens
            },
            voice: {
              enabled: Boolean(sys.voice_enabled),
              autoRead: Boolean(sys.voice_auto_read),
              voiceURI: sys.voice_uri || '',
              rate: sys.voice_rate,
              pitch: sys.voice_pitch
            },
            presets: aiClient.PROVIDER_PRESETS
          });
        }

        if (pathname === '/api/admin/settings' && method === 'PUT') {
          const body = await readJsonBody(req);
          const nowStr = sqliteNow();
          if (body.ai) {
            const cur = db.prepare('SELECT * FROM ai_settings WHERE id = 1').get();
            const enabled = body.ai.enabled !== undefined ? (body.ai.enabled ? 1 : 0) : cur.enabled;
            const provider = String(body.ai.provider || cur.provider);
            const mode = String(body.ai.mode || cur.mode);
            const apiKey = body.ai.apiKey !== undefined ? String(body.ai.apiKey).trim() : cur.api_key;
            const model = String(body.ai.model || cur.model).trim();
            const customBaseUrl = String(body.ai.customBaseUrl ?? cur.custom_base_url).trim();
            db.prepare(`
              UPDATE ai_settings
              SET enabled = ?, provider = ?, mode = ?, api_key = ?, model = ?, custom_base_url = ?, updated_at = ?
              WHERE id = 1
            `).run(enabled, provider, mode, apiKey, model, customBaseUrl, nowStr);
          }
          if (body.voice) {
            const curV = db.prepare('SELECT * FROM system_settings WHERE id = 1').get();
            const voiceEnabled = body.voice.enabled !== undefined ? (body.voice.enabled ? 1 : 0) : curV.voice_enabled;
            const autoRead = body.voice.autoRead !== undefined ? (body.voice.autoRead ? 1 : 0) : curV.voice_auto_read;
            const voiceUri = body.voice.voiceURI !== undefined ? String(body.voice.voiceURI) : curV.voice_uri;
            const rate = body.voice.rate !== undefined ? Number(body.voice.rate) : curV.voice_rate;
            const pitch = body.voice.pitch !== undefined ? Number(body.voice.pitch) : curV.voice_pitch;
            db.prepare(`
              UPDATE system_settings
              SET voice_enabled = ?, voice_auto_read = ?, voice_uri = ?, voice_rate = ?, voice_pitch = ?, updated_at = ?
              WHERE id = 1
            `).run(voiceEnabled, autoRead, voiceUri, rate, pitch, nowStr);
          }
          return sendJson(res, 200, { saved: true });
        }

        if (pathname === '/api/admin/settings/test-ai' && method === 'POST') {
          const body = await readJsonBody(req);
          const result = await aiClient.testConnection(body);
          return sendJson(res, 200, result);
        }

        // ── Analytics Endpoints ──
        if (pathname.startsWith('/api/admin/analytics/')) {
          const rangeParam = urlObj.searchParams.get('range') || '7d';
          const startParam = urlObj.searchParams.get('start') || '';
          const endParam = urlObj.searchParams.get('end') || '';
          const bounds = analytics.resolveDateRange(rangeParam, startParam, endParam);
          if (bounds.error) {
            return sendJson(res, 400, { error: bounds.error });
          }

          if (pathname === '/api/admin/analytics/summary' && method === 'GET') {
            return sendJson(res, 200, { range: bounds, summary: analytics.getSummary(db, bounds) });
          }
          if (pathname === '/api/admin/analytics/charts' && method === 'GET') {
            return sendJson(res, 200, { range: bounds, charts: analytics.getCharts(db, bounds) });
          }
          if (pathname === '/api/admin/analytics/tables' && method === 'GET') {
            return sendJson(res, 200, { range: bounds, tables: analytics.getTables(db, bounds) });
          }
        }
      }

      return sendJson(res, 404, { error: 'Endpoint not found' });
    } catch (err) {
      const status = err.statusCode || 500;
      return sendJson(res, status, { error: status === 500 ? 'Internal server error' : err.message });
    }
  };
}

module.exports = { createApp };
