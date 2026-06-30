import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CLOSED_POSITION,
  coverEndForLevel,
  DEFAULT_TRAVEL_TIME_SECONDS,
  directionForTarget,
  OPEN_POSITION,
  quantizePosition,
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

test('directionForTarget derives the drive direction from the target alone', () => {
  assert.equal(directionForTarget(OPEN_POSITION), 'opening');
  assert.equal(directionForTarget(CLOSED_POSITION), 'closing');
});

test('coverEndForLevel decodes a Jalousie drive direction from its reported level', () => {
  // Hardware-verified range for a Lunatone Jalousie: max ⇒ drove up, min ⇒ down.
  const range = { min: 253, max: 254 };
  assert.equal(coverEndForLevel(254, range, false), 'open');
  assert.equal(coverEndForLevel(253, range, false), 'closed');
  assert.equal(coverEndForLevel(0, range, false), 'idle');
  // `invert` swaps which physical direction is HomeKit-open.
  assert.equal(coverEndForLevel(254, range, true), 'closed');
  assert.equal(coverEndForLevel(253, range, true), 'open');
  assert.equal(coverEndForLevel(0, range, true), 'idle');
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
