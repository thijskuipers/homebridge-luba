import { test } from 'node:test';
import assert from 'node:assert/strict';

import { makeLevelMapper } from '../src/accessories/brightness.js';

test('maps percent onto the device min/max range', () => {
  const m = makeLevelMapper({ min: 85, max: 254 });
  assert.equal(m.percentToLevel(0), 0); // off
  assert.equal(m.percentToLevel(1), 85); // min
  assert.equal(m.percentToLevel(100), 254); // max
  assert.equal(m.levelToPercent(0), 0);
  assert.equal(m.levelToPercent(85), 1);
  assert.equal(m.levelToPercent(254), 100);
});

test('sub-1% turns off; levels at or below min read as 1%', () => {
  const m = makeLevelMapper({ min: 85, max: 254 });
  assert.equal(m.percentToLevel(0.4), 0);
  assert.equal(m.levelToPercent(50), 1); // below the configured min
});

test('round-trips at the extremes', () => {
  const m = makeLevelMapper({ min: 10, max: 200 });
  assert.equal(m.levelToPercent(m.percentToLevel(1)), 1);
  assert.equal(m.levelToPercent(m.percentToLevel(100)), 100);
});

test('handles min === max without dividing by zero', () => {
  const m = makeLevelMapper({ min: 128, max: 128 });
  assert.equal(m.percentToLevel(0), 0);
  assert.equal(m.percentToLevel(50), 128);
  assert.equal(m.levelToPercent(0), 0);
  assert.equal(m.levelToPercent(128), 100);
});

test('clamps out-of-range input', () => {
  const m = makeLevelMapper({ min: 85, max: 254 });
  assert.equal(m.percentToLevel(150), 254);
  assert.equal(m.percentToLevel(-10), 0);
  assert.equal(m.levelToPercent(300), 100);
});

test('defaults (1..254) behave like a near-linear ramp', () => {
  const m = makeLevelMapper({ min: 1, max: 254 });
  assert.equal(m.percentToLevel(0), 0);
  assert.equal(m.percentToLevel(1), 1);
  assert.equal(m.percentToLevel(100), 254);
});
