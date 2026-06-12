import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveOnOffBehavior } from '../src/accessories/onOffBehavior.js';

test('no config resolves to the built-in defaults (current behavior)', () => {
  assert.deepEqual(resolveOnOffBehavior(), {
    offMode: 'off',
    onMode: 'lastActiveLevel',
    onLevelPercent: 100,
  });
  assert.deepEqual(resolveOnOffBehavior({}, {}), {
    offMode: 'off',
    onMode: 'lastActiveLevel',
    onLevelPercent: 100,
  });
});

test('platform defaults apply when the device has no override', () => {
  const behavior = resolveOnOffBehavior(
    { offMode: 'level0', onMode: 'level', onLevel: 60 },
    {},
  );
  assert.deepEqual(behavior, { offMode: 'level0', onMode: 'level', onLevelPercent: 60 });
});

test('device override wins over platform defaults', () => {
  const behavior = resolveOnOffBehavior(
    { offMode: 'level0', onMode: 'recallMax', onLevel: 60 },
    { offMode: 'off', onMode: 'level', onLevel: 25 },
  );
  assert.deepEqual(behavior, { offMode: 'off', onMode: 'level', onLevelPercent: 25 });
});

test('each setting falls through independently', () => {
  const behavior = resolveOnOffBehavior(
    { offMode: 'level0', onLevel: 40 },
    { onMode: 'onAndStepUp' },
  );
  assert.deepEqual(behavior, { offMode: 'level0', onMode: 'onAndStepUp', onLevelPercent: 40 });
});

test('unknown mode strings (incl. the schema "default" choice) are treated as unset', () => {
  const behavior = resolveOnOffBehavior(
    { offMode: 'level0', onMode: 'recallMin' },
    { offMode: 'default', onMode: 'bogus' },
  );
  assert.deepEqual(behavior, { offMode: 'level0', onMode: 'recallMin', onLevelPercent: 100 });
});

test('onLevel is clamped to 1-100 and rounded', () => {
  assert.equal(resolveOnOffBehavior({}, { onLevel: 0 }).onLevelPercent, 1);
  assert.equal(resolveOnOffBehavior({}, { onLevel: -5 }).onLevelPercent, 1);
  assert.equal(resolveOnOffBehavior({}, { onLevel: 250 }).onLevelPercent, 100);
  assert.equal(resolveOnOffBehavior({}, { onLevel: 49.6 }).onLevelPercent, 50);
  assert.equal(resolveOnOffBehavior({}, { onLevel: NaN }).onLevelPercent, 100);
});
