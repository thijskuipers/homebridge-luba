import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  aggregateGroupLevel,
  groupLevelRange,
  populatedGroups,
} from '../src/gateway/daliGroup.js';
import { DaliDeviceType } from '../src/dali/commands.js';
import { DiscoveredDevice } from '../src/gateway/daliDevice.js';

function device(address: number, groups: number, deviceTypes = [DaliDeviceType.Led]): DiscoveredDevice {
  return { address, deviceTypes, levelRange: { min: 1, max: 254 }, groups };
}

test('populatedGroups maps each group to its ascending dimmable members', () => {
  const devices = [
    device(3, (1 << 2) | (1 << 8)), // groups 2 and 8
    device(7, 1 << 2), // group 2
    device(42, 0), // no groups
  ];
  const groups = populatedGroups(devices);
  assert.deepEqual([...groups.entries()].sort(([a], [b]) => a - b), [
    [2, [3, 7]],
    [8, [3]],
  ]);
});

test('populatedGroups ignores purely-switching members', () => {
  const devices = [
    device(1, 1 << 0, [DaliDeviceType.Switching]),
    device(2, 1 << 0, [DaliDeviceType.Led]),
  ];
  assert.deepEqual([...populatedGroups(devices).entries()], [[0, [2]]]);
});

test('groupLevelRange spans the smallest min and largest max', () => {
  assert.deepEqual(
    groupLevelRange([
      { min: 85, max: 200 },
      { min: 50, max: 254 },
      { min: 100, max: 180 },
    ]),
    { min: 50, max: 254 },
  );
});

test('aggregateGroupLevel averages the members that answered', () => {
  assert.equal(aggregateGroupLevel([100, 200]), 150);
  assert.equal(aggregateGroupLevel([100, undefined, 200]), 150); // ignores no-answers
  assert.equal(aggregateGroupLevel([0, 254]), 127); // rounds
  assert.equal(aggregateGroupLevel([]), undefined);
  assert.equal(aggregateGroupLevel([undefined, undefined]), undefined);
});
