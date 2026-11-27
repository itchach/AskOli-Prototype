-- ============================================================================
-- AskOli Migration 002: Enhanced Analytics Tracking & Visitor Feedback
-- Preserves all existing tables and records
-- ============================================================================

PRAGMA foreign_keys = ON;

-- Add reliable answer classification, retrieval tracking, source flag, and topic to messages
ALTER TABLE messages ADD COLUMN answer_status TEXT NOT NULL DEFAULT 'answered';
ALTER TABLE messages ADD COLUMN unanswered_reason TEXT;
ALTER TABLE messages ADD COLUMN kb_retrieved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN kb_entry_id TEXT;
ALTER TABLE messages ADD COLUMN has_source INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN topic TEXT;

-- Anonymous visitor answer feedback (no PII)
CREATE TABLE IF NOT EXISTS message_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  rating TEXT NOT NULL CHECK (rating IN ('helpful', 'not_helpful')),
  topic TEXT,
  category TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (message_id, session_id),
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
  FOREIGN KEY (session_id) REFERENCES visitor_sessions(id) ON DELETE CASCADE,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_kb_entry ON messages(kb_entry_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_topic ON messages(topic, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(answer_status, created_at);
CREATE INDEX IF NOT EXISTS idx_feedback_created ON message_feedback(created_at, rating);
