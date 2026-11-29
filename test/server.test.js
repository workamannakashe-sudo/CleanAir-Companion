import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { clearCache } from '../src/airData.js';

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
const post = (base, body, headers = { 'Content-Type': 'application/json' }) =>
  fetch(`${base}/api/plan`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('health endpoint and security headers', async () => {
  await withServer({}, async (base) => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(res.headers.get('x-permitted-cross-domain-policies'), 'none');
    assert.match(res.headers.get('strict-transport-security'), /max-age=/);
  });
});

test('serves the app and static assets', async () => {
  await withServer({}, async (base) => {
    const home = await fetch(base);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /<html lang="en(?:-[A-Z]{2})?">/);
    assert.equal((await fetch(`${base}/app.js`)).status, 200);
  });
});

test('blocks path traversal and unknown files', async () => {
  await withServer({}, async (base) => {
    for (const p of ['/..%2f..%2fserver.js', '/%2e%2e/package.json', '/nope.html', '/%00']) {
      const res = await fetch(`${base}${p}`);
      assert.ok([400, 403, 404].includes(res.status), `${p} -> ${res.status}`);
      assert.doesNotMatch(await res.text(), /createApp|"name"/);
    }
  });
});

test('plan with a manual reading returns a full plan', async () => {
  await withServer({ env: {} }, async (base) => {
    const res = await post(base, { pm25: 220, household: { children: 1 }, commute: { mode: 'car' } });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.plan.doToday.length, 3);
    assert.ok(data.plan.protocol);
    assert.equal(data.aiNote, null);
    assert.match(data.data.source, /Manual/);
  });
});

test('plan with a city uses live data (mocked upstream)', async () => {
  clearCache();
  const fetchImpl = async (url) => {
    const u = String(url);
    const ok = (data) => ({ ok: true, status: 200, json: async () => data });
    if (u.includes('geocoding')) return ok({ results: [{ name: 'Pune', country: 'India', latitude: 18.5, longitude: 73.8 }] });
    return ok({ current: { pm2_5: 95, time: 't' }, hourly: { time: ['2026-11-29T10:00', '2026-11-29T11:00'], pm2_5: [80, 70] } });
  };
  await withServer({ fetchImpl, env: {} }, async (base) => {
    const res = await post(base, { location: { city: 'Pune' } });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.data.place, 'Pune, India');
    assert.equal(data.plan.bestWindow.label, '10:00-12:00');
  });
});

test('upstream failure gives a helpful 502 without leaking details', async () => {
  clearCache();
  const fetchImpl = async () => { throw new Error('secret internal host down'); };
  await withServer({ fetchImpl, env: {} }, async (base) => {
    const res = await post(base, { location: { city: 'Pune' } });
    assert.equal(res.status, 502);
    assert.doesNotMatch(await res.text(), /secret/);
  });
});

test('AI narrative is included when a key is set, and failures degrade gracefully', async () => {
  const good = async () => ({ ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: 'Stay in today.' }] }) });
  await withServer({ fetchImpl: good, env: { ANTHROPIC_API_KEY: 'k' } }, async (base) => {
    assert.equal((await (await post(base, { pm25: 150 })).json()).aiNote, 'Stay in today.');
  });
  const bad = async () => { throw new Error('network'); };
  await withServer({ fetchImpl: bad, env: { ANTHROPIC_API_KEY: 'k' } }, async (base) => {
    const res = await post(base, { pm25: 150 });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).aiNote, null);
  });
});

test('rejects bad input, bad JSON, wrong content type, oversize and wrong method', async () => {
  await withServer({}, async (base) => {
    assert.equal((await post(base, { pm25: -5 })).status, 400);
    assert.equal((await post(base, '{not json')).status, 400);
    assert.equal((await post(base, '{}', { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await post(base, JSON.stringify({ pm25: 50, question: 'x'.repeat(20000) }))).status, 413);
    assert.equal((await fetch(`${base}/api/plan`)).status, 405);
    assert.equal((await fetch(`${base}/`, { method: 'DELETE' })).status, 405);
  });
});

test('rate limiting returns 429', async () => {
  await withServer({ env: { RATE_LIMIT: '2' } }, async (base) => {
    assert.equal((await post(base, { pm25: 50 })).status, 200);
    assert.equal((await post(base, { pm25: 50 })).status, 200);
    assert.equal((await post(base, { pm25: 50 })).status, 429);
  });
});

test('static assets support ETag caching and return 304 on match', async () => {
  await withServer({}, async (base) => {
    const res1 = await fetch(`${base}/styles.css`);
    assert.equal(res1.status, 200);
    const etag = res1.headers.get('etag');
    assert.ok(etag, 'ETag header must be present');

    const res2 = await fetch(`${base}/styles.css`, { headers: { 'If-None-Match': etag } });
    assert.equal(res2.status, 304, 'Must return 304 Not Modified when ETag matches');
    assert.equal(await res2.text(), '');
  });
});

test('plan endpoint geocodes city when manual pm25 is provided', async () => {
  clearCache();
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes('geocoding')) {
      return { ok: true, status: 200, json: async () => ({ results: [{ name: 'Mumbai', country: 'India', latitude: 19.07, longitude: 72.87 }] }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  await withServer({ fetchImpl, env: {} }, async (base) => {
    const res = await post(base, { pm25: 110, location: { city: 'Mumbai' } });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.data.place, 'Mumbai, India');
    assert.equal(data.plan.pm25, 110);
  });
});
