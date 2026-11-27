/* ============================================
   AskOli — Comprehensive Analytics Query Engine
   Parameterized SQLite queries, Asia/Manila timezone
   ============================================ */

const { maskSessionId } = require('./session');

const TZ_OFFSET_MS = 8 * 3600 * 1000; // Asia/Manila UTC+8

function toSqliteUtc(ms) {
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
}

function getManilaParts(utcMs = Date.now()) {
  const shifted = new Date(utcMs + TZ_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate()
  };
}

function manilaDayStartUtcMs(year, month, day) {
  return Date.UTC(year, month, day, 0, 0, 0) - TZ_OFFSET_MS;
}

function parseDateInput(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return { year: y, month: m - 1, day: d };
}

function resolveDateRange(range = '7d', startParam = '', endParam = '', nowMs = Date.now()) {
  const { year, month, day } = getManilaParts(nowMs);
  let startUtcMs;
  let endUtcMs;

  switch (range) {
    case 'today': {
      startUtcMs = manilaDayStartUtcMs(year, month, day);
      endUtcMs = manilaDayStartUtcMs(year, month, day + 1) - 1;
      break;
    }
    case '30d': {
      startUtcMs = manilaDayStartUtcMs(year, month, day - 29);
      endUtcMs = manilaDayStartUtcMs(year, month, day + 1) - 1;
      break;
    }
    case 'this_month': {
      startUtcMs = manilaDayStartUtcMs(year, month, 1);
      endUtcMs = manilaDayStartUtcMs(year, month + 1, 1) - 1;
      break;
    }
    case 'prev_month': {
      startUtcMs = manilaDayStartUtcMs(year, month - 1, 1);
      endUtcMs = manilaDayStartUtcMs(year, month, 1) - 1;
      break;
    }
    case 'custom': {
      const s = parseDateInput(startParam);
      const e = parseDateInput(endParam);
      if (!s || !e) {
        return { error: 'Invalid custom date range. Expected YYYY-MM-DD for start and end.' };
      }
      startUtcMs = manilaDayStartUtcMs(s.year, s.month, s.day);
      endUtcMs = manilaDayStartUtcMs(e.year, e.month, e.day + 1) - 1;
      if (startUtcMs > endUtcMs) {
        return { error: 'Start date must be on or before end date.' };
      }
      break;
    }
    case '7d':
    default: {
      range = '7d';
      startUtcMs = manilaDayStartUtcMs(year, month, day - 6);
      endUtcMs = manilaDayStartUtcMs(year, month, day + 1) - 1;
      break;
    }
  }

  return {
    range,
    startSql: toSqliteUtc(startUtcMs),
    endSql: toSqliteUtc(endUtcMs),
    startDate: new Date(startUtcMs + TZ_OFFSET_MS).toISOString().slice(0, 10),
    endDate: new Date(endUtcMs + TZ_OFFSET_MS).toISOString().slice(0, 10)
  };
}

function buildDateSeries(startDate, endDate) {
  const days = [];
  const cur = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  let guard = 0;
  while (cur <= end && guard < 366) {
    days.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard++;
  }
  return days;
}

function pct(part, total) {
  if (!total || total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function getSummary(db, bounds) {
  const { startSql, endSql } = bounds;

  const totalVisitors = db.prepare(`
    SELECT COUNT(DISTINCT id) AS cnt
    FROM visitor_sessions
    WHERE started_at BETWEEN ? AND ?
  `).get(startSql, endSql).cnt;

  const totalConversations = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM conversations
    WHERE created_at BETWEEN ? AND ?
  `).get(startSql, endSql).cnt;

  const totalInquiries = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM messages
    WHERE role = 'user' AND created_at BETWEEN ? AND ?
  `).get(startSql, endSql).cnt;

  const totalAiResponses = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM messages
    WHERE role = 'bot' AND answer_status != 'failed' AND created_at BETWEEN ? AND ?
  `).get(startSql, endSql).cnt;

  const unansweredInquiries = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM messages
    WHERE role = 'bot' AND (is_unanswered = 1 OR answer_status IN ('unanswered', 'out_of_scope'))
      AND created_at BETWEEN ? AND ?
  `).get(startSql, endSql).cnt;

  const avgRow = db.prepare(`
    SELECT AVG(response_time_ms) AS avg_ms
    FROM messages
    WHERE role = 'bot' AND response_time_ms IS NOT NULL AND created_at BETWEEN ? AND ?
  `).get(startSql, endSql);

  const kbRetrievedCount = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM messages
    WHERE role = 'bot' AND kb_retrieved = 1 AND created_at BETWEEN ? AND ?
  `).get(startSql, endSql).cnt;

  const sourceCount = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM messages
    WHERE role = 'bot' AND has_source = 1 AND created_at BETWEEN ? AND ?
  `).get(startSql, endSql).cnt;

  const failedAiResponses = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM analytics_events
    WHERE event_type = 'ai_response_failed' AND created_at BETWEEN ? AND ?
  `).get(startSql, endSql).cnt;

  const fbRow = db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN rating = 'helpful' THEN 1 ELSE 0 END) AS helpful,
      SUM(CASE WHEN rating = 'not_helpful' THEN 1 ELSE 0 END) AS not_helpful
    FROM message_feedback
    WHERE created_at BETWEEN ? AND ?
  `).get(startSql, endSql);

  const answeredCount = Math.max(0, totalInquiries - unansweredInquiries);
  const feedbackTotal = fbRow?.total || 0;
  const feedbackHelpful = fbRow?.helpful || 0;
  const feedbackNotHelpful = fbRow?.not_helpful || 0;

  return {
    totalVisitors,
    totalConversations,
    totalInquiries,
    totalAiResponses,
    unansweredInquiries,
    avgResponseTimeMs: avgRow && avgRow.avg_ms != null ? Math.round(avgRow.avg_ms) : 0,
    avgInquiriesPerConversation: totalConversations > 0 ? Math.round((totalInquiries / totalConversations) * 100) / 100 : 0,
    answerRate: pct(answeredCount, totalInquiries),
    unansweredRate: pct(unansweredInquiries, totalInquiries),
    kbRetrievalRate: pct(kbRetrievedCount, totalInquiries),
    sourceReferenceRate: pct(sourceCount, totalAiResponses),
    failedAiResponses,
    feedbackTotal,
    feedbackHelpful,
    feedbackNotHelpful,
    helpfulnessRate: pct(feedbackHelpful, feedbackTotal)
  };
}

function fillDailySeries(days, rows, valKey = 'cnt') {
  const map = new Map(rows.map(r => [r.day, r[valKey]]));
  return days.map(day => ({ date: day, count: map.get(day) || 0 }));
}

function getCharts(db, bounds) {
  const { startSql, endSql, startDate, endDate } = bounds;
  const days = buildDateSeries(startDate, endDate);

  const visitorRows = db.prepare(`
    SELECT date(datetime(started_at, '+8 hours')) AS day, COUNT(DISTINCT id) AS cnt
    FROM visitor_sessions
    WHERE started_at BETWEEN ? AND ?
    GROUP BY day
    ORDER BY day ASC
  `).all(startSql, endSql);

  const inquiryRows = db.prepare(`
    SELECT date(datetime(created_at, '+8 hours')) AS day, COUNT(*) AS cnt
    FROM messages
    WHERE role = 'user' AND created_at BETWEEN ? AND ?
    GROUP BY day
    ORDER BY day ASC
  `).all(startSql, endSql);

  const conversationRows = db.prepare(`
    SELECT date(datetime(created_at, '+8 hours')) AS day, COUNT(*) AS cnt
    FROM conversations
    WHERE created_at BETWEEN ? AND ?
    GROUP BY day
    ORDER BY day ASC
  `).all(startSql, endSql);

  const unansweredRows = db.prepare(`
    SELECT date(datetime(created_at, '+8 hours')) AS day, COUNT(*) AS cnt
    FROM messages
    WHERE role = 'bot' AND (is_unanswered = 1 OR answer_status IN ('unanswered', 'out_of_scope'))
      AND created_at BETWEEN ? AND ?
    GROUP BY day
    ORDER BY day ASC
  `).all(startSql, endSql);

  const respTimeRows = db.prepare(`
    SELECT date(datetime(created_at, '+8 hours')) AS day, ROUND(AVG(response_time_ms)) AS avg_ms
    FROM messages
    WHERE role = 'bot' AND response_time_ms IS NOT NULL AND created_at BETWEEN ? AND ?
    GROUP BY day
    ORDER BY day ASC
  `).all(startSql, endSql);

  // Peak Usage Hours (0..23 in Asia/Manila)
  const hourRows = db.prepare(`
    SELECT CAST(strftime('%H', datetime(created_at, '+8 hours')) AS INTEGER) AS hr, COUNT(*) AS cnt
    FROM messages
    WHERE role = 'user' AND created_at BETWEEN ? AND ?
    GROUP BY hr
    ORDER BY hr ASC
  `).all(startSql, endSql);
  const hourMap = new Map(hourRows.map(r => [r.hr, r.cnt]));
  const peakUsageHours = Array.from({ length: 24 }, (_, hr) => {
    const label = hr === 0 ? '12 AM' : hr < 12 ? `${hr} AM` : hr === 12 ? '12 PM' : `${hr - 12} PM`;
    return { hour: hr, label, count: hourMap.get(hr) || 0 };
  });

  // Inquiry Categories with counts & percentages
  const topicRows = db.prepare(`
    SELECT COALESCE(NULLIF(TRIM(category), ''), 'Other') AS category, COUNT(*) AS cnt
    FROM messages
    WHERE role = 'user' AND created_at BETWEEN ? AND ?
    GROUP BY COALESCE(NULLIF(TRIM(category), ''), 'Other')
    ORDER BY cnt DESC
  `).all(startSql, endSql);
  const totalTopicInq = topicRows.reduce((acc, r) => acc + r.cnt, 0);

  // Inquiry Category Trends (top 4 categories over time)
  const topCats = topicRows.slice(0, 4).map(r => r.category);
  const categoryTrends = topCats.map(cat => {
    const rows = db.prepare(`
      SELECT date(datetime(created_at, '+8 hours')) AS day, COUNT(*) AS cnt
      FROM messages
      WHERE role = 'user'
        AND COALESCE(NULLIF(TRIM(category), ''), 'Other') = ?
        AND created_at BETWEEN ? AND ?
      GROUP BY day
      ORDER BY day ASC
    `).all(cat, startSql, endSql);
    return {
      category: cat,
      series: fillDailySeries(days, rows)
    };
  });

  const kbCategoryRows = db.prepare(`
    SELECT COALESCE(NULLIF(TRIM(category), ''), 'Uncategorized') AS category, COUNT(*) AS cnt
    FROM analytics_events
    WHERE event_type = 'kb_retrieved' AND created_at BETWEEN ? AND ?
    GROUP BY COALESCE(NULLIF(TRIM(category), ''), 'Uncategorized')
    ORDER BY cnt DESC
    LIMIT 10
  `).all(startSql, endSql);

  return {
    visitorActivity: fillDailySeries(days, visitorRows),
    inquiryActivity: fillDailySeries(days, inquiryRows),
    conversationActivity: fillDailySeries(days, conversationRows),
    unansweredTrend: fillDailySeries(days, unansweredRows),
    responseTimeTrend: fillDailySeries(days, respTimeRows, 'avg_ms'),
    peakUsageHours,
    frequentlyAskedTopics: topicRows.slice(0, 10).map(r => ({
      category: r.category,
      count: r.cnt,
      percentage: pct(r.cnt, totalTopicInq)
    })),
    categoryTrends,
    kbCategories: kbCategoryRows.map(r => ({ category: r.category, count: r.cnt }))
  };
}

function suggestActionForReason(reason) {
  switch (reason) {
    case 'Out of Scope':
      return 'Refer the question to the appropriate office';
    case 'Insufficient Information':
      return 'Update outdated information';
    case 'AI Generation Failed':
      return 'Verify official information';
    case 'Information Not Found':
    default:
      return 'Add missing information';
  }
}

function getTables(db, bounds) {
  const { startSql, endSql } = bounds;

  // Ranked Frequently Asked Topics
  const topicAgg = db.prepare(`
    SELECT
      COALESCE(NULLIF(TRIM(topic), ''), 'General Inquiry') AS topic,
      COALESCE(NULLIF(TRIM(category), ''), 'Other') AS category,
      COUNT(*) AS cnt,
      MAX(created_at) AS last_asked
    FROM messages
    WHERE role = 'user' AND created_at BETWEEN ? AND ?
    GROUP BY COALESCE(NULLIF(TRIM(topic), ''), 'General Inquiry'), COALESCE(NULLIF(TRIM(category), ''), 'Other')
    ORDER BY cnt DESC, last_asked DESC
    LIMIT 15
  `).all(startSql, endSql);
  const totalTopicCount = topicAgg.reduce((acc, r) => acc + r.cnt, 0);
  const topTopics = topicAgg.map((r, idx) => ({
    rank: idx + 1,
    topic: r.topic,
    category: r.category,
    count: r.cnt,
    percentage: pct(r.cnt, totalTopicCount),
    lastAsked: r.last_asked
  }));

  // Most Frequently Retrieved Knowledge Base Entries (from actual kb_retrieved logs)
  const kbRetrievalRows = db.prepare(`
    SELECT
      ae.kb_entry_id AS entry_id,
      COALESCE(ke.title, ae.kb_entry_id) AS title,
      COALESCE(ke.category, ae.category, 'Uncategorized') AS category,
      COUNT(*) AS retrieval_count,
      MAX(ae.created_at) AS last_retrieved
    FROM analytics_events ae
    LEFT JOIN knowledge_entries ke ON ke.id = ae.kb_entry_id
    WHERE ae.event_type = 'kb_retrieved' AND ae.created_at BETWEEN ? AND ?
    GROUP BY ae.kb_entry_id
    ORDER BY retrieval_count DESC, last_retrieved DESC
    LIMIT 15
  `).all(startSql, endSql);
  const totalRetrievals = kbRetrievalRows.reduce((acc, r) => acc + r.retrieval_count, 0);
  const mostUsedKbEntries = kbRetrievalRows.map(r => ({
    id: r.entry_id,
    title: r.title,
    category: r.category,
    retrievalCount: r.retrieval_count,
    percentage: pct(r.retrieval_count, totalRetrievals),
    lastRetrieved: r.last_retrieved
  }));

  // Least Used Knowledge Base Entries (active entries with lowest/zero retrieval in range)
  const leastUsedKbEntries = db.prepare(`
    SELECT
      ke.id,
      ke.title,
      ke.category,
      COUNT(ae.id) AS retrieval_count,
      MAX(ae.created_at) AS last_retrieved
    FROM knowledge_entries ke
    LEFT JOIN analytics_events ae
      ON ae.kb_entry_id = ke.id
      AND ae.event_type = 'kb_retrieved'
      AND ae.created_at BETWEEN ? AND ?
    WHERE ke.status = 'active'
    GROUP BY ke.id
    ORDER BY retrieval_count ASC, ke.title ASC
    LIMIT 10
  `).all(startSql, endSql).map(r => ({
    id: r.id,
    title: r.title,
    category: r.category,
    retrievalCount: r.retrieval_count,
    lastRetrieved: r.last_retrieved || null
  }));

  // Failed AI Responses (sanitized error category only, no keys/stack traces)
  const failedAiEvents = db.prepare(`
    SELECT id, conversation_id, category, metadata_json, created_at
    FROM analytics_events
    WHERE event_type = 'ai_response_failed' AND created_at BETWEEN ? AND ?
    ORDER BY id DESC
    LIMIT 20
  `).all(startSql, endSql).map(r => {
    let errorCategory = 'AI Provider Error';
    try {
      const meta = JSON.parse(r.metadata_json || '{}');
      if (meta.errorCategory) errorCategory = meta.errorCategory;
    } catch { /* ignore */ }
    return {
      id: r.id,
      errorCategory,
      category: r.category || '—',
      conversationRef: r.conversation_id ? r.conversation_id.slice(0, 12) : '—',
      createdAt: r.created_at
    };
  });

  // Unanswered Inquiries & Knowledge Gap Analysis
  const unansweredRaw = db.prepare(`
    SELECT
      b.id AS bot_msg_id,
      b.conversation_id,
      b.session_id,
      COALESCE(NULLIF(TRIM(b.category), ''), 'Unclassified') AS category,
      COALESCE(NULLIF(TRIM(b.unanswered_reason), ''), 'Information Not Found') AS reason,
      b.created_at,
      (
        SELECT u.content
        FROM messages u
        WHERE u.conversation_id = b.conversation_id
          AND u.role = 'user'
          AND u.id < b.id
        ORDER BY u.id DESC
        LIMIT 1
      ) AS user_question
    FROM messages b
    WHERE b.role = 'bot'
      AND (b.is_unanswered = 1 OR b.answer_status IN ('unanswered', 'out_of_scope'))
      AND b.created_at BETWEEN ? AND ?
    ORDER BY b.id DESC
    LIMIT 50
  `).all(startSql, endSql);

  const gapMap = new Map();
  const unansweredInquiries = unansweredRaw.map(r => {
    const q = r.user_question || '(Unavailable)';
    const key = q.trim().toLowerCase();
    const suggestedAction = suggestActionForReason(r.reason);
    if (!gapMap.has(key)) {
      gapMap.set(key, {
        question: q,
        category: r.category,
        occurrences: 0,
        lastOccurrence: r.created_at,
        reason: r.reason,
        suggestedAction
      });
    }
    gapMap.get(key).occurrences += 1;

    return {
      id: r.bot_msg_id,
      question: q,
      category: r.category,
      reason: r.reason,
      suggestedImprovement: suggestedAction,
      sessionRef: maskSessionId(r.session_id),
      conversationRef: r.conversation_id ? r.conversation_id.slice(0, 12) : '—',
      createdAt: r.created_at
    };
  });

  const knowledgeGapAnalysis = Array.from(gapMap.values())
    .sort((a, b) => b.occurrences - a.occurrences)
    .slice(0, 15);

  // Negative Feedback Topics
  const negativeFeedbackTopics = db.prepare(`
    SELECT
      COALESCE(NULLIF(TRIM(topic), ''), 'General Inquiry') AS topic,
      COALESCE(NULLIF(TRIM(category), ''), 'Other') AS category,
      SUM(CASE WHEN rating = 'not_helpful' THEN 1 ELSE 0 END) AS not_helpful_count,
      COUNT(*) AS total_count
    FROM message_feedback
    WHERE created_at BETWEEN ? AND ?
    GROUP BY COALESCE(NULLIF(TRIM(topic), ''), 'General Inquiry'), COALESCE(NULLIF(TRIM(category), ''), 'Other')
    HAVING not_helpful_count > 0
    ORDER BY not_helpful_count DESC
    LIMIT 10
  `).all(startSql, endSql).map(r => ({
    topic: r.topic,
    category: r.category,
    notHelpfulCount: r.not_helpful_count,
    totalCount: r.total_count
  }));

  // Recent Activity
  const recentActivity = db.prepare(`
    SELECT id, event_type, session_id, conversation_id, category, response_time_ms, created_at
    FROM analytics_events
    WHERE created_at BETWEEN ? AND ?
    ORDER BY id DESC
    LIMIT 25
  `).all(startSql, endSql).map(ev => ({
    id: ev.id,
    eventType: ev.event_type,
    sessionRef: maskSessionId(ev.session_id),
    conversationRef: ev.conversation_id ? ev.conversation_id.slice(0, 12) : '—',
    category: ev.category || '—',
    responseTimeMs: ev.response_time_ms,
    createdAt: ev.created_at
  }));

  return {
    topTopics,
    mostUsedKbEntries,
    leastUsedKbEntries,
    failedAiEvents,
    knowledgeGapAnalysis,
    unansweredInquiries,
    negativeFeedbackTopics,
    recentActivity
  };
}

module.exports = {
  resolveDateRange,
  getSummary,
  getCharts,
  getTables
};
