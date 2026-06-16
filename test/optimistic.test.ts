import { test } from 'node:test';
import assert from 'node:assert/strict';

import { OptimisticTarget } from '../src/accessories/optimistic.js';

// A zero-length quiet window makes value-matching take effect immediately, so
// the "settled" behaviour can be asserted synchronously.
const settled = () => new OptimisticTarget(10_000, 0);

test('with no pending target, every read is accepted', () => {
  const o = settled();
  assert.equal(o.accept(40), true);
  assert.equal(o.accept(0), true);
});

test('once settled, ignores mid-fade reads until one matches the target', () => {
  const o = settled();
  o.expect(80);
  assert.equal(o.accept(20), false); // start of fade
  assert.equal(o.accept(55), false); // mid fade
  assert.equal(o.accept(80), true); // reached target -> accept and clear
  // target cleared: subsequent reads apply again (e.g. an external change)
  assert.equal(o.accept(30), true);
});

test('ignores a coincidental match while the user is still interacting', () => {
  const o = new OptimisticTarget(10_000, 10_000); // long quiet window
  o.expect(80);
  // The fade momentarily reads the target, but the user is mid-drag — hold.
  assert.equal(o.accept(80), false);
  assert.equal(o.accept(80), false);
});

test('accepts reality once the safety window elapses without convergence', () => {
  const o = new OptimisticTarget(0); // window already elapsed on next read
  o.expect(80);
  assert.equal(o.accept(60), true); // never reached 80, but window is up
  assert.equal(o.accept(55), true); // pending cleared
});

test('clear() drops the pending target so reads are accepted', () => {
  const o = settled();
  o.expect(50);
  assert.equal(o.accept(10), false);
  o.clear();
  assert.equal(o.accept(10), true);
});

test('expect(0) holds "off" through fade-down reads until level 0', () => {
  const o = settled();
  o.expect(0);
  assert.equal(o.accept(40), false); // still fading down
  assert.equal(o.accept(0), true); // reached off
});
