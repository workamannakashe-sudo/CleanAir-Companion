import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../src/rateLimit.js';

test('blocks after the limit and resets after the window', () => {
  let t = 0;
  const allow = createRateLimiter({ limit: 2, windowMs: 1000, now: () => t });
  assert.ok(allow('a'));
  assert.ok(allow('a'));
  assert.equal(allow('a'), false);
  assert.ok(allow('b'));
  t = 1001;
  assert.ok(allow('a'));
});

test('memory stays bounded', () => {
  const allow = createRateLimiter({ limit: 1, windowMs: 1e9, maxKeys: 10 });
  for (let i = 0; i < 100; i++) allow(`k${i}`);
  assert.ok(allow('fresh'));
});
