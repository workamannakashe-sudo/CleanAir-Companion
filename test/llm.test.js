import test from 'node:test';
import assert from 'node:assert/strict';
import { narrate, answerQuestion } from '../src/llm.js';
import { createApp } from '../server.js';

async function withServer(opts, fn) {
  const server = createApp(opts);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test('narrate uses Gemini API when geminiApiKey (or AQ. key) is provided', async () => {
  let capturedUrl = '';
  let capturedBody = null;
  const fetchImpl = async (url, init) => {
    capturedUrl = String(url);
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Wear a fitted N95 today.' }] } }],
      }),
    };
  };

  const plan = {
    summary: 'Poor air',
    category: 'Poor',
    protocol: null,
    bestWindow: { label: '2 PM - 4 PM' },
    doToday: [{ title: 'Wear N95', personal: 'High', collective: 'Low', confidence: 'High' }],
    assumptions: [],
  };

  const note = await narrate({
    plan,
    question: 'Should I walk outside?',
    geminiApiKey: 'AQ.test_key_123',
    geminiModel: 'gemini-3.8-flash',
    fetchImpl,
  });

  assert.equal(note, 'Wear a fitted N95 today.');
  assert.match(capturedUrl, /generativelanguage\.googleapis\.com.*gemini-3\.8-flash:generateContent/);
  assert.ok(capturedBody.systemInstruction.parts[0].text.includes('CleanAir Companion'));
  assert.ok(capturedBody.contents[0].parts[0].text.includes('Should I walk outside?'));
});

test('answerQuestion strips angle brackets and degrades gracefully on 503', async () => {
  let capturedPrompt = '';
  const okFetch = async (_url, init) => {
    capturedPrompt = JSON.parse(init.body).contents[0].parts[0].text;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Keep children indoors during the worst hours.' }] } }],
      }),
    };
  };

  const res = await answerQuestion({
    question: '<script>alert(1)</script>Is school safe?',
    context: { place: 'Pune', aqi: 240, category: 'Poor' },
    geminiApiKey: 'AQ.test_key',
    fetchImpl: okFetch,
  });

  assert.equal(res.provider, 'gemini');
  assert.equal(res.answer, 'Keep children indoors during the worst hours.');
  assert.doesNotMatch(capturedPrompt, /<script>/);

  // 503 fallback
  const failFetch = async () => ({ ok: false, status: 503 });
  const fallback = await answerQuestion({
    question: 'Is school safe?',
    context: { place: 'Pune' },
    geminiApiKey: 'AQ.test_key',
    fetchImpl: failFetch,
  });
  assert.equal(fallback.provider, 'local');
  assert.equal(fallback.answer, null);
});

test('POST /api/ask and GET /api/ai-status work securely without leaking keys', async () => {
  const secretKey = 'AQ.super_secret_test_key_do_not_leak';
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ content: { parts: [{ text: 'Run your purifier in the bedroom.' }] } }],
    }),
  });

  await withServer({ fetchImpl, env: { GEMINI_API_KEY: secretKey, GEMINI_MODEL: 'gemini-3.8-flash' } }, async (base) => {
    const statusRes = await fetch(`${base}/api/ai-status`);
    assert.equal(statusRes.status, 200);
    const statusText = await statusRes.text();
    assert.doesNotMatch(statusText, /super_secret_test_key/);
    assert.deepEqual(JSON.parse(statusText), { configured: true, provider: 'gemini' });

    const askRes = await fetch(`${base}/api/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'How do I sleep safely?', context: { place: 'Pune', aqi: 210 } }),
    });
    assert.equal(askRes.status, 200);
    const askData = await askRes.json();
    assert.equal(askData.provider, 'gemini');
    assert.equal(askData.answer, 'Run your purifier in the bedroom.');

    // Invalid empty question -> 400
    const badRes = await fetch(`${base}/api/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: '   ' }),
    });
    assert.equal(badRes.status, 400);
  });
});
