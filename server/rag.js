/* ============================================
   AskOli — Backend RAG & Knowledge Base Engine
   Ported from frontend chatEngine & knowledgeBase
   ============================================ */

const OLIVAREZ_KEYWORDS = [
  'olivarez', 'college', 'school', 'campus', 'university',
  'enroll', 'enrollment', 'enrolment', 'register', 'registration',
  'tuition', 'fee', 'payment', 'cashier', 'pay',
  'registrar', 'record', 'transcript', 'tor', 'diploma', 'certificate',
  'document', 'request', 'form', 'clearance',
  'requirement', 'requirements', 'needed', 'submit',
  'schedule', 'class', 'subject', 'course', 'curriculum', 'program',
  'grade', 'grading', 'gwa', 'exam', 'examination', 'midterm', 'final',
  'teacher', 'professor', 'instructor', 'faculty', 'dean', 'department',
  'student', 'id', 'handbook', 'manual',
  'library', 'lab', 'laboratory', 'computer', 'gymnasium', 'gym', 'chapel',
  'office', 'guidance', 'counseling', 'admissions', 'admission',
  'scholarship', 'financial', 'assistance',
  'uniform', 'dress', 'code', 'attendance', 'absent', 'absence',
  'policy', 'rule', 'regulation', 'violation', 'disciplinary',
  'organization', 'org', 'club', 'society', 'council',
  'portal', 'online', 'account', 'login', 'password',
  'transfer', 'transferee', 'shifting', 'shift',
  'good moral', 'moral', 'character',
  'clinic', 'health', 'nurse', 'medical',
  'calendar', 'academic', 'semester', 'year',
  'facility', 'facilities', 'building', 'room', 'location', 'where',
  'procedure', 'step', 'process', 'how',
  'service', 'services',
  'bsit', 'bsba', 'bscrim', 'bsed', 'beed', 'bshm', 'bstm',
  'senior high', 'shs', 'stem', 'abm', 'humss', 'tvl',
  'contact', 'email', 'phone', 'address',
  'hours', 'open', 'time', 'schedule',
  'apply', 'application', 'admit', 'entrance', 'interview',
  'claim', 'release', 'intramurals', 'sports', 'pe', 'physical education',
  'mass', 'ministry', 'retreat', 'recollection',
  'sucat', 'parañaque', 'paranaque',
  'replacement', 'lost', 'replace',
  'credit', 'evaluation', 'overload', 'underload',
  'outreach', 'community', 'refund', 'assessment', 'balance',
  'faq', 'question', 'information', 'info', 'ask', 'askoli', 'oli'
];

const GREETING_PATTERNS = [
  /^(hi|hello|hey|good\s*(morning|afternoon|evening)|howdy|greetings|sup|yo)\b/i,
  /^(what's up|whats up|how are you)\b/i
];

const GREETING_RESPONSES = [
  "Hello! 👋 I'm **AskOli**, your AI-based information assistant for **Olivarez College**.\n\nHow can I help you today? You can ask me about:\n• Document requests and procedures\n• Enrollment requirements\n• School facilities and offices\n• Policies and services\n• Academic information\n\nJust type your question below!",
  "Hi there! 👋 Welcome to **AskOli**!\n\nI'm here to help you with any questions about **Olivarez College**. Whether it's about enrollment, documents, school services, or campus facilities — just ask away!",
  "Good day! 😊 I'm **AskOli**, your dedicated Olivarez College information assistant.\n\nFeel free to ask me anything about the school — from procedures and requirements to facilities and policies. I'm here to help!"
];

const THANKS_PATTERNS = [/^(thank|thanks|ty|thank you|salamat|tnx|thx)\b/i];

const THANKS_RESPONSES = [
  "You're welcome! 😊 If you have more questions about Olivarez College, feel free to ask anytime!",
  "Glad I could help! Don't hesitate to ask if you need anything else about Olivarez College.",
  "You're welcome! I'm always here to help with your Olivarez College questions. 😊"
];

const HELP_PATTERNS = [
  /what can you (do|help|answer|tell)/i,
  /what (are you|do you do)/i,
  /help me/i,
  /how (do|can) (i|you) (use|work)/i
];

const HELP_RESPONSE = "I'm **AskOli**, an AI-based information assistant designed exclusively for **Olivarez College**. Here's what I can help you with:\n\n📄 **Documents** — How to request TOR, Good Moral, Diploma, and other documents\n📋 **Procedures** — Step-by-step guides for enrollment, clearance, transfers, etc.\n📝 **Requirements** — What documents and items you need for various processes\n🏫 **Facilities** — Information about the library, labs, gymnasium, chapel, etc.\n🏢 **Offices** — Locations, services, and hours of school offices\n📜 **Policies** — School rules on uniforms, attendance, academic honesty, etc.\n🎓 **Academic Info** — Programs, grading system, academic calendar\n❓ **FAQs** — Tuition fees, school hours, contact information\n\nJust type your question and I'll do my best to help!";

const REJECTION_MESSAGES = [
  "I'm sorry, but I can only provide information related to **Olivarez College**. If you have any questions about the school's programs, services, procedures, or policies, feel free to ask!",
  "That question falls outside my area of expertise. I'm specifically designed to assist with **Olivarez College** information only. Try asking about enrollment, documents, facilities, or school policies!",
  "I appreciate your curiosity, but I can only answer questions about **Olivarez College**. Please ask me about school procedures, requirements, offices, or other campus-related topics.",
  "I'm AskOli — your AI assistant exclusively for **Olivarez College** information. I can't help with that question, but I'd love to assist you with anything about the school!"
];

const NO_MATCH_MESSAGES = [
  "I'm sorry, but I don't have enough information in my Olivarez College knowledge base to answer that accurately. Please contact the appropriate school office for further assistance.",
  "That's a great question about Olivarez College, but I don't have the specific information available right now. I recommend visiting the relevant school office or checking the official school website for the most accurate details.",
  "I wasn't able to find specific information about that in my knowledge base. For the most up-to-date and accurate answer, please reach out to the appropriate Olivarez College office directly."
];

function randomFrom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function tokenize(text) {
  const stopWords = new Set(['a', 'an', 'the', 'is', 'are', 'was', 'were', 'in', 'on', 'at', 'to', 'for', 'of', 'and', 'or', 'it', 'this', 'that', 'do', 'does', 'how', 'what', 'where', 'when', 'who', 'which', 'can', 'i', 'my', 'me', 'we', 'our', 'you', 'your', 'about', 'with', 'from', 'by', 'be', 'been', 'being', 'have', 'has', 'had', 'please', 'tell']);
  return String(text || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1 && !stopWords.has(w));
}

function isInScope(query, db) {
  const lower = String(query || '').toLowerCase();
  for (const kw of OLIVAREZ_KEYWORDS) {
    if (lower.includes(kw)) return true;
  }
  const results = searchKnowledgeBase(db, query);
  return results.length > 0 && results[0].score >= 3;
}

function searchKnowledgeBase(db, query, categoryFilter = null) {
  let sql = 'SELECT id, title, category, content, source, status, date_added, last_updated FROM knowledge_entries';
  const params = [];
  if (categoryFilter) {
    sql += ' WHERE category = ?';
    params.push(categoryFilter);
  }
  const entries = db.prepare(sql).all(...params);
  const terms = tokenize(query);

  if (terms.length === 0) {
    return entries.map(entry => ({ entry, score: 0 }));
  }

  return entries
    .map(entry => {
      const titleLower = entry.title.toLowerCase();
      const contentLower = entry.content.toLowerCase();
      const catLower = entry.category.toLowerCase();
      let score = 0;

      for (const term of terms) {
        if (titleLower.includes(term)) score += 5;
        if (catLower.includes(term)) score += 3;
        if (contentLower.includes(term)) score += 2;
      }

      const queryLower = query.toLowerCase().trim();
      if (titleLower.includes(queryLower)) score += 10;
      if (contentLower.includes(queryLower)) score += 5;

      return { entry, score };
    })
    .filter(r => r.score > 0)
    .sort((a, b) => b.score - a.score);
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMarkdown(text) {
  let html = String(text || '');
  const codeBlocks = [];
  html = html.replace(/```([\s\S]*?)```/g, (_, code) => {
    codeBlocks.push(`<pre><code>${escapeHtml(code.trim())}</code></pre>`);
    return `__CODE_BLOCK_${codeBlocks.length - 1}__`;
  });

  html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1" class="chat-embedded-img" loading="lazy">');
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

  const lines = html.split('\n');
  let out = '';
  let inList = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^__CODE_BLOCK_\d+__$/.test(trimmed)) {
      if (inList) { out += inList === 'ol' ? '</ol>' : '</ul>'; inList = null; }
      out += trimmed;
      continue;
    }
    if (!trimmed) {
      if (inList) { out += inList === 'ol' ? '</ol>' : '</ul>'; inList = null; }
      continue;
    }

    const olMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
    if (olMatch) {
      if (inList !== 'ol') {
        if (inList) out += '</ul>';
        out += '<ol>';
        inList = 'ol';
      }
      out += `<li>${olMatch[2]}</li>`;
      continue;
    }

    const ulMatch = trimmed.match(/^[•\-*]\s+(.+)$/);
    if (ulMatch) {
      if (inList !== 'ul') {
        if (inList) out += '</ol>';
        out += '<ul>';
        inList = 'ul';
      }
      out += `<li>${ulMatch[1]}</li>`;
      continue;
    }

    if (inList) {
      out += inList === 'ol' ? '</ol>' : '</ul>';
      inList = null;
    }
    out += `<p>${trimmed}</p>`;
  }

  if (inList) {
    out += inList === 'ol' ? '</ol>' : '</ul>';
  }

  codeBlocks.forEach((cb, idx) => {
    out = out.replace(`__CODE_BLOCK_${idx}__`, cb);
  });

  return out;
}

function formatKbEntryResponse(entry) {
  let html = `<p><strong>${escapeHtml(entry.title)}</strong></p>`;
  html += formatMarkdown(entry.content);
  if (entry.source) {
    html += `<div class="msg-source"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg><span>Source: ${escapeHtml(entry.source)}</span></div>`;
  }
  return html;
}

function detectUnansweredText(rawText) {
  const lower = String(rawText || '').toLowerCase();
  return (
    lower.includes('not currently in the authorized knowledge base') ||
    lower.includes("don't have enough information") ||
    lower.includes("don't have the specific information") ||
    lower.includes("wasn't able to find specific information")
  );
}

const TOPIC_RULES = [
  { keywords: ['tuition', 'fee', 'fees', 'payment', 'cost', 'installment', 'balance'], topic: 'Tuition and Fees', category: 'FAQs' },
  { keywords: ['tor', 'transcript'], topic: 'Transcript of Records (TOR)', category: 'Documents' },
  { keywords: ['good moral', 'moral character'], topic: 'Good Moral Certificate', category: 'Documents' },
  { keywords: ['diploma'], topic: 'Diploma Request', category: 'Documents' },
  { keywords: ['scholarship', 'financial assistance', 'discount'], topic: 'Scholarships and Discounts', category: 'Requirements' },
  { keywords: ['transferee', 'transfer'], topic: 'Transferee Admission', category: 'Procedures' },
  { keywords: ['enroll', 'enrollment', 'enrolment', 'admission', 'admissions', 'apply'], topic: 'Enrollment & Admissions', category: 'Procedures' },
  { keywords: ['program', 'programs', 'course', 'courses', 'strand', 'bsit', 'bsba', 'bscrim', 'bsed', 'bshm', 'bstm'], topic: 'Academic Programs', category: 'Academic Information' },
  { keywords: ['calendar', 'semester', 'exam', 'schedule', 'hours'], topic: 'School Calendar & Hours', category: 'Academic Information' },
  { keywords: ['registrar'], topic: 'Registrar Services', category: 'Offices' },
  { keywords: ['library'], topic: 'Library Facilities', category: 'Facilities' },
  { keywords: ['uniform', 'dress code'], topic: 'Student Uniform Policy', category: 'Policies' },
  { keywords: ['contact', 'email', 'phone', 'address', 'location'], topic: 'Contact Information', category: 'FAQs' }
];

function classifyInquiryTopic(query, topKbEntry = null) {
  if (topKbEntry) {
    return {
      topic: topKbEntry.title,
      category: topKbEntry.category
    };
  }
  const lower = String(query || '').toLowerCase();
  for (const rule of TOPIC_RULES) {
    if (rule.keywords.some(kw => lower.includes(kw))) {
      return { topic: rule.topic, category: rule.category };
    }
  }
  return { topic: 'General Inquiry', category: 'Other' };
}

function classifyErrorCategory(errMessage) {
  const lower = String(errMessage || '').toLowerCase();
  if (lower.includes('api key') || lower.includes('401') || lower.includes('403') || lower.includes('unauthorized')) {
    return 'Authentication / Key Error';
  }
  if (lower.includes('429') || lower.includes('rate') || lower.includes('quota')) {
    return 'Rate Limit / Quota Exceeded';
  }
  if (lower.includes('timeout') || lower.includes('fetch') || lower.includes('network') || lower.includes('econn')) {
    return 'Network / Timeout Error';
  }
  return 'AI Provider Error';
}

module.exports = {
  GREETING_PATTERNS,
  GREETING_RESPONSES,
  THANKS_PATTERNS,
  THANKS_RESPONSES,
  HELP_PATTERNS,
  HELP_RESPONSE,
  REJECTION_MESSAGES,
  NO_MATCH_MESSAGES,
  randomFrom,
  tokenize,
  isInScope,
  searchKnowledgeBase,
  formatMarkdown,
  formatKbEntryResponse,
  detectUnansweredText,
  classifyInquiryTopic,
  classifyErrorCategory
};
