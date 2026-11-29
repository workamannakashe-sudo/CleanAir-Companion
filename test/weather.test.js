import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyWeather,
  getConditionLabel,
  computeStagnation,
  getWeatherTip,
  fetchWeather,
  clearWeatherCache,
} from '../src/weather.js';

test('weather classification handles all Puff-supported weather conditions', () => {
  // Clear day and night
  assert.equal(classifyWeather(0, true), 'clear');
  assert.equal(classifyWeather(0, false), 'night');
  assert.equal(classifyWeather(1, true), 'clear');
  assert.equal(classifyWeather(2, false), 'night');
  assert.equal(classifyWeather(3, true), 'clear');

  // Fog
  assert.equal(classifyWeather(45, true), 'fog');
  assert.equal(classifyWeather(48, false), 'fog');

  // Rain
  assert.equal(classifyWeather(51, true), 'rain');
  assert.equal(classifyWeather(61, true), 'rain');
  assert.equal(classifyWeather(65, false), 'rain');
  assert.equal(classifyWeather(80, true), 'rain');

  // Snow and freezing precipitation
  assert.equal(classifyWeather(71, true), 'snow');
  assert.equal(classifyWeather(75, false), 'snow');
  assert.equal(classifyWeather(77, true), 'snow');
  assert.equal(classifyWeather(85, true), 'snow');
  assert.equal(classifyWeather(56, true), 'snow');
  assert.equal(classifyWeather(66, false), 'snow');

  // Storm
  assert.equal(classifyWeather(95, true), 'storm');
  assert.equal(classifyWeather(96, false), 'storm');
  assert.equal(classifyWeather(99, true), 'storm');
});

test('getConditionLabel returns friendly human-readable strings', () => {
  assert.equal(getConditionLabel('clear'), 'Clear & Sunny');
  assert.equal(getConditionLabel('night'), 'Clear Night');
  assert.equal(getConditionLabel('fog'), 'Fog & Smog Mist');
  assert.equal(getConditionLabel('rain'), 'Rain Showers');
  assert.equal(getConditionLabel('snow'), 'Snow Flurries');
  assert.equal(getConditionLabel('storm'), 'Thunderstorm & Gusts');
});

test('computeStagnation correctly identifies high, moderate, and low stagnation risk', () => {
  // High risk: low wind (< 7 km/h) and high humidity (>= 70%)
  const high = computeStagnation({ windSpeedKmH: 4, humidityPct: 82 });
  assert.equal(high.level, 'high');
  assert.equal(high.score, 3);
  assert.equal(high.label, 'High Stagnation Risk');
  assert.match(high.summary, /trapping smoke and fine particles/i);

  // Moderate risk: light air movement or moderate humidity
  const mod1 = computeStagnation({ windSpeedKmH: 10, humidityPct: 55 });
  assert.equal(mod1.level, 'moderate');
  assert.equal(mod1.label, 'Moderate Stagnation Risk');

  const mod2 = computeStagnation({ windSpeedKmH: 15, humidityPct: 68 });
  assert.equal(mod2.level, 'moderate');

  // Low risk / good dispersion: strong wind and lower humidity
  const low = computeStagnation({ windSpeedKmH: 18, humidityPct: 45 });
  assert.equal(low.level, 'low');
  assert.equal(low.score, 1);
  assert.equal(low.label, 'Good Dispersion');
  assert.match(low.summary, /disperse airborne particles/i);
});

test('getWeatherTip produces accurate contextual tips based on weather and AQI severity', () => {
  // Low vs high AQI for clear weather
  const clearGood = getWeatherTip('clear', 1);
  assert.match(clearGood, /Clear skies/i);
  const clearSevere = getWeatherTip('clear', 4);
  assert.match(clearSevere, /wear an N95/i);

  // Fog
  const fogSevere = getWeatherTip('fog', 3);
  assert.match(fogSevere, /Dense mist and cold fog/i);

  // Rain, Snow, Storm
  assert.match(getWeatherTip('rain', 2), /Rain can wash down coarse dust/i);
  assert.match(getWeatherTip('snow', 4), /warm scarf and wear an N95/i);
  assert.match(getWeatherTip('storm', 2), /Sudden wind gusts/i);
  assert.match(getWeatherTip('night', 4), /inversion layers/i);
});

test('fetchWeather parses current weather data and caches results', async () => {
  clearWeatherCache();
  let calls = 0;
  const mockFetch = async () => {
    calls++;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        current: {
          temperature_2m: 23.4,
          relative_humidity_2m: 72,
          weather_code: 45,
          wind_speed_10m: 5.2,
          is_day: 1,
        },
      }),
    };
  };

  const w1 = await fetchWeather(18.52, 73.85, mockFetch, 1000);
  assert.equal(w1.temperature, 23.4);
  assert.equal(w1.humidity, 72);
  assert.equal(w1.windSpeed, 5.2);
  assert.equal(w1.condition, 'fog');
  assert.equal(w1.stagnation.level, 'high');
  assert.equal(calls, 1);

  // Second call within TTL hits cache
  const w2 = await fetchWeather(18.52, 73.85, mockFetch, 2000);
  assert.equal(w2.condition, 'fog');
  assert.equal(calls, 1);
});

test('fetchWeather throws when upstream fails or returns bad data', async () => {
  clearWeatherCache();
  const badFetch = async () => ({ ok: false, status: 500 });
  await assert.rejects(() => fetchWeather(18.52, 73.85, badFetch), /Upstream returned 500/);

  const missingFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ current: {} }),
  });
  await assert.rejects(() => fetchWeather(18.52, 73.85, missingFetch), /No weather data/);
});
