import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  AccessoryKind,
  accessoryKindForDevice,
  primaryDeviceType,
} from '../src/accessories/accessoryFactory.js';
import { DaliDeviceType } from '../src/dali/commands.js';

test('dimmable and unrecognised device types map to a Lightbulb', () => {
  assert.equal(accessoryKindForDevice([DaliDeviceType.Led]), AccessoryKind.Lightbulb);
  assert.equal(accessoryKindForDevice([DaliDeviceType.Fluorescent]), AccessoryKind.Lightbulb);
  assert.equal(accessoryKindForDevice([DaliDeviceType.Colour]), AccessoryKind.Lightbulb);
  assert.equal(accessoryKindForDevice([DaliDeviceType.Unknown]), AccessoryKind.Lightbulb);
  assert.equal(accessoryKindForDevice([]), AccessoryKind.Lightbulb);
});

test('switching gear maps to a Switch', () => {
  assert.equal(accessoryKindForDevice([DaliDeviceType.Switching]), AccessoryKind.Switch);
});

test('a multi-type device with any dimmable type maps to a Lightbulb', () => {
  assert.equal(accessoryKindForDevice([DaliDeviceType.Led, DaliDeviceType.Colour]), AccessoryKind.Lightbulb);
  // A hybrid that also switches still presents as a light (dimmable wins).
  assert.equal(accessoryKindForDevice([DaliDeviceType.Switching, DaliDeviceType.Led]), AccessoryKind.Lightbulb);
});

test('config override wins over the detected type', () => {
  assert.equal(accessoryKindForDevice([DaliDeviceType.Led], 'switch'), AccessoryKind.Switch);
  assert.equal(accessoryKindForDevice([DaliDeviceType.Switching], 'light'), AccessoryKind.Lightbulb);
});

test('a windowCovering override maps a DT0 Jalousie to a Window Covering', () => {
  // A Jalousie identifies as DT0 (Fluorescent), so the override is the only path.
  assert.equal(
    accessoryKindForDevice([DaliDeviceType.Fluorescent], 'windowCovering'),
    AccessoryKind.WindowCovering,
  );
  // Override wins even over a genuinely dimmable detected type.
  assert.equal(
    accessoryKindForDevice([DaliDeviceType.Led], 'windowCovering'),
    AccessoryKind.WindowCovering,
  );
});

test('an explicit auto override defers to the detected type', () => {
  assert.equal(accessoryKindForDevice([DaliDeviceType.Switching], 'auto'), AccessoryKind.Switch);
  assert.equal(accessoryKindForDevice([DaliDeviceType.Led], 'auto'), AccessoryKind.Lightbulb);
});

test('primaryDeviceType picks a representative type from the set', () => {
  assert.equal(primaryDeviceType([]), DaliDeviceType.Unknown);
  assert.equal(primaryDeviceType([DaliDeviceType.Switching]), DaliDeviceType.Switching);
  assert.equal(primaryDeviceType([DaliDeviceType.Led]), DaliDeviceType.Led);
  // First dimmable type wins over a co-implemented switching type.
  assert.equal(primaryDeviceType([DaliDeviceType.Switching, DaliDeviceType.Colour]), DaliDeviceType.Colour);
});
