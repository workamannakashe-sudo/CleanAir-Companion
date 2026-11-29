import { SYSTEM_PROMPT } from './prompt.js';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-4-6';

function isGeminiKey(key) {
  return typeof key === 'string' && (key.startsWith('AQ.') || key.startsWith('AIza'));
}

async function callGemini({ systemPrompt, userContent, apiKey, model = DEFAULT_GEMINI_MODEL, fetchImpl = fetch }) {
  const safeModel = encodeURIComponent(String(model || DEFAULT_GEMINI_MODEL).trim());
  const url = `${GEMINI_BASE}/${safeModel}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetchImpl(url, {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userContent }] }],
      generationConfig: { maxOutputTokens: 450, temperature: 0.4 },
    }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  const text = parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n').trim();
  return text ? text.slice(0, 2000) : null;
}

async function callAnthropic({ systemPrompt, userContent, apiKey, model = DEFAULT_ANTHROPIC_MODEL, fetchImpl = fetch }) {
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: 500, system: systemPrompt, messages: [{ role: 'user', content: userContent }] }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  return text ? text.slice(0, 2000) : null;
}

/**
 * Shared provider dispatcher with automatic Gemini/Anthropic selection.
 * @param {object} opts
 * @param {string} opts.userContent
 * @param {string} [opts.geminiApiKey]
 * @param {string} [opts.geminiModel]
 * @param {string} [opts.apiKey]
 * @param {string} [opts.model]
 * @param {typeof fetch} [opts.fetchImpl]
 * @returns {Promise<{ text: string | null, provider: 'gemini' | 'anthropic' | 'local' }>}
 */
async function dispatchLlm({ userContent, geminiApiKey, geminiModel, apiKey, model, fetchImpl = fetch }) {
  const useGemini = Boolean(geminiApiKey) || isGeminiKey(apiKey);
  const effectiveKey = geminiApiKey || apiKey;
  if (!effectiveKey) return { text: null, provider: 'local' };

  try {
    const text = useGemini
      ? await callGemini({
          systemPrompt: SYSTEM_PROMPT,
          userContent,
          apiKey: effectiveKey,
          model: geminiModel || DEFAULT_GEMINI_MODEL,
          fetchImpl,
        })
      : await callAnthropic({
          systemPrompt: SYSTEM_PROMPT,
          userContent,
          apiKey: effectiveKey,
          model: model || DEFAULT_ANTHROPIC_MODEL,
          fetchImpl,
        });
    if (!text) return { text: null, provider: 'local' };
    return { text, provider: useGemini ? 'gemini' : 'anthropic' };
  } catch {
    return { text: null, provider: 'local' };
  }
}

/**
 * Optional GenAI layer. Returns a short personalised narrative, or null on any failure,
 * so the deterministic plan is always available. The API key never leaves the server.
 * @param {object} opts
 * @param {object} opts.plan - Computed plan from buildPlan()
 * @param {string} [opts.question] - Optional user question
 * @param {string} [opts.apiKey] - Anthropic (or Gemini) API key
 * @param {string} [opts.model] - Anthropic model ID
 * @param {string} [opts.geminiApiKey] - Gemini API key
 * @param {string} [opts.geminiModel] - Gemini model ID
 * @param {typeof fetch} [opts.fetchImpl] - Fetch implementation for dependency injection
 * @returns {Promise<string | null>}
 */
export async function narrate({ plan, question, apiKey, model, geminiApiKey, geminiModel, fetchImpl = fetch }) {
  if (!geminiApiKey && !apiKey) return null;

  const compact = {
    summary: plan.summary,
    category: plan.category,
    protocol: plan.protocol,
    bestWindow: plan.bestWindow,
    doToday: plan.doToday.map((a) => ({ title: a.title, personal: a.personal, collective: a.collective, confidence: a.confidence })),
    assumptions: plan.assumptions,
  };
  const q = question ? String(question).replace(/[<>]/g, '') : 'Give me a short, friendly summary of what to do today.';
  const content = `<plan>${JSON.stringify(compact)}</plan>\n<question>${q}</question>`;

  const { text } = await dispatchLlm({ userContent: content, geminiApiKey, geminiModel, apiKey, model, fetchImpl });
  return text;
}

/**
 * Answer a free-form user question for "Ask Puff" grounded in live context.
 * @param {object} opts
 * @param {string} opts.question - Validated user question
 * @param {object} [opts.context] - Live AQI, weather, and household context
 * @param {string} [opts.geminiApiKey] - Gemini API key
 * @param {string} [opts.geminiModel] - Gemini model ID
 * @param {string} [opts.apiKey] - Anthropic (or Gemini) API key
 * @param {string} [opts.model] - Anthropic model ID
 * @param {typeof fetch} [opts.fetchImpl] - Fetch implementation for dependency injection
 * @returns {Promise<{ answer: string | null, provider: 'gemini' | 'anthropic' | 'local' }>}
 */
export async function answerQuestion({ question, context = {}, geminiApiKey, geminiModel, apiKey, model, fetchImpl = fetch }) {
  const safeQ = String(question || '').replace(/[<>]/g, '').trim();
  const safeCtx = JSON.stringify(context).replace(/[<>]/g, '');
  const content = `<plan>${safeCtx}</plan>\n<question>${safeQ}</question>`;

  const { text, provider } = await dispatchLlm({ userContent: content, geminiApiKey, geminiModel, apiKey, model, fetchImpl });
  return { answer: text, provider };
}
