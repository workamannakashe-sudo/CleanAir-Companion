import test from 'node:test';
import assert from 'node:assert/strict';
import { pm25ToAqi } from '../src/aqi.js';

test('India NAQI category boundaries', () => {
  assert.equal(pm25ToAqi(0).category, 'Good');
  assert.equal(pm25ToAqi(30).aqi, 50);
  assert.equal(pm25ToAqi(45).category, 'Satisfactory');
  assert.equal(pm25ToAqi(75).category, 'Moderate');
  assert.equal(pm25ToAqi(100).category, 'Poor');
  assert.equal(pm25ToAqi(200).category, 'Very Poor');
  assert.equal(pm25ToAqi(400).category, 'Severe');
});

test('AQI is monotonically non-decreasing in PM2.5', () => {
  let prev = -1;
  for (let p = 0; p <= 500; p += 5) {
    const { aqi } = pm25ToAqi(p, 'india');
    assert.ok(aqi >= prev);
    prev = aqi;
  }
});

test('US EPA categories', () => {
  assert.equal(pm25ToAqi(5, 'us').category, 'Good');
  assert.equal(pm25ToAqi(40, 'us').category, 'Unhealthy for Sensitive Groups');
  assert.equal(pm25ToAqi(300, 'us').category, 'Hazardous');
});

test('severity runs from 0 to 5', () => {
  assert.equal(pm25ToAqi(1).severity, 0);
  assert.equal(pm25ToAqi(400).severity, 5);
});

test('extreme values are capped instead of exceeding 500', () => {
  assert.equal(pm25ToAqi(900).aqi, 500);
});

test('rejects invalid input', () => {
  assert.throws(() => pm25ToAqi(-1), RangeError);
  assert.throws(() => pm25ToAqi(NaN), RangeError);
  assert.throws(() => pm25ToAqi('50'), RangeError);
  assert.throws(() => pm25ToAqi(10, 'mars'), RangeError);
});
