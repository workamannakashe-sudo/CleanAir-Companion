/** Live air quality via Open-Meteo (free, no API key). All network calls time out and are cached. */
const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const AIR_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const TTL_MS = 10 * 60 * 1000;
const MAX_CACHE = 200;
const TIMEOUT_MS = 6000;

const cache = new Map();

/** Clear the in-memory air quality and geocode cache. */
export function clearCache() {
  cache.clear();
}

function cacheGet(key, now) {
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.value;
  cache.delete(key);
  return null;
}
function cacheSet(key, value, now) {
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
  cache.set(key, { at: now, value });
}

async function getJson(fetchImpl, url) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`Upstream returned ${res.status}`);
  return res.json();
}

/**
 * Geocode a city name to latitude, longitude, and formatted name.
 * @param {string} city - City name or search query
 * @param {typeof fetch} [fetchImpl=fetch] - Fetch implementation
 * @param {number} [now=Date.now()] - Timestamp
 * @returns {Promise<{name: string, lat: number, lon: number}>}
 */
export async function geocode(city, fetchImpl = fetch, now = Date.now()) {
  const key = `geo:${city.toLowerCase()}`;
  const hit = cacheGet(key, now);
  if (hit) return hit;
  const data = await getJson(fetchImpl, `${GEO_URL}?name=${encodeURIComponent(city)}&count=1&language=en&format=json`);
  const r = data?.results?.[0];
  if (!r) throw new Error('Location not found');
  const value = { name: [r.name, r.admin1, r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude };
  cacheSet(key, value, now);
  return value;
}

/**
 * Fetch current PM2.5, PM10, NO2, and hourly PM2.5 forecast from Open-Meteo.
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @param {typeof fetch} [fetchImpl=fetch] - Fetch implementation
 * @param {number} [now=Date.now()] - Timestamp
 * @returns {Promise<{pm25:number, pm10:number|null, no2:number|null, time:string|null, forecast:{hour:number,pm25:number}[]}>}
 */
export async function fetchAir(lat, lon, fetchImpl = fetch, now = Date.now()) {
  const key = `air:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = cacheGet(key, now);
  if (hit) return hit;
  const url = `${AIR_URL}?latitude=${lat}&longitude=${lon}&current=pm2_5,pm10,nitrogen_dioxide&hourly=pm2_5&forecast_days=1&timezone=auto`;
  const data = await getJson(fetchImpl, url);
  const pm25 = data?.current?.pm2_5;
  if (!Number.isFinite(pm25)) throw new Error('No PM2.5 data for this location');
  const times = data?.hourly?.time ?? [];
  const vals = data?.hourly?.pm2_5 ?? [];
  const forecast = times
    .map((t, i) => ({ hour: Number.parseInt(String(t).slice(11, 13), 10), pm25: vals[i] }))
    .filter((p) => Number.isFinite(p.hour) && Number.isFinite(p.pm25));
  const value = {
    pm25,
    pm10: Number.isFinite(data.current.pm10) ? data.current.pm10 : null,
    no2: Number.isFinite(data.current.nitrogen_dioxide) ? data.current.nitrogen_dioxide : null,
    time: data.current.time ?? null,
    forecast,
  };
  cacheSet(key, value, now);
  return value;
}

export const RICH_AIR_VARS = [
  'pm10',
  'pm2_5',
  'carbon_monoxide',
  'nitrogen_dioxide',
  'carbon_dioxide',
  'uv_index',
  'dust',
  'uv_index_clear_sky',
  'ammonia',
];

function toArr(variable) {
  const arr = variable?.valuesArray();
  if (!arr) return [];
  return Array.from(arr, (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null));
}

/**
 * Fetch detailed hourly pollutants, dust, and UV data using the official `openmeteo` SDK.
 * Cached for 10 minutes per rounded coordinate pair.
 */
export async function fetchRichAirQuality(lat, lon, { fetchApi, now = Date.now() } = {}) {
  const key = `richair:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = cacheGet(key, now);
  if (hit) return hit;

  const api = fetchApi || (await import('openmeteo')).fetchWeatherApi;
  const params = { latitude: lat, longitude: lon, hourly: RICH_AIR_VARS };
  const responses = await api(AIR_URL, params);
  const response = responses?.[0];
  if (!response) throw new Error('No Open-Meteo response for this location');

  const latitude = response.latitude();
  const longitude = response.longitude();
  const elevation = response.elevation();
  const utcOffsetSeconds = response.utcOffsetSeconds();
  const hourly = response.hourly();
  if (!hourly) throw new Error('No hourly air quality data available');

  const start = Number(hourly.time());
  const end = Number(hourly.timeEnd());
  const interval = hourly.interval();
  const len = Math.max(0, Math.floor((end - start) / interval));
  const time = Array.from({ length: len }, (_, i) => new Date((start + i * interval + utcOffsetSeconds) * 1000).toISOString());

  const data = {
    location: { latitude, longitude, elevation, utcOffsetSeconds },
    hourly: {
      time,
      pm10: toArr(hourly.variables(0)),
      pm2_5: toArr(hourly.variables(1)),
      carbon_monoxide: toArr(hourly.variables(2)),
      nitrogen_dioxide: toArr(hourly.variables(3)),
      carbon_dioxide: toArr(hourly.variables(4)),
      uv_index: toArr(hourly.variables(5)),
      dust: toArr(hourly.variables(6)),
      uv_index_clear_sky: toArr(hourly.variables(7)),
      ammonia: toArr(hourly.variables(8)),
    },
  };

  // Pick index closest to current time
  let curIdx = 0;
  let bestDiff = Infinity;
  const nowAdjusted = now + utcOffsetSeconds * 1000;
  for (let i = 0; i < time.length; i++) {
    const tMs = (start + i * interval + utcOffsetSeconds) * 1000;
    const diff = Math.abs(tMs - nowAdjusted);
    if (diff < bestDiff) {
      bestDiff = diff;
      curIdx = i;
    }
  }

  data.current = {
    time: time[curIdx] || null,
    pm10: data.hourly.pm10[curIdx] ?? null,
    pm2_5: data.hourly.pm2_5[curIdx] ?? null,
    carbon_monoxide: data.hourly.carbon_monoxide[curIdx] ?? null,
    nitrogen_dioxide: data.hourly.nitrogen_dioxide[curIdx] ?? null,
    carbon_dioxide: data.hourly.carbon_dioxide[curIdx] ?? null,
    uv_index: data.hourly.uv_index[curIdx] ?? null,
    dust: data.hourly.dust[curIdx] ?? null,
    uv_index_clear_sky: data.hourly.uv_index_clear_sky[curIdx] ?? null,
    ammonia: data.hourly.ammonia[curIdx] ?? null,
  };

  cacheSet(key, data, now);
  return data;
}

