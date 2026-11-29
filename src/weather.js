/**
 * Weather classification, stagnation analysis, and Open-Meteo Weather API integration.
 */
const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
const TTL_MS = 10 * 60 * 1000;
const MAX_CACHE = 200;
const TIMEOUT_MS = 6000;

const weatherCache = new Map();

export function clearWeatherCache() {
  weatherCache.clear();
}

function cacheGet(key, now) {
  const hit = weatherCache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.value;
  weatherCache.delete(key);
  return null;
}

function cacheSet(key, value, now) {
  if (weatherCache.size >= MAX_CACHE) weatherCache.delete(weatherCache.keys().next().value);
  weatherCache.set(key, { at: now, value });
}

async function getJson(fetchImpl, url) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`Upstream returned ${res.status}`);
  return res.json();
}

/**
 * Classify WMO weather code and day/night state into Puff-supported weather condition.
 * Conditions: 'clear' | 'night' | 'fog' | 'rain' | 'snow' | 'storm'
 *
 * @param {number} code WMO weather code (0-99)
 * @param {boolean|number} isDay 1/true for day, 0/false for night
 * @returns {'clear'|'night'|'fog'|'rain'|'snow'|'storm'}
 */
export function classifyWeather(code, isDay = true) {
  const c = Number(code);
  const day = Boolean(isDay);

  // Storm codes
  if ([95, 96, 99].includes(c)) return 'storm';

  // Snow and freezing precipitation codes
  if ([56, 57, 66, 67, 71, 73, 75, 77, 85, 86].includes(c)) return 'snow';

  // Rain and drizzle codes
  if ([51, 53, 55, 61, 63, 65, 80, 81, 82].includes(c)) return 'rain';

  // Fog codes
  if ([45, 48].includes(c)) return 'fog';

  // Clear or generic cloudy codes (0: clear, 1,2,3: mainly clear / partly cloudy / overcast)
  if (!day) return 'night';
  return 'clear';
}

/**
 * Human-friendly display label for weather condition.
 * @param {'clear'|'night'|'fog'|'rain'|'snow'|'storm'|string} condition
 * @returns {string} Human-readable label
 */
export function getConditionLabel(condition) {
  switch (condition) {
    case 'clear':
      return 'Clear & Sunny';
    case 'night':
      return 'Clear Night';
    case 'fog':
      return 'Fog & Smog Mist';
    case 'rain':
      return 'Rain Showers';
    case 'snow':
      return 'Snow Flurries';
    case 'storm':
      return 'Thunderstorm & Gusts';
    default:
      return 'Fair Weather';
  }
}

/**
 * Assess air stagnation risk based on surface wind speed and relative humidity.
 * Low wind speeds (< 7 km/h / ~2 m/s) and high humidity (> 70%) inhibit dispersion
 * and promote hygroscopic particulate growth and smog trapping.
 *
 * @param {{windSpeedKmH: number, humidityPct: number}} params
 * @returns {{level: 'high'|'moderate'|'low', score: number, label: string, summary: string, windSpeedKmH: number, humidityPct: number}}
 */
export function computeStagnation({ windSpeedKmH = 0, humidityPct = 50 } = {}) {
  const wind = Math.max(0, Number(windSpeedKmH) || 0);
  const hum = Math.max(0, Math.min(100, Number(humidityPct) || 0));

  if (wind < 7 && hum >= 70) {
    return {
      level: 'high',
      score: 3,
      label: 'High Stagnation Risk',
      summary: `Calm winds (${Math.round(wind)} km/h) and heavy humidity (${Math.round(hum)}%) are trapping smoke and fine particles near the ground.`,
      windSpeedKmH: wind,
      humidityPct: hum,
    };
  }

  if (wind < 12 || hum >= 65) {
    return {
      level: 'moderate',
      score: 2,
      label: 'Moderate Stagnation Risk',
      summary: `Gentle air movement (${Math.round(wind)} km/h) with elevated moisture allows airborne particles to linger in local pockets.`,
      windSpeedKmH: wind,
      humidityPct: hum,
    };
  }

  return {
    level: 'low',
    score: 1,
    label: 'Good Dispersion',
    summary: `Active breezes (${Math.round(wind)} km/h) and moderate moisture are helping disperse airborne particles.`,
    windSpeedKmH: wind,
    humidityPct: hum,
  };
}

/**
 * Provide a calm, actionable tip for Puff's speech bubble tailored to weather and AQI severity.
 *
 * @param {'clear'|'night'|'fog'|'rain'|'snow'|'storm'} condition
 * @param {number} aqiSeverity 0 (good) to 5 (severe)
 * @returns {string}
 */
export function getWeatherTip(condition, aqiSeverity = 0) {
  const isHighAqi = aqiSeverity >= 3;

  switch (condition) {
    case 'fog':
      return isHighAqi
        ? 'Dense mist and cold fog trap PM2.5 near the ground. Seal drafty doors and run your purifier.'
        : 'Chilly morning mist. Dress warmly and watch for rising humidity levels.';
    case 'rain':
      return 'Rain can wash down coarse dust, but fine PM2.5 often lingers. Check indoor air before opening windows.';
    case 'snow':
      return isHighAqi
        ? 'Freezing air traps winter smoke low. Bundle up with a warm scarf and wear an N95 outside.'
        : 'Snowy chill in the air! Keep warm and maintain moderate indoor ventilation.';
    case 'storm':
      return 'Sudden wind gusts can whip up street dust. Keep windows sealed until the storm settles.';
    case 'night':
      return isHighAqi
        ? 'Nighttime cooling traps emissions under inversion layers. Keep bedroom purifiers running overnight.'
        : 'Quiet evening air. Keep bedroom air clean and rest well.';
    case 'clear':
    default:
      return isHighAqi
        ? "Bright sunshine can disguise heavy PM2.5 levels. Don't let clear skies fool you—wear an N95 outdoors."
        : 'Clear skies and fresh air! A great window to ventilate your home and spend time outside.';
  }
}

/**
 * Fetch live weather condition, temperature, humidity, wind, and classification from Open-Meteo.
 * Cached for 10 minutes per coordinate pair.
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @param {typeof fetch} [fetchImpl=fetch] - Fetch implementation
 * @param {number} [now=Date.now()] - Timestamp
 * @returns {Promise<{condition: string, label: string, temperatureC: number, humidityPct: number, windSpeedKmH: number, isDay: boolean, tip: string, stagnation: object}>}
 */
export async function fetchWeather(lat, lon, fetchImpl = fetch, now = Date.now()) {
  const key = `weather:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = cacheGet(key, now);
  if (hit) return hit;

  const url = `${WEATHER_URL}?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,is_day&timezone=auto`;
  const data = await getJson(fetchImpl, url);

  const cur = data?.current;
  if (!cur || !Number.isFinite(cur.temperature_2m)) {
    throw new Error('No weather data for this location');
  }

  const temperature = Math.round(cur.temperature_2m * 10) / 10;
  const humidity = Math.round(cur.relative_humidity_2m ?? 50);
  const windSpeed = Math.round((cur.wind_speed_10m ?? 0) * 10) / 10;
  const weatherCode = Number.isFinite(cur.weather_code) ? cur.weather_code : 0;
  const isDay = Boolean(cur.is_day);

  const condition = classifyWeather(weatherCode, isDay);
  const conditionLabel = getConditionLabel(condition);
  const stagnation = computeStagnation({ windSpeedKmH: windSpeed, humidityPct: humidity });
  const tip = getWeatherTip(condition, 0);

  const value = {
    temperature,
    humidity,
    windSpeed,
    weatherCode,
    isDay,
    condition,
    conditionLabel,
    stagnation,
    tip,
  };

  cacheSet(key, value, now);
  return value;
}
