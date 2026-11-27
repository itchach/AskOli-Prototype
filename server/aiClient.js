/* ============================================
   AskOli — Backend External AI Client
   API keys remain strictly server-side
   ============================================ */

const dns = require('node:dns');
dns.setDefaultResultOrder('ipv4first');

const PROVIDER_PRESETS = {
  gemini: {
    name: 'Google Gemini',
    defaultModel: 'gemini-3.5-flash',
    models: ['gemini-3.5-flash', 'gemini-flash-lite-latest', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-flash-latest'],
    endpointType: 'gemini'
  },
  openai: {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-3.5-turbo'],
    endpointType: 'openai'
  },
  groq: {
    name: 'Groq (Ultra-Fast)',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'mixtral-8x7b-32768'],
    endpointType: 'openai'
  },
  openrouter: {
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-flash-1.5',
    models: ['google/gemini-flash-1.5', 'meta-llama/llama-3.1-8b-instruct:free', 'anthropic/claude-3.5-sonnet'],
    endpointType: 'openai'
  },
  custom: {
    name: 'Custom (OpenAI-Compatible / Ollama / LocalAI)',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'llama3',
    models: ['llama3', 'mistral', 'custom'],
    endpointType: 'openai'
  }
};

function buildSystemPrompt(kbContextText = '') {
  return `You are AskOli, the dedicated, futuristic AI-based information assistant for Olivarez College (located in Parañaque City / Sucat, Metro Manila, Philippines).

CORE MISSION & SCOPE:
- You ONLY provide verified, reliable information regarding Olivarez College (admissions, enrollment procedures, document requests such as TOR/Diploma/Good Moral, school facilities, offices, campus services, grading system, academic policies, uniform policy, student organizations, fees, contact info, schedules, and FAQs).
- If the user asks general questions unrelated to Olivarez College (e.g. weather, cooking, world capitals, general coding, sports, personal advice, unrelated trivia), YOU MUST POLITELY REFUSE and state that you are domain-specific to Olivarez College.
- If the question is about Olivarez College but the information is NOT in the authorized knowledge base or your context, state clearly and politely that the specific information is not currently in the authorized knowledge base and advise them to visit the relevant school office (e.g., Registrar's Office, Admissions, Cashier, Dean's Office). DO NOT INVENT or hallucinate school policies or contact details.

FORMATTING & PERSONA:
- Persona: Futuristic, intelligent, highly respectful, clear, and academic.
- Structure responses clearly with numbered steps, bullet points (•), and bold key terms.
- Support markdown images: ![description](url) if relevant.
- Keep answers concise, factual, and direct.

AUTHORIZED OLIVAREZ COLLEGE KNOWLEDGE BASE CONTEXT:
${kbContextText ? kbContextText : 'Use standard authorized Olivarez College institutional facts and procedures.'}`;
}

const GEMINI_FALLBACK_MODELS = ['gemini-3.5-flash', 'gemini-flash-lite-latest', 'gemini-3.6-flash'];

async function callGeminiApi(apiKey, model, systemPrompt, conversationHistory, userMessage, temperature = 0.2, maxTokens = 1000, _triedModels = []) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const priorTurns = conversationHistory.filter(item => item && (item.content || item.text));
  const lastTurn = priorTurns[priorTurns.length - 1];
  const historyToUse = (lastTurn && lastTurn.role === 'user' && (lastTurn.content || lastTurn.text) === userMessage)
    ? priorTurns.slice(0, -1)
    : priorTurns;

  const contents = [];
  for (const item of historyToUse.slice(-6)) {
    contents.push({
      role: item.role === 'user' ? 'user' : 'model',
      parts: [{ text: item.content || item.text }]
    });
  }
  contents.push({ role: 'user', parts: [{ text: userMessage }] });

  const tried = [..._triedModels, model];
  const nextFallback = GEMINI_FALLBACK_MODELS.find(m => !tried.includes(m));

  let resp;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature, maxOutputTokens: maxTokens }
      })
    });
  } catch (err) {
    if (nextFallback) {
      return callGeminiApi(apiKey, nextFallback, systemPrompt, conversationHistory, userMessage, temperature, maxTokens, tried);
    }
    const detail = err.cause?.code || err.cause?.message || err.name || '';
    throw new Error(detail ? `${err.message} (${detail})` : err.message);
  }

  const data = await resp.json();
  if (!resp.ok) {
    const errMsg = data.error?.message || `Gemini API Error (${resp.status})`;
    // Retry with fallback model on transient 429/503 demand or quota limits
    if ((resp.status === 429 || resp.status === 503) && nextFallback) {
      return callGeminiApi(apiKey, nextFallback, systemPrompt, conversationHistory, userMessage, temperature, maxTokens, tried);
    }
    throw new Error(errMsg);
  }

  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Empty response returned by Gemini API');
  return text;
}

async function callOpenAiCompatibleApi(baseUrl, apiKey, model, systemPrompt, conversationHistory, userMessage, temperature = 0.2, maxTokens = 1000) {
  const endpoint = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const messages = [{ role: 'system', content: systemPrompt }];

  const priorTurns = conversationHistory.filter(item => item && (item.content || item.text));
  const lastTurn = priorTurns[priorTurns.length - 1];
  const historyToUse = (lastTurn && lastTurn.role === 'user' && (lastTurn.content || lastTurn.text) === userMessage)
    ? priorTurns.slice(0, -1)
    : priorTurns;

  for (const item of historyToUse.slice(-6)) {
    messages.push({
      role: item.role === 'user' ? 'user' : 'assistant',
      content: item.content || item.text
    });
  }
  messages.push({ role: 'user', content: userMessage });

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens })
  });

  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.error?.message || `API Error (${resp.status})`);
  }

  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('Empty response returned by AI Provider');
  return text;
}

async function generateResponse(aiSettings, userMessage, conversationHistory = [], kbResults = []) {
  if (!aiSettings || !aiSettings.enabled || !aiSettings.apiKey) {
    throw new Error('External AI is not enabled or API Key is missing.');
  }

  let kbContext = '';
  if (aiSettings.mode === 'hybrid_rag' && kbResults.length > 0) {
    kbContext = kbResults
      .slice(0, 4)
      .filter(r => r.entry.status === 'active')
      .map(r => `[Entry: ${r.entry.title} | Category: ${r.entry.category} | Source: ${r.entry.source || 'Official'}]\n${r.entry.content}`)
      .join('\n\n---\n\n');
  }

  const systemPrompt = buildSystemPrompt(kbContext);
  const preset = PROVIDER_PRESETS[aiSettings.provider] || PROVIDER_PRESETS.gemini;
  const model = aiSettings.model || preset.defaultModel;

  let text;
  if (preset.endpointType === 'gemini') {
    text = await callGeminiApi(aiSettings.apiKey, model, systemPrompt, conversationHistory, userMessage, aiSettings.temperature, aiSettings.max_tokens);
  } else {
    const baseUrl = aiSettings.provider === 'custom' ? (aiSettings.custom_base_url || aiSettings.customBaseUrl) : preset.baseUrl;
    text = await callOpenAiCompatibleApi(baseUrl, aiSettings.apiKey, model, systemPrompt, conversationHistory, userMessage, aiSettings.temperature, aiSettings.max_tokens);
  }

  return {
    text,
    modelUsed: `${preset.name} (${model})`
  };
}

async function testConnection(settings) {
  try {
    if (!settings.apiKey && settings.provider !== 'custom') {
      return { success: false, message: 'Please enter an API Key first.' };
    }
    const result = await generateResponse(
      { ...settings, enabled: true, mode: 'external_only' },
      'Respond with: "Olivarez College AI Link Active"',
      [],
      []
    );
    return {
      success: true,
      message: `Connected successfully! Model responded: "${result.text.slice(0, 60)}"`
    };
  } catch (err) {
    return { success: false, message: err.message };
  }
}

module.exports = {
  PROVIDER_PRESETS,
  generateResponse,
  testConnection
};
