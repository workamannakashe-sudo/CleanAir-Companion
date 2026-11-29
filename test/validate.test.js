import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePlanRequest } from '../src/validate.js';

test('accepts a minimal manual reading and applies defaults', () => {
  const r = validatePlanRequest({ pm25: 150 });
  assert.ok(r.ok);
  assert.equal(r.value.standard, 'india');
  assert.equal(r.value.household.children, 0);
  assert.equal(r.value.home.cooking, 'lpg');
});

test('requires a location or a reading', () => {
  assert.equal(validatePlanRequest({}).ok, false);
});

test('rejects non-objects', () => {
  for (const bad of [null, [], 'x', 5]) assert.equal(validatePlanRequest(bad).ok, false);
});

test('rejects injection-like city names', () => {
  for (const city of ['<script>alert(1)</script>', 'Pune; DROP TABLE', 'a'.repeat(81), 'x']) {
    assert.equal(validatePlanRequest({ location: { city } }).ok, false, city);
  }
});

test('accepts unicode city names', () => {
  assert.ok(validatePlanRequest({ location: { city: 'पुणे' } }).ok);
  assert.ok(validatePlanRequest({ location: { city: "Navi Mumbai, Maharashtra" } }).ok);
});

test('validates coordinates and pm25 ranges', () => {
  assert.equal(validatePlanRequest({ location: { lat: 91, lon: 0 } }).ok, false);
  assert.equal(validatePlanRequest({ location: { lat: 18.5, lon: 73.8 } }).ok, true);
  assert.equal(validatePlanRequest({ pm25: -1 }).ok, false);
  assert.equal(validatePlanRequest({ pm25: 1001 }).ok, false);
});

test('rejects unknown enum values and bad counts', () => {
  assert.equal(validatePlanRequest({ pm25: 50, home: { cooking: 'coal' } }).ok, false);
  assert.equal(validatePlanRequest({ pm25: 50, commute: { mode: 'teleport' } }).ok, false);
  assert.equal(validatePlanRequest({ pm25: 50, household: { children: -1 } }).ok, false);
  assert.equal(validatePlanRequest({ pm25: 50, household: { children: 1.5 } }).ok, false);
  assert.equal(validatePlanRequest({ pm25: 50, household: { pregnant: 'yes' } }).ok, false);
});

test('limits question length', () => {
  assert.equal(validatePlanRequest({ pm25: 50, question: 'q'.repeat(501) }).ok, false);
});
