import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { clearWeatherCache } from '../src/weather.js';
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

test('GET /api/weather returns weather with geocoding when city is supplied', async () => {
  clearCache();
  clearWeatherCache();
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes('geocoding')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ results: [{ name: 'Pune', country: 'India', latitude: 18.52, longitude: 73.85 }] }),
      };
    }
    if (u.includes('forecast')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          current: {
            temperature_2m: 26.5,
            relative_humidity_2m: 54,
            weather_code: 0,
            wind_speed_10m: 14.2,
            is_day: 1,
          },
        }),
      };
    }
    throw new Error('Unexpected URL: ' + u);
  };

  await withServer({ fetchImpl, env: {} }, async (base) => {
    const res = await fetch(`${base}/api/weather?city=Pune`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.place, 'Pune, India');
    assert.equal(data.weather.temperature, 26.5);
    assert.equal(data.weather.humidity, 54);
    assert.equal(data.weather.windSpeed, 14.2);
    assert.equal(data.weather.condition, 'clear');
    assert.equal(data.weather.stagnation.level, 'low');
  });
});

test('GET /api/weather returns weather directly when lat and lon are supplied', async () => {
  clearWeatherCache();
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes('forecast')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          current: {
            temperature_2m: 15.0,
            relative_humidity_2m: 85,
            weather_code: 45,
            wind_speed_10m: 3.5,
            is_day: 0,
          },
        }),
      };
    }
    throw new Error('Unexpected URL: ' + u);
  };

  await withServer({ fetchImpl, env: {} }, async (base) => {
    const res = await fetch(`${base}/api/weather?lat=28.6&lon=77.2`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.weather.condition, 'fog');
    assert.equal(data.weather.isDay, false);
    assert.equal(data.weather.stagnation.level, 'high');
  });
});

test('POST /api/weather accepts JSON payload', async () => {
  clearCache();
  clearWeatherCache();
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes('forecast')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          current: {
            temperature_2m: 19.0,
            relative_humidity_2m: 60,
            weather_code: 61,
            wind_speed_10m: 11.0,
            is_day: 1,
          },
        }),
      };
    }
    throw new Error('Unexpected URL: ' + u);
  };

  await withServer({ fetchImpl, env: {} }, async (base) => {
    const res = await fetch(`${base}/api/weather`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 19.0, lon: 72.8 }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.weather.condition, 'rain');
  });
});

test('GET /api/weather rejects missing parameters or invalid input', async () => {
  await withServer({ env: {} }, async (base) => {
    const resEmpty = await fetch(`${base}/api/weather`);
    assert.equal(resEmpty.status, 400);

    const resBadLat = await fetch(`${base}/api/weather?lat=999&lon=0`);
    assert.equal(resBadLat.status, 400);

    const resBadMethod = await fetch(`${base}/api/weather`, { method: 'DELETE' });
    assert.equal(resBadMethod.status, 405);
  });
});

test('GET /api/weather handles upstream error gracefully with 502', async () => {
  clearCache();
  clearWeatherCache();
  const fetchImpl = async () => {
    throw new Error('internal upstream timeout');
  };

  await withServer({ fetchImpl, env: {} }, async (base) => {
    const res = await fetch(`${base}/api/weather?lat=18.5&lon=73.8`);
    assert.equal(res.status, 502);
    const text = await res.text();
    assert.doesNotMatch(text, /timeout/);
  });
});

test('GET /api/weather enforces rate limiting', async () => {
  clearWeatherCache();
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ current: { temperature_2m: 20, is_day: 1 } }),
  });

  await withServer({ fetchImpl, env: { RATE_LIMIT: '2' } }, async (base) => {
    const r1 = await fetch(`${base}/api/weather?lat=10&lon=10`);
    assert.equal(r1.status, 200);
    const r2 = await fetch(`${base}/api/weather?lat=10&lon=10`);
    assert.equal(r2.status, 200);
    const r3 = await fetch(`${base}/api/weather?lat=10&lon=10`);
    assert.equal(r3.status, 429);
  });
});
