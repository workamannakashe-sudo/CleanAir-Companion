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
 * Optional GenAI layer. Returns a short personalised narrative, or null on any failure,
 * so the deterministic plan is always available. The API key never leaves the server.
 */
export async function narrate({ plan, question, apiKey, model, geminiApiKey, geminiModel, fetchImpl = fetch }) {
  const useGemini = Boolean(geminiApiKey) || isGeminiKey(apiKey);
  const effectiveKey = geminiApiKey || apiKey;
  if (!effectiveKey) return null;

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

  try {
    if (useGemini) {
      return await callGemini({
        systemPrompt: SYSTEM_PROMPT,
        userContent: content,
        apiKey: effectiveKey,
        model: geminiModel || DEFAULT_GEMINI_MODEL,
        fetchImpl,
      });
    }
    return await callAnthropic({
      systemPrompt: SYSTEM_PROMPT,
      userContent: content,
      apiKey: effectiveKey,
      model: model || DEFAULT_ANTHROPIC_MODEL,
      fetchImpl,
    });
  } catch {
    return null;
  }
}

/**
 * Answer a free-form user question for "Ask Puff" grounded in live context.
 * Returns { answer: string | null, provider: 'gemini' | 'anthropic' | 'local' }.
 */
export async function answerQuestion({ question, context = {}, geminiApiKey, geminiModel, apiKey, model, fetchImpl = fetch }) {
  const useGemini = Boolean(geminiApiKey) || isGeminiKey(apiKey);
  const effectiveKey = geminiApiKey || apiKey;
  if (!effectiveKey) return { answer: null, provider: 'local' };

  const safeQ = String(question || '').replace(/[<>]/g, '').trim();
  const safeCtx = JSON.stringify(context).replace(/[<>]/g, '');
  const content = `<plan>${safeCtx}</plan>\n<question>${safeQ}</question>`;

  try {
    const answer = useGemini
      ? await callGemini({
          systemPrompt: SYSTEM_PROMPT,
          userContent: content,
          apiKey: effectiveKey,
          model: geminiModel || DEFAULT_GEMINI_MODEL,
          fetchImpl,
        })
      : await callAnthropic({
          systemPrompt: SYSTEM_PROMPT,
          userContent: content,
          apiKey: effectiveKey,
          model: model || DEFAULT_ANTHROPIC_MODEL,
          fetchImpl,
        });
    if (!answer) return { answer: null, provider: 'local' };
    return { answer, provider: useGemini ? 'gemini' : 'anthropic' };
  } catch {
    return { answer: null, provider: 'local' };
  }
}
