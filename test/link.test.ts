import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isTransientOpenError, openWithRetry } from '../src/luba/link.js';
import { FakeLink } from './fakeLink.js';

const noSleep = async () => {};

test('isTransientOpenError matches lock/busy races but not permission/missing', () => {
  assert.equal(isTransientOpenError('Resource temporarily unavailable Cannot lock port'), true);
  assert.equal(isTransientOpenError('Error EAGAIN'), true);
  assert.equal(isTransientOpenError('Port is busy'), true);
  assert.equal(isTransientOpenError('Permission denied, cannot open /dev/ttyACM0'), false);
  assert.equal(isTransientOpenError('No such file or directory'), false);
});

test('openWithRetry succeeds after transient failures', async () => {
  const link = new FakeLink();
  link.openFailures = 2; // fail twice, then succeed
  const retries: number[] = [];
  await openWithRetry(link, {
    sleep: noSleep,
    onRetry: (_msg, attempt) => retries.push(attempt),
  });
  assert.equal(link.openAttempts, 3);
  assert.deepEqual(retries, [1, 2]);
});

test('openWithRetry throws after exhausting attempts', async () => {
  const link = new FakeLink();
  link.openFailures = 99;
  await assert.rejects(
    () => openWithRetry(link, { attempts: 3, sleep: noSleep }),
    /Cannot lock port/,
  );
  assert.equal(link.openAttempts, 3);
});

test('openWithRetry does not retry non-transient errors', async () => {
  const link = new FakeLink();
  link.openFailures = 1;
  link.openFailMessage = 'Permission denied, cannot open /dev/ttyACM0';
  await assert.rejects(() => openWithRetry(link, { sleep: noSleep }), /Permission denied/);
  assert.equal(link.openAttempts, 1); // failed immediately, no retry
});
