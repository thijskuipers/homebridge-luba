import { test } from 'node:test';
import assert from 'node:assert/strict';

import { classifyMissing } from '../src/accessories/missingReconcile.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_MS = 7 * DAY_MS;
const NOW = Date.parse('2026-06-17T12:00:00.000Z');

test('first missing pass stamps missingSince at now', () => {
  const decision = classifyMissing(undefined, NOW, GRACE_MS);
  assert.deepEqual(decision, { action: 'mark', missingSince: new Date(NOW).toISOString() });
});

test('within the grace window keeps the original stamp', () => {
  const missingSince = new Date(NOW - 3 * DAY_MS).toISOString();
  assert.deepEqual(classifyMissing(missingSince, NOW, GRACE_MS), { action: 'mark', missingSince });
});

test('past the grace window removes the device', () => {
  const missingSince = new Date(NOW - 8 * DAY_MS).toISOString();
  assert.deepEqual(classifyMissing(missingSince, NOW, GRACE_MS), { action: 'remove' });
});

test('exactly at the grace window removes the device', () => {
  const missingSince = new Date(NOW - GRACE_MS).toISOString();
  assert.deepEqual(classifyMissing(missingSince, NOW, GRACE_MS), { action: 'remove' });
});

test('graceMs of 0 removes immediately (legacy / opt-out)', () => {
  assert.deepEqual(classifyMissing(undefined, NOW, 0), { action: 'remove' });
  const missingSince = new Date(NOW).toISOString();
  assert.deepEqual(classifyMissing(missingSince, NOW, 0), { action: 'remove' });
});

test('a malformed stamp is treated as a fresh miss', () => {
  assert.deepEqual(classifyMissing('not-a-date', NOW, GRACE_MS), {
    action: 'mark',
    missingSince: new Date(NOW).toISOString(),
  });
});
