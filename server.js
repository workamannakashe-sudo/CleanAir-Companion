import http from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { validatePlanRequest, validateWeatherRequest, validateAskRequest } from './src/validate.js';
import { geocode, fetchAir, fetchRichAirQuality } from './src/airData.js';
import { fetchWeather } from './src/weather.js';
import { buildPlan } from './src/planner.js';
import { narrate, answerQuestion } from './src/llm.js';
import { createRateLimiter } from './src/rateLimit.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 10 * 1024;
const staticCache = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

export const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://server.arcgisonline.com; connect-src 'self' https://geocoding-api.open-meteo.com https://air-quality-api.open-meteo.com https://api.open-meteo.com https://api.bigdatacloud.net https://get.geojs.io https:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=(), payment=(), usb=()',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
};

/**
 * Send an HTTP response with standard security headers.
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {string|Buffer} [body]
 * @param {Record<string, string>} [headers]
 */
function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

/**
 * Send a JSON HTTP response with no-store caching.
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {object} obj
 */
const sendJson = (res, status, obj) =>
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });

/**
 * Read request body with maximum byte cap.
 * @param {import('node:http').IncomingMessage} req
 * @param {number} [max=MAX_BODY]
 * @returns {Promise<string>}
 */
function readBody(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (c) => {
      if (tooLarge) return; // discard the rest; the socket closes after our 413 reply
      size += c.length;
      if (size > max) {
        tooLarge = true;
        chunks.length = 0;
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Serve static files from PUBLIC_DIR with gzip compression, ETag caching, and path validation.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 */
async function serveStatic(req, res) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    return sendJson(res, 400, { error: 'Bad request' });
  }
  if (pathname.includes('\0')) return sendJson(res, 400, { error: 'Bad request' });
  if (pathname === '/') pathname = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 403, { error: 'Forbidden' });
  const type = MIME[path.extname(file)];
  if (!type) return sendJson(res, 404, { error: 'Not found' });

  try {
    let entry = staticCache.get(file);
    if (!entry) {
      const raw = await readFile(file);
      const gz = gzipSync(raw);
      const etag = `"${createHash('md5').update(raw).digest('base64url')}"`;
      entry = { raw, gz, etag };
      staticCache.set(file, entry);
    }

    const ifNoneMatch = req.headers['if-none-match'];
    if (ifNoneMatch && ifNoneMatch === entry.etag) {
      res.writeHead(304, {
        ...SECURITY_HEADERS,
        'ETag': entry.etag,
        'Cache-Control': 'public, max-age=300',
      });
      return res.end();
    }

    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const canGzip = acceptEncoding.includes('gzip') && entry.gz.length < entry.raw.length;

    const headers = {
      'Content-Type': type,
      'Cache-Control': 'public, max-age=300',
      'ETag': entry.etag,
      'Vary': 'Accept-Encoding',
    };

    if (canGzip) {
      headers['Content-Encoding'] = 'gzip';
      return send(res, 200, req.method === 'HEAD' ? undefined : entry.gz, headers);
    }

    return send(res, 200, req.method === 'HEAD' ? undefined : entry.raw, headers);
  } catch {
    return sendJson(res, 404, { error: 'Not found' });
  }
}

/**
 * Create the HTTP request handler with injectable dependencies for testing and serverless deployment.
 * @param {object} [opts]
 * @param {typeof fetch} [opts.fetchImpl=fetch] - Fetch implementation
 * @param {Function} [opts.openmeteoApi] - Optional openmeteo fetchWeatherApi override
 * @param {Record<string, string | undefined>} [opts.env=process.env] - Environment variables
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>}
 */
export function createHandler({ fetchImpl = fetch, openmeteoApi, env = process.env } = {}) {
  const allow = createRateLimiter({ limit: Number(env.RATE_LIMIT) || 30 });

  async function handlePlan(req, res) {
    if (!allow(req.socket.remoteAddress || 'unknown')) return sendJson(res, 429, { error: 'Too many requests. Please wait a minute.' });
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
      return sendJson(res, 415, { error: 'Content-Type must be application/json' });
    }
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (e) {
      if (e.status === 413) res.setHeader('Connection', 'close');
      return sendJson(res, e.status || 400, { error: e.status === 413 ? 'Request too large' : 'Invalid JSON' });
    }
    const v = validatePlanRequest(body);
    if (!v.ok) return sendJson(res, 400, { error: 'Invalid input', details: v.errors });
    const input = v.value;

    let pm25 = input.pm25;
    let forecast = [];
    let source = 'Manual reading provided by you';
    let place = null;
    let observedAt = null;
    let { lat, lon } = input;

    if (pm25 === undefined) {
      try {
        if (lat === undefined) {
          const g = await geocode(input.city, fetchImpl);
          ({ lat, lon } = g);
          place = g.name;
        }
        const air = await fetchAir(lat, lon, fetchImpl);
        pm25 = air.pm25;
        forecast = air.forecast;
        observedAt = air.time;
        source = 'Open-Meteo Air Quality (modelled, not a ground sensor)';
      } catch {
        return sendJson(res, 502, { error: 'Could not fetch live air data. Enter a PM2.5 reading manually to continue.' });
      }
    } else if (input.city !== undefined && lat === undefined) {
      try {
        const g = await geocode(input.city, fetchImpl);
        lat = g.lat;
        lon = g.lon;
        place = g.name;
      } catch {
        // Non-fatal if geocoding fails when manual reading is provided
      }
    }

    let weather = null;
    if (lat !== undefined && lon !== undefined) {
      try {
        weather = await fetchWeather(lat, lon, fetchImpl);
      } catch {
        // Non-fatal if weather fetch fails during plan generation
      }
    }

    const plan = buildPlan({ pm25, standard: input.standard, household: input.household, home: input.home, commute: input.commute, forecast });
    const aiNote = await narrate({
      plan,
      question: input.question,
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.ANTHROPIC_MODEL || 'claude-sonnet-4-6',
      geminiApiKey: env.GEMINI_API_KEY,
      geminiModel: env.GEMINI_MODEL || 'gemini-3.8-flash',
      fetchImpl,
    });
    return sendJson(res, 200, { plan, data: { source, place, observedAt, weather }, aiNote });
  }

  async function handleAsk(req, res) {
    if (!allow(req.socket.remoteAddress || 'unknown')) return sendJson(res, 429, { error: 'Too many requests. Please wait a minute.' });
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
      return sendJson(res, 415, { error: 'Content-Type must be application/json' });
    }
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (e) {
      if (e.status === 413) res.setHeader('Connection', 'close');
      return sendJson(res, e.status || 400, { error: e.status === 413 ? 'Request too large' : 'Invalid JSON' });
    }
    const v = validateAskRequest(body);
    if (!v.ok) return sendJson(res, 400, { error: 'Invalid input', details: v.errors });

    const result = await answerQuestion({
      question: v.value.question,
      context: v.value.context,
      geminiApiKey: env.GEMINI_API_KEY,
      geminiModel: env.GEMINI_MODEL || 'gemini-3.8-flash',
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.ANTHROPIC_MODEL || 'claude-sonnet-4-6',
      fetchImpl,
    });
    return sendJson(res, 200, result);
  }

  async function handleWeather(req, res) {
    if (!allow(req.socket.remoteAddress || 'unknown')) return sendJson(res, 429, { error: 'Too many requests. Please wait a minute.' });
    let inputRaw = {};
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET') {
      const city = url.searchParams.get('city');
      const lat = url.searchParams.get('lat');
      const lon = url.searchParams.get('lon');
      if (city !== null) inputRaw.city = city;
      if (lat !== null) inputRaw.lat = lat;
      if (lon !== null) inputRaw.lon = lon;
    } else if (req.method === 'POST') {
      if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
        return sendJson(res, 415, { error: 'Content-Type must be application/json' });
      }
      try {
        inputRaw = JSON.parse(await readBody(req));
      } catch (e) {
        if (e.status === 413) res.setHeader('Connection', 'close');
        return sendJson(res, e.status || 400, { error: e.status === 413 ? 'Request too large' : 'Invalid JSON' });
      }
    } else {
      return sendJson(res, 405, { error: 'Method not allowed. Use GET or POST' });
    }

    const v = validateWeatherRequest(inputRaw);
    if (!v.ok) return sendJson(res, 400, { error: 'Invalid input', details: v.errors });
    const input = v.value;

    let { lat, lon } = input;
    let place = null;
    try {
      if (lat === undefined || lon === undefined) {
        const g = await geocode(input.city, fetchImpl);
        lat = g.lat;
        lon = g.lon;
        place = g.name;
      }
      const weather = await fetchWeather(lat, lon, fetchImpl);
      return sendJson(res, 200, { place, weather });
    } catch {
      return sendJson(res, 502, { error: 'Could not fetch live weather data.' });
    }
  }

  async function handleAirDetails(req, res) {
    if (!allow(req.socket.remoteAddress || 'unknown')) return sendJson(res, 429, { error: 'Too many requests. Please wait a minute.' });
    const url = new URL(req.url, 'http://localhost');
    const inputRaw = {};
    if (url.searchParams.has('city')) inputRaw.city = url.searchParams.get('city');
    if (url.searchParams.has('lat')) inputRaw.lat = url.searchParams.get('lat');
    if (url.searchParams.has('lon')) inputRaw.lon = url.searchParams.get('lon');

    const v = validateWeatherRequest(inputRaw);
    if (!v.ok) return sendJson(res, 400, { error: 'Invalid input', details: v.errors });
    const input = v.value;

    let { lat, lon } = input;
    let place = null;
    try {
      if (lat === undefined || lon === undefined) {
        const g = await geocode(input.city, fetchImpl);
        lat = g.lat;
        lon = g.lon;
        place = g.name;
      }
      const details = await fetchRichAirQuality(lat, lon, openmeteoApi ? { fetchApi: openmeteoApi } : {});
      return sendJson(res, 200, { place, ...details });
    } catch {
      return sendJson(res, 502, { error: 'Could not fetch detailed air quality data.' });
    }
  }

  return async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (pathname === '/api/health' && req.method === 'GET') return sendJson(res, 200, { status: 'ok' });
      if (pathname === '/api/ai-status' && req.method === 'GET') {
        const provider = env.GEMINI_API_KEY ? 'gemini' : env.ANTHROPIC_API_KEY ? 'anthropic' : 'local';
        return sendJson(res, 200, { configured: provider !== 'local', provider });
      }
      if (pathname === '/api/plan') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST' });
        return await handlePlan(req, res);
      }
      if (pathname === '/api/ask') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST' });
        return await handleAsk(req, res);
      }
      if (pathname === '/api/weather') {
        if (req.method !== 'GET' && req.method !== 'POST') return sendJson(res, 405, { error: 'Use GET or POST' });
        return await handleWeather(req, res);
      }
      if (pathname === '/api/air-details') {
        if (req.method !== 'GET') return sendJson(res, 405, { error: 'Use GET' });
        return await handleAirDetails(req, res);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
      return await serveStatic(req, res);
    } catch {
      return sendJson(res, 500, { error: 'Something went wrong' });
    }
  };
}

/**
 * Create a Node HTTP server wrapping the CleanAir Companion handler.
 * @param {object} [opts] - Options forwarded to createHandler()
 * @returns {import('node:http').Server}
 */
export function createApp(opts = {}) {
  return http.createServer(createHandler(opts));
}

function loadEnvFile(envPath = path.join(__dirname, '.env')) {
  try {
    const raw = readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (key && val && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // .env is optional
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  loadEnvFile();
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  createApp().listen(port, host, () => console.log(`CleanAir Companion running at http://${host}:${port}`));
}

export default createHandler();
