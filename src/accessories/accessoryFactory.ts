/**
 * Maps a discovered DALI device to the right HomeKit accessory. The type→kind
 * decision is a pure function (`accessoryKindForDevice`) so it can be unit-tested
 * without HAP; `createAccessory` instantiates the matching accessory class. New
 * device types are added by extending the enum, the pure mapping, and the switch.
 */
import type { PlatformAccessory } from 'homebridge';

import { DaliDeviceType } from '../dali/commands.js';
import { DaliDevice } from '../gateway/daliDevice.js';
import { LubaPlatform } from '../platform.js';
import { LubaAccessory } from './lubaAccessory.js';
import { LubaLightbulbAccessory } from './lubaLightbulb.js';
import { OnOffBehavior } from './onOffBehavior.js';

export enum AccessoryKind {
  Lightbulb = 'light',
  Switch = 'switch',
}

/** Per-address config override for the auto-detected device type. */
export type TypeOverride = 'auto' | 'light' | 'switch';

/** Pure mapping: DALI device type (+ optional config override) -> accessory kind. */
export function accessoryKindForDevice(
  deviceType: DaliDeviceType,
  override?: TypeOverride,
): AccessoryKind {
  if (override === 'light') {
    return AccessoryKind.Lightbulb;
  }
  if (override === 'switch') {
    return AccessoryKind.Switch;
  }
  switch (deviceType) {
    case DaliDeviceType.Switching:
      return AccessoryKind.Switch;
    default:
      // DT0/DT6/DT8 and anything unrecognised are treated as dimmable lights.
      return AccessoryKind.Lightbulb;
  }
}

export function createAccessory(
  platform: LubaPlatform,
  accessory: PlatformAccessory,
  device: DaliDevice,
  behavior: OnOffBehavior,
  override?: TypeOverride,
): LubaAccessory {
  const kind = accessoryKindForDevice(device.deviceType, override);
  switch (kind) {
    case AccessoryKind.Switch:
      // Extension point: a dedicated LubaSwitchAccessory (HAP Service.Switch, On
      // only) lands here. Until then fall back to a Lightbulb so the device is
      // still controllable.
      platform.log.warn(
        `DALI ${device.address}: switch/relay accessories are not implemented yet; ` +
          'exposing it as a Lightbulb for now.',
      );
      return new LubaLightbulbAccessory(platform, accessory, device, behavior);
    case AccessoryKind.Lightbulb:
    default:
      return new LubaLightbulbAccessory(platform, accessory, device, behavior);
  }
}
