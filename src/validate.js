/** Strict allow-list input validation. Never trust client input. */
const MODES = ['walk', 'bike', 'transit', 'car', 'two_wheeler', 'wfh'];
const FUELS = ['lpg', 'png', 'electric', 'biomass', 'kerosene'];
const BUDGETS = ['free', 'low', 'premium'];
const STDS = ['india', 'us'];
const CITY_RE = /^[\p{L}\p{M}\s,.'-]+$/u;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function intIn(v, min, max, def, name, errors) {
  if (v === undefined || v === null || v === '') return def;
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) {
    errors.push(`${name} must be a whole number between ${min} and ${max}`);
    return def;
  }
  return n;
}
function bool(v, name, errors) {
  if (v === undefined || v === null) return false;
  if (typeof v !== 'boolean') {
    errors.push(`${name} must be true or false`);
    return false;
  }
  return v;
}
function oneOf(v, list, def, name, errors) {
  if (v === undefined || v === null || v === '') return def;
  if (!list.includes(v)) {
    errors.push(`${name} must be one of: ${list.join(', ')}`);
    return def;
  }
  return v;
}

/**
 * Validate and normalise a POST /api/plan request payload.
 * @param {unknown} body - Parsed JSON request body
 * @returns {{ ok: true, value: object } | { ok: false, errors: string[] }}
 */
export function validatePlanRequest(body) {
  const errors = [];
  if (!isObj(body)) return { ok: false, errors: ['Request body must be a JSON object'] };

  const out = {};
  const loc = isObj(body.location) ? body.location : {};
  const hh = isObj(body.household) ? body.household : {};
  const home = isObj(body.home) ? body.home : {};
  const commute = isObj(body.commute) ? body.commute : {};

  if (loc.city !== undefined && loc.city !== '') {
    if (typeof loc.city !== 'string' || loc.city.trim().length < 2 || loc.city.length > 80 || !CITY_RE.test(loc.city)) {
      errors.push('city must be 2-80 letters (spaces, commas, hyphens and apostrophes allowed)');
    } else out.city = loc.city.trim();
  }
  if (loc.lat !== undefined || loc.lon !== undefined) {
    const lat = Number(loc.lat);
    const lon = Number(loc.lon);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      errors.push('lat must be between -90 and 90 and lon between -180 and 180');
    } else {
      out.lat = lat;
      out.lon = lon;
    }
  }
  if (body.pm25 !== undefined && body.pm25 !== null && body.pm25 !== '') {
    const p = Number(body.pm25);
    if (!Number.isFinite(p) || p < 0 || p > 1000) errors.push('pm25 must be between 0 and 1000');
    else out.pm25 = p;
  }
  if (out.pm25 === undefined && out.city === undefined && out.lat === undefined && errors.length === 0) {
    errors.push('Provide a city, coordinates, or a manual pm25 reading');
  }

  out.standard = oneOf(body.standard, STDS, 'india', 'standard', errors);
  out.household = {
    children: intIn(hh.children, 0, 20, 0, 'children', errors),
    seniors: intIn(hh.seniors, 0, 20, 0, 'seniors', errors),
    respiratory: bool(hh.respiratory, 'respiratory', errors),
    heart: bool(hh.heart, 'heart', errors),
    pregnant: bool(hh.pregnant, 'pregnant', errors),
  };
  out.home = {
    cooking: oneOf(home.cooking, FUELS, 'lpg', 'cooking', errors),
    hasPurifier: bool(home.hasPurifier, 'hasPurifier', errors),
    budget: oneOf(home.budget, BUDGETS, 'free', 'budget', errors),
  };
  out.commute = { mode: oneOf(commute.mode, MODES, 'transit', 'commute mode', errors) };

  if (body.question !== undefined && body.question !== null && body.question !== '') {
    if (typeof body.question !== 'string' || body.question.length > 500) errors.push('question must be text of at most 500 characters');
    else out.question = body.question.trim();
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: out };
}

/**
 * Validate and normalise a GET/POST /api/weather request payload or query parameters.
 * @param {unknown} input - Input object with city or coordinates
 * @returns {{ ok: true, value: object } | { ok: false, errors: string[] }}
 */
export function validateWeatherRequest(input) {
  const errors = [];
  if (!isObj(input)) return { ok: false, errors: ['Input must be an object'] };

  const out = {};
  const city = input.city || input.location?.city;
  const lat = input.lat !== undefined ? input.lat : input.location?.lat;
  const lon = input.lon !== undefined ? input.lon : input.location?.lon;

  if (city !== undefined && city !== '') {
    if (typeof city !== 'string' || city.trim().length < 2 || city.length > 80 || !CITY_RE.test(city)) {
      errors.push('city must be 2-80 letters (spaces, commas, hyphens and apostrophes allowed)');
    } else {
      out.city = city.trim();
    }
  }

  if (lat !== undefined || lon !== undefined) {
    const numLat = Number(lat);
    const numLon = Number(lon);
    if (!Number.isFinite(numLat) || numLat < -90 || numLat > 90 || !Number.isFinite(numLon) || numLon < -180 || numLon > 180) {
      errors.push('lat must be between -90 and 90 and lon between -180 and 180');
    } else {
      out.lat = numLat;
      out.lon = numLon;
    }
  }

  if (out.city === undefined && (out.lat === undefined || out.lon === undefined) && errors.length === 0) {
    errors.push('Provide a city or valid coordinates (lat and lon)');
  }

  return errors.length ? { ok: false, errors } : { ok: true, value: out };
}

/**
 * Validate and normalise a POST /api/ask user question and context payload.
 * @param {unknown} body - Parsed JSON request body
 * @returns {{ ok: true, value: { question: string, context: object } } | { ok: false, errors: string[] }}
 */
export function validateAskRequest(body) {
  const errors = [];
  if (!isObj(body)) return { ok: false, errors: ['Request body must be a JSON object'] };

  if (typeof body.question !== 'string' || body.question.trim().length === 0 || body.question.length > 500) {
    errors.push('question must be non-empty text of at most 500 characters');
  }

  const ctx = isObj(body.context) ? body.context : {};
  const safeStr = (v, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
  const safeNum = (v, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
  };

  const context = {
    place: safeStr(ctx.place, 100),
    category: safeStr(ctx.category, 60),
    weather: safeStr(ctx.weather, 60),
    bestWindow: safeStr(ctx.bestWindow, 60),
    worstWindow: safeStr(ctx.worstWindow, 60),
    aqi: safeNum(ctx.aqi, 0, 500),
    pm25: safeNum(ctx.pm25, 0, 1000),
    wind: safeNum(ctx.wind, 0, 300),
    humidity: safeNum(ctx.humidity, 0, 100),
  };

  if (isObj(ctx.profile)) {
    context.profile = {
      children: intIn(ctx.profile.children, 0, 20, 0, 'children', []),
      seniors: intIn(ctx.profile.seniors, 0, 20, 0, 'seniors', []),
      respiratory: Boolean(ctx.profile.respiratory),
      heart: Boolean(ctx.profile.heart),
      pregnant: Boolean(ctx.profile.pregnant),
      cooking: oneOf(ctx.profile.cooking, FUELS, 'lpg', 'cooking', []),
      commute: oneOf(ctx.profile.commute, MODES, 'transit', 'commute mode', []),
      budget: oneOf(ctx.profile.budget, BUDGETS, 'free', 'budget', []),
      hasPurifier: Boolean(ctx.profile.hasPurifier),
    };
  }

  return errors.length
    ? { ok: false, errors }
    : { ok: true, value: { question: body.question.trim(), context } };
}


