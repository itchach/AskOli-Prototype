/* ============================================
   AskOli — Automated Isolation & Analytics Tests
   Covers Part VIII Tests 1–10
   ============================================ */

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { initDatabase } = require('../db/database');
const { createApp } = require('../server/app');
const { cleanupExpiredSessions } = require('../server/session');

function extractCookie(setCookieHeaders, name) {
  if (!setCookieHeaders) return null;
  const arr = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  for (const raw of arr) {
    if (raw.startsWith(`${name}=`)) {
      return raw.split(';')[0];
    }
  }
  return null;
}

async function request(handler, method, path, { cookie = null, body = null } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.url = path;
  req.headers = { host: 'localhost' };
  if (cookie) req.headers['cookie'] = cookie;
  if (body !== null) req.headers['content-type'] = 'application/json';
  req.socket = { remoteAddress: '127.0.0.1', encrypted: false };

  const resHeaders = {};
  const chunks = [];
  let statusCode = 200;

  let resolveDone;
  const donePromise = new Promise(resolve => { resolveDone = resolve; });

  const res = {
    setHeader(k, v) { resHeaders[k.toLowerCase()] = v; },
    getHeader(k) { return resHeaders[k.toLowerCase()]; },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) {
        resHeaders[k.toLowerCase()] = v;
      }
    },
    end(data) {
      if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
      resolveDone();
    }
  };

  const handlerPromise = handler(req, res);
  if (body !== null) {
    req.emit('data', Buffer.from(JSON.stringify(body)));
  }
  req.emit('end');

  await Promise.all([handlerPromise, donePromise]);

  const rawBody = Buffer.concat(chunks).toString('utf8');
  let json = {};
  try { json = JSON.parse(rawBody); } catch { /* ignore */ }
  return { status: statusCode, json, setCookie: resHeaders['set-cookie'] };
}

test('AskOli Session Isolation, Chat History, Analytics & Existing Functionality', async (t) => {
  const db = initDatabase(':memory:', {
    adminPassword: 'test-admin-password',
    nodeEnv: 'test'
  });

  const handler = createApp(db, {
    sessionSecret: 'test-secret-key-at-least-32-chars-long',
    nodeEnv: 'test',
    chatRateLimit: 500
  });

  let visitorACookie;
  let visitorAConv1;
  let visitorBCookie;
  let visitorBConv1;
  let adminCookie;

  await t.test('Test 1: Visitor A sends 3 questions and conversation/messages are saved', async () => {
    const initA = await request(handler, 'GET', '/api/session/init');
    assert.equal(initA.status, 200);
    assert.equal(initA.json.isNewSession, true);
    visitorACookie = extractCookie(initA.setCookie, 'askoli_sid');
    assert.ok(visitorACookie, 'Visitor A should receive HttpOnly askoli_sid cookie');

    const q1 = await request(handler, 'POST', '/api/chat/message', {
      cookie: visitorACookie,
      body: { message: 'How do I request a Transcript of Records?' }
    });
    assert.equal(q1.status, 200);
    assert.ok(q1.json.conversationId);
    assert.ok(q1.json.botMessage.content.includes('Registrar'));
    visitorAConv1 = q1.json.conversationId;

    const q2 = await request(handler, 'POST', '/api/chat/message', {
      cookie: visitorACookie,
      body: { conversationId: visitorAConv1, message: 'Where is the Registrar Office located?' }
    });
    assert.equal(q2.status, 200);
    assert.equal(q2.json.conversationId, visitorAConv1);

    const q3 = await request(handler, 'POST', '/api/chat/message', {
      cookie: visitorACookie,
      body: { conversationId: visitorAConv1, message: 'What programs does Olivarez College offer?' }
    });
    assert.equal(q3.status, 200);
    assert.equal(q3.json.conversationId, visitorAConv1);

    const histA = await request(handler, 'GET', `/api/conversations/${visitorAConv1}/messages`, {
      cookie: visitorACookie
    });
    assert.equal(histA.status, 200);
    assert.equal(histA.json.messages.length, 6); // 3 user + 3 bot
  });

  await t.test('Test 2: Visitor B has independent session and cannot see Visitor A messages', async () => {
    const initB = await request(handler, 'GET', '/api/session/init');
    assert.equal(initB.status, 200);
    assert.equal(initB.json.isNewSession, true);
    assert.equal(initB.json.messages.length, 0);
    visitorBCookie = extractCookie(initB.setCookie, 'askoli_sid');
    assert.notEqual(visitorBCookie, visitorACookie);

    const qB = await request(handler, 'POST', '/api/chat/message', {
      cookie: visitorBCookie,
      body: { message: 'What are the library hours?' }
    });
    assert.equal(qB.status, 200);
    visitorBConv1 = qB.json.conversationId;
    assert.notEqual(visitorBConv1, visitorAConv1);

    const listB = await request(handler, 'GET', '/api/conversations', { cookie: visitorBCookie });
    assert.equal(listB.status, 200);
    assert.equal(listB.json.conversations.length, 1);
    assert.equal(listB.json.conversations[0].id, visitorBConv1);
  });

  await t.test('Test 3: Refreshing Browser A retrieves Visitor A session & history', async () => {
    const refreshA = await request(handler, 'GET', '/api/session/init', { cookie: visitorACookie });
    assert.equal(refreshA.status, 200);
    assert.equal(refreshA.json.isNewSession, false);
    assert.equal(refreshA.json.activeConversationId, visitorAConv1);
    assert.equal(refreshA.json.messages.length, 6);
  });

  await t.test('Test 4: New Chat creates new conversation under same session without mixing context', async () => {
    const newChat = await request(handler, 'POST', '/api/chat/new', { cookie: visitorACookie });
    assert.equal(newChat.status, 201);
    const visitorAConv2 = newChat.json.conversationId;
    assert.notEqual(visitorAConv2, visitorAConv1);

    const msgNew = await request(handler, 'POST', '/api/chat/message', {
      cookie: visitorACookie,
      body: { conversationId: visitorAConv2, message: 'What is the uniform policy?' }
    });
    assert.equal(msgNew.status, 200);

    // Previous conversation remains stored and untouched
    const oldHist = await request(handler, 'GET', `/api/conversations/${visitorAConv1}/messages`, {
      cookie: visitorACookie
    });
    assert.equal(oldHist.status, 200);
    assert.equal(oldHist.json.messages.length, 6);

    const newHist = await request(handler, 'GET', `/api/conversations/${visitorAConv2}/messages`, {
      cookie: visitorACookie
    });
    assert.equal(newHist.status, 200);
    assert.equal(newHist.json.messages.length, 2);
  });

  await t.test('Test 5: Unauthorized access to another session conversation is rejected (403)', async () => {
    const stealRead = await request(handler, 'GET', `/api/conversations/${visitorAConv1}/messages`, {
      cookie: visitorBCookie
    });
    assert.equal(stealRead.status, 403);

    const stealPost = await request(handler, 'POST', '/api/chat/message', {
      cookie: visitorBCookie,
      body: { conversationId: visitorAConv1, message: 'Injected message' }
    });
    assert.equal(stealPost.status, 403);
  });

  await t.test('Test 8: Unknown / out-of-scope questions are recorded as unanswered in analytics', async () => {
    const unknown = await request(handler, 'POST', '/api/chat/message', {
      cookie: visitorBCookie,
      body: { conversationId: visitorBConv1, message: 'What is the capital of Mars?' }
    });
    assert.equal(unknown.status, 200);
    assert.equal(unknown.json.botMessage.isUnanswered, true);
  });

  await t.test('Test 6 & Test 7: Admin auth, analytics accuracy, and date filters', async () => {
    // Ordinary visitor cannot access analytics
    const unauth = await request(handler, 'GET', '/api/admin/analytics/summary?range=today', {
      cookie: visitorACookie
    });
    assert.equal(unauth.status, 401);

    // Admin login
    const login = await request(handler, 'POST', '/api/admin/login', {
      body: { password: 'test-admin-password' }
    });
    assert.equal(login.status, 200);
    adminCookie = extractCookie(login.setCookie, 'askoli_admin_sid');
    assert.ok(adminCookie);

    const sumToday = await request(handler, 'GET', '/api/admin/analytics/summary?range=today', {
      cookie: adminCookie
    });
    assert.equal(sumToday.status, 200);
    assert.equal(sumToday.json.summary.totalVisitors, 2); // Visitor A & Visitor B
    assert.equal(sumToday.json.summary.totalConversations, 3); // A conv1, A conv2, B conv1
    assert.equal(sumToday.json.summary.totalInquiries, 6); // 3 + 1 + 1 + 1
    assert.equal(sumToday.json.summary.totalAiResponses, 6);
    assert.equal(sumToday.json.summary.unansweredInquiries, 1);
    assert.equal(sumToday.json.summary.avgInquiriesPerConversation, 2);
    assert.ok(sumToday.json.summary.kbRetrievalRate > 0);
    assert.ok(sumToday.json.summary.sourceReferenceRate > 0);

    // Test all date filter presets & new chart fields
    for (const range of ['today', '7d', '30d', 'this_month', 'prev_month']) {
      const r = await request(handler, 'GET', `/api/admin/analytics/charts?range=${range}`, {
        cookie: adminCookie
      });
      assert.equal(r.status, 200);
      assert.ok(Array.isArray(r.json.charts.visitorActivity));
      assert.equal(r.json.charts.peakUsageHours.length, 24);
      assert.ok(Array.isArray(r.json.charts.responseTimeTrend));
      assert.ok(Array.isArray(r.json.charts.categoryTrends));
    }

    const custom = await request(handler, 'GET', '/api/admin/analytics/tables?range=custom&start=2026-01-01&end=2026-12-31', {
      cookie: adminCookie
    });
    assert.equal(custom.status, 200);
    assert.ok(custom.json.tables.recentActivity.length > 0);
    assert.equal(custom.json.tables.unansweredInquiries.length, 1);
    assert.ok(custom.json.tables.topTopics.length > 0);
    assert.ok(custom.json.tables.mostUsedKbEntries.length > 0);
    assert.ok(custom.json.tables.leastUsedKbEntries.length > 0);
    assert.equal(custom.json.tables.knowledgeGapAnalysis.length, 1);

    // Feedback submission & isolation check
    const msgListA = await request(handler, 'GET', `/api/conversations/${visitorAConv1}/messages`, {
      cookie: visitorACookie
    });
    const botMsgA = msgListA.json.messages.find(m => m.role === 'bot');
    const fbOk = await request(handler, 'POST', '/api/chat/feedback', {
      cookie: visitorACookie,
      body: { messageId: botMsgA.id, rating: 'helpful' }
    });
    assert.equal(fbOk.status, 200);

    const fbSteal = await request(handler, 'POST', '/api/chat/feedback', {
      cookie: visitorBCookie,
      body: { messageId: botMsgA.id, rating: 'not_helpful' }
    });
    assert.equal(fbSteal.status, 403);

    const sumFb = await request(handler, 'GET', '/api/admin/analytics/summary?range=today', {
      cookie: adminCookie
    });
    assert.equal(sumFb.json.summary.feedbackTotal, 1);
    assert.equal(sumFb.json.summary.feedbackHelpful, 1);
    assert.equal(sumFb.json.summary.helpfulnessRate, 100);
  });

  await t.test('Test 9: Expired session generates new anonymous session without inheriting old conversations', async () => {
    // Force-expire Visitor B's session in DB
    db.prepare(`UPDATE visitor_sessions SET expires_at = '2020-01-01 00:00:00'`).run();
    cleanupExpiredSessions(db);

    const nextInit = await request(handler, 'GET', '/api/session/init', { cookie: visitorBCookie });
    assert.equal(nextInit.status, 200);
    assert.equal(nextInit.json.isNewSession, true);
    assert.equal(nextInit.json.messages.length, 0);
    const newCookie = extractCookie(nextInit.setCookie, 'askoli_sid');
    assert.notEqual(newCookie, visitorBCookie);

    // Old conversation cannot be accessed by new session
    const oldAccess = await request(handler, 'GET', `/api/conversations/${visitorBConv1}/messages`, {
      cookie: newCookie
    });
    assert.equal(oldAccess.status, 403);
  });

  await t.test('Test 10: Existing KB management, AI settings & public settings secrecy', async () => {
    const pub = await request(handler, 'GET', '/api/settings/public');
    assert.equal(pub.status, 200);
    assert.equal(pub.json.ai.apiKey, undefined, 'API key must never be exposed in public settings');

    const kbAdd = await request(handler, 'POST', '/api/admin/kb', {
      cookie: adminCookie,
      body: {
        title: 'Test Shuttle Service',
        category: 'Services',
        content: 'Olivarez College shuttle runs every 30 minutes.',
        source: 'Admin Test',
        status: 'active'
      }
    });
    assert.equal(kbAdd.status, 201);
  });
});
