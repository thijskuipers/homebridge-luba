import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CLOSED_POSITION,
  DEFAULT_TRAVEL_TIME_SECONDS,
  OPEN_POSITION,
  quantizePosition,
  resolveDirection,
  resolveWindowCoveringConfig,
} from '../src/accessories/windowCovering.js';

test('quantizePosition snaps to the nearest end stop', () => {
  assert.equal(quantizePosition(0), CLOSED_POSITION);
  assert.equal(quantizePosition(49), CLOSED_POSITION);
  // The midpoint and above open.
  assert.equal(quantizePosition(50), OPEN_POSITION);
  assert.equal(quantizePosition(51), OPEN_POSITION);
  assert.equal(quantizePosition(100), OPEN_POSITION);
});

test('resolveDirection compares current to target', () => {
  assert.equal(resolveDirection(CLOSED_POSITION, OPEN_POSITION), 'opening');
  assert.equal(resolveDirection(OPEN_POSITION, CLOSED_POSITION), 'closing');
  assert.equal(resolveDirection(OPEN_POSITION, OPEN_POSITION), 'stopped');
});

test('resolveWindowCoveringConfig defaults when unset', () => {
  const resolved = resolveWindowCoveringConfig();
  assert.equal(resolved.invert, false);
  assert.equal(resolved.travelTimeSeconds, DEFAULT_TRAVEL_TIME_SECONDS);
});

test('resolveWindowCoveringConfig honours valid values', () => {
  const resolved = resolveWindowCoveringConfig({ invert: true, travelTimeSeconds: 8 });
  assert.equal(resolved.invert, true);
  assert.equal(resolved.travelTimeSeconds, 8);
});

test('resolveWindowCoveringConfig allows 0 (no moving window) but rejects bad input', () => {
  assert.equal(resolveWindowCoveringConfig({ travelTimeSeconds: 0 }).travelTimeSeconds, 0);
  // Negative / non-finite fall back to the default.
  assert.equal(resolveWindowCoveringConfig({ travelTimeSeconds: -5 }).travelTimeSeconds, DEFAULT_TRAVEL_TIME_SECONDS);
  assert.equal(
    resolveWindowCoveringConfig({ travelTimeSeconds: NaN }).travelTimeSeconds,
    DEFAULT_TRAVEL_TIME_SECONDS,
  );
  // An absurdly large value is clamped (not the default).
  assert.equal(resolveWindowCoveringConfig({ travelTimeSeconds: 9999 }).travelTimeSeconds, 600);
});
