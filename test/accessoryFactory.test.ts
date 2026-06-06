import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AccessoryKind, accessoryKindForDevice } from '../src/accessories/accessoryFactory.js';
import { DaliDeviceType } from '../src/dali/commands.js';

test('dimmable and unrecognised device types map to a Lightbulb', () => {
  assert.equal(accessoryKindForDevice(DaliDeviceType.Led), AccessoryKind.Lightbulb);
  assert.equal(accessoryKindForDevice(DaliDeviceType.Fluorescent), AccessoryKind.Lightbulb);
  assert.equal(accessoryKindForDevice(DaliDeviceType.Colour), AccessoryKind.Lightbulb);
  assert.equal(accessoryKindForDevice(DaliDeviceType.Unknown), AccessoryKind.Lightbulb);
});

test('switching gear maps to a Switch', () => {
  assert.equal(accessoryKindForDevice(DaliDeviceType.Switching), AccessoryKind.Switch);
});

test('config override wins over the detected type', () => {
  assert.equal(accessoryKindForDevice(DaliDeviceType.Led, 'switch'), AccessoryKind.Switch);
  assert.equal(accessoryKindForDevice(DaliDeviceType.Switching, 'light'), AccessoryKind.Lightbulb);
});

test('an explicit auto override defers to the detected type', () => {
  assert.equal(accessoryKindForDevice(DaliDeviceType.Switching, 'auto'), AccessoryKind.Switch);
  assert.equal(accessoryKindForDevice(DaliDeviceType.Led, 'auto'), AccessoryKind.Lightbulb);
});
