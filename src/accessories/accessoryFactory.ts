/**
 * Maps a discovered DALI device to the right HomeKit accessory. The type→kind
 * decision is a pure function (`accessoryKindForDevice`) so it can be unit-tested
 * without HAP; `createAccessory` instantiates the matching accessory class. New
 * device types are added by extending the enum, the pure mapping, and the switch.
 */
import type { PlatformAccessory } from 'homebridge';

import { DaliDeviceType } from '../dali/commands.js';
import { DaliDevice } from '../gateway/daliDevice.js';
import { DaliGroup } from '../gateway/daliGroup.js';
import { LubaPlatform } from '../platform.js';
import { IdentityOverride } from './accessoryServices.js';
import { LubaAccessory } from './lubaAccessory.js';
import { LubaGroupLightbulb } from './lubaGroupLightbulb.js';
import { LubaLightbulbAccessory } from './lubaLightbulb.js';
import { LubaWindowCoveringAccessory } from './lubaWindowCovering.js';
import { OnOffBehavior } from './onOffBehavior.js';
import { ResolvedWindowCoveringConfig, resolveWindowCoveringConfig } from './windowCovering.js';

export enum AccessoryKind {
  Lightbulb = 'light',
  Switch = 'switch',
  WindowCovering = 'windowCovering',
}

/** Per-address config override for the auto-detected device type. */
export type TypeOverride = 'auto' | 'light' | 'switch' | 'windowCovering';

/**
 * Pick the device type a multi-type gear is presented as in HomeKit. Purely
 * switching gear (DT7 only) stays a switch; otherwise the first dimmable type
 * wins (DT0/DT6/DT8). Empty / unknown -> {@link DaliDeviceType.Unknown}.
 */
export function primaryDeviceType(deviceTypes: DaliDeviceType[]): DaliDeviceType {
  if (deviceTypes.length === 0) {
    return DaliDeviceType.Unknown;
  }
  if (deviceTypes.every((t) => t === DaliDeviceType.Switching)) {
    return DaliDeviceType.Switching;
  }
  return deviceTypes.find((t) => t !== DaliDeviceType.Switching) ?? DaliDeviceType.Unknown;
}

/** Pure mapping: DALI device types (+ optional config override) -> accessory kind. */
export function accessoryKindForDevice(
  deviceTypes: DaliDeviceType[],
  override?: TypeOverride,
): AccessoryKind {
  if (override === 'light') {
    return AccessoryKind.Lightbulb;
  }
  if (override === 'switch') {
    return AccessoryKind.Switch;
  }
  if (override === 'windowCovering') {
    // A DALI Jalousie identifies as DT0, indistinguishable from a dimmable light,
    // so it's only ever reached through this explicit override — never detected.
    return AccessoryKind.WindowCovering;
  }
  switch (primaryDeviceType(deviceTypes)) {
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
  identityOverride?: IdentityOverride,
  coverConfig?: ResolvedWindowCoveringConfig,
): LubaAccessory {
  const kind = accessoryKindForDevice(device.deviceTypes, override);
  switch (kind) {
    case AccessoryKind.WindowCovering:
      return new LubaWindowCoveringAccessory(
        platform,
        accessory,
        device,
        coverConfig ?? resolveWindowCoveringConfig(),
        identityOverride,
      );
    case AccessoryKind.Switch:
      // Extension point: a dedicated LubaSwitchAccessory (HAP Service.Switch, On
      // only) lands here. Until then fall back to a Lightbulb so the device is
      // still controllable.
      platform.log.warn(
        `DALI ${device.address}: switch/relay accessories are not implemented yet; ` +
          'exposing it as a Lightbulb for now.',
      );
      return new LubaLightbulbAccessory(platform, accessory, device, behavior, identityOverride);
    case AccessoryKind.Lightbulb:
    default:
      return new LubaLightbulbAccessory(platform, accessory, device, behavior, identityOverride);
  }
}

/** Build the group accessory for a populated DALI group (currently always a Lightbulb). */
export function createGroupAccessory(
  platform: LubaPlatform,
  accessory: PlatformAccessory,
  group: DaliGroup,
  behavior: OnOffBehavior,
  identityOverride?: IdentityOverride,
): LubaGroupLightbulb {
  return new LubaGroupLightbulb(platform, accessory, group, behavior, identityOverride);
}
