import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, findWindows, isSensitive } from '../src/planner.js';
import { carTripSavings, IMPACT } from '../src/impact.js';

const base = {
  standard: 'india',
  household: { children: 0, seniors: 0, respiratory: false, heart: false, pregnant: false },
  home: { cooking: 'lpg', hasPurifier: false, budget: 'free' },
  commute: { mode: 'transit' },
};
const ids = (list) => list.map((a) => a.id);
const all = (plan) => [...plan.doToday, ...plan.moreIdeas];

test('good air produces no stay-indoors protocol or mask advice', () => {
  const plan = buildPlan({ ...base, pm25: 10 });
  assert.equal(plan.protocol, null);
  assert.ok(!ids(all(plan)).includes('mask'));
});

test('severe air triggers protocol, mask and CO safety at the top', () => {
  const plan = buildPlan({ ...base, pm25: 300 });
  assert.ok(plan.protocol);
  assert.ok(ids(plan.doToday).includes('co_safety'));
  assert.ok(ids(all(plan)).includes('mask'));
});

test('sensitive households get advice one level more cautious', () => {
  const normal = buildPlan({ ...base, pm25: 100 });
  const sens = buildPlan({ ...base, pm25: 100, household: { ...base.household, children: 1 } });
  assert.equal(sens.adviceLevel, normal.adviceLevel + 1);
  assert.ok(isSensitive({ ...base.household, pregnant: true }));
  assert.ok(!isSensitive(base.household));
});

test('budget tiers choose the right filtration action', () => {
  const free = all(buildPlan({ ...base, pm25: 150 }));
  const low = all(buildPlan({ ...base, pm25: 150, home: { ...base.home, budget: 'low' } }));
  const premium = all(buildPlan({ ...base, pm25: 150, home: { ...base.home, budget: 'premium' } }));
  assert.ok(!ids(free).includes('purifier') && !ids(free).includes('diy_filter'));
  assert.ok(ids(low).includes('diy_filter'));
  assert.ok(ids(premium).includes('purifier'));
});

test('biomass cooking triggers a fuel-switch recommendation', () => {
  const plan = buildPlan({ ...base, pm25: 80, home: { ...base.home, cooking: 'biomass' } });
  assert.ok(ids(all(plan)).includes('cooking_fuel'));
});

test('school advice only appears with children at high levels', () => {
  assert.ok(!ids(all(buildPlan({ ...base, pm25: 200 }))).includes('school'));
  assert.ok(ids(all(buildPlan({ ...base, pm25: 200, household: { ...base.household, children: 2 } }))).includes('school'));
});

test('every action carries confidence, personal and collective impact', () => {
  const plan = buildPlan({ ...base, pm25: 200, household: { ...base.household, children: 1 }, commute: { mode: 'car' } });
  for (const a of all(plan)) {
    assert.ok(['High', 'Medium', 'Low'].includes(a.confidence), a.id);
    assert.ok(a.personal && a.collective && a.evidence && a.steps && a.cost, a.id);
  }
  assert.equal(plan.doToday.length, 3);
});

test('impact table has no fake-precision cure claims', () => {
  for (const v of Object.values(IMPACT)) assert.doesNotMatch(JSON.stringify(v), /cure|detox/i);
});

test('findWindows picks the cleanest and dirtiest 2-hour windows', () => {
  const forecast = [6, 7, 8, 9, 10, 11, 12, 13, 14].map((hour, i) => ({ hour, pm25: [200, 190, 150, 120, 60, 50, 70, 100, 140][i] }));
  const { best, worst } = findWindows(forecast);
  assert.equal(best.label, '10:00-12:00');
  assert.equal(worst.label, '06:00-08:00');
});

test('findWindows handles empty and sparse data', () => {
  assert.deepEqual(findWindows([]), { best: null, worst: null });
  assert.deepEqual(findWindows([{ hour: 8, pm25: 50 }, { hour: 12, pm25: 60 }]), { best: null, worst: null });
});

test('missing forecast adds an assumption', () => {
  assert.ok(buildPlan({ ...base, pm25: 100 }).assumptions.some((a) => /forecast/i.test(a)));
});

test('carTripSavings returns ranges and rejects bad input', () => {
  assert.deepEqual(carTripSavings(10, 1, 100), { lowKg: 120, highKg: 200 });
  assert.throws(() => carTripSavings(-1), RangeError);
  assert.throws(() => carTripSavings(5, NaN), RangeError);
});

test('planner adapts commute advice across different travel modes', () => {
  for (const mode of ['two_wheeler', 'walk', 'bike', 'transit', 'wfh']) {
    const plan = buildPlan({ ...base, pm25: 120, commute: { mode } });
    const commuteAction = [...plan.doToday, ...plan.moreIdeas].find((a) => a.id === 'commute_shift');
    assert.ok(commuteAction, `Commute action must be present for mode: ${mode}`);
  }
});
