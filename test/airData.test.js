import test from 'node:test';
import assert from 'node:assert/strict';
import { geocode, fetchAir, fetchRichAirQuality, RICH_AIR_VARS, clearCache } from '../src/airData.js';
import { createApp } from '../server.js';

const json = (data, ok = true, status = 200) => ({ ok, status, json: async () => data });

test('geocode parses result and caches it', async () => {
  clearCache();
  let calls = 0;
  const f = async () => { calls++; return json({ results: [{ name: 'Pune', admin1: 'Maharashtra', country: 'India', latitude: 18.5, longitude: 73.8 }] }); };
  const a = await geocode('Pune', f, 0);
  const b = await geocode('pune', f, 1000);
  assert.equal(a.name, 'Pune, Maharashtra, India');
  assert.deepEqual(a, b);
  assert.equal(calls, 1);
});

test('geocode throws on unknown place', async () => {
  clearCache();
  await assert.rejects(geocode('Nowhereville', async () => json({}), 0), /not found/i);
});

test('fetchAir parses current values and hourly forecast', async () => {
  clearCache();
  const f = async () => json({
    current: { pm2_5: 120.5, pm10: 200, nitrogen_dioxide: 30, time: '2026-11-29T10:00' },
    hourly: { time: ['2026-11-29T06:00', '2026-11-29T07:00'], pm2_5: [150, 140] },
  });
  const r = await fetchAir(18.5, 73.8, f, 0);
  assert.equal(r.pm25, 120.5);
  assert.deepEqual(r.forecast, [{ hour: 6, pm25: 150 }, { hour: 7, pm25: 140 }]);
});

test('fetchAir throws on upstream error or missing data', async () => {
  clearCache();
  await assert.rejects(fetchAir(1, 1, async () => json({}, false, 500), 0), /500/);
  clearCache();
  await assert.rejects(fetchAir(2, 2, async () => json({ current: {} }), 0), /No PM2.5/);
});

function mockOpenMeteoApi() {
  return async (_url, params) => {
    assert.deepEqual(params.hourly, RICH_AIR_VARS);
    const vals = [
      new Float32Array([42.5, 44.0]), // pm10
      new Float32Array([21.3, 22.0]), // pm2_5
      new Float32Array([310, 320]),   // carbon_monoxide
      new Float32Array([18.4, 19.0]), // nitrogen_dioxide
      new Float32Array([425, 428]),   // carbon_dioxide
      new Float32Array([2.5, 3.1]),   // uv_index
      new Float32Array([8.2, 9.0]),   // dust
      new Float32Array([3.2, 3.8]),   // uv_index_clear_sky
      new Float32Array([1.4, 1.5]),   // ammonia
    ];
    return [
      {
        latitude: () => params.latitude,
        longitude: () => params.longitude,
        elevation: () => 560,
        utcOffsetSeconds: () => 19800,
        hourly: () => ({
          time: () => BigInt(1000),
          timeEnd: () => BigInt(8200),
          interval: () => 3600,
          variables: (idx) => ({ valuesArray: () => vals[idx] }),
        }),
      },
    ];
  };
}

test('fetchRichAirQuality parses all 9 Open-Meteo SDK variables and caches', async () => {
  clearCache();
  let calls = 0;
  const mockApi = async (url, params) => {
    calls++;
    return mockOpenMeteoApi()(url, params);
  };
  const res1 = await fetchRichAirQuality(52.52, 13.41, { fetchApi: mockApi, now: 1000 * 1000 });
  assert.equal(res1.location.elevation, 560);
  assert.equal(res1.hourly.time.length, 2);
  assert.equal(res1.current.pm10, 42.5);
  assert.equal(res1.current.carbon_dioxide, 425);
  assert.equal(res1.current.ammonia, 1.4);

  const res2 = await fetchRichAirQuality(52.52, 13.41, { fetchApi: mockApi, now: 1005 * 1000 });
  assert.equal(calls, 1);
  assert.deepEqual(res1, res2);
});

test('GET /api/air-details returns rich Open-Meteo SDK data and validates input', async () => {
  clearCache();
  const server = createApp({ openmeteoApi: mockOpenMeteoApi(), env: {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const okRes = await fetch(`${base}/api/air-details?lat=52.52&lon=13.41`);
    assert.equal(okRes.status, 200);
    const data = await okRes.json();
    assert.equal(data.location.elevation, 560);
    assert.equal(data.hourly.dust[0], 8.2);
    assert.equal(data.hourly.uv_index[0], 2.5);
    assert.ok(Number.isFinite(data.current.dust));

    const badRes = await fetch(`${base}/api/air-details`);
    assert.equal(badRes.status, 400);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
