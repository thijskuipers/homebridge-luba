/**
 * Small HAP helpers shared by the device accessories (LubaAccessory) and the
 * group accessory, which doesn't fit the DaliDevice-shaped base. Kept free of any
 * device/group model so both can reuse them.
 */
import type { PlatformAccessory, Service, WithUUID } from 'homebridge';

import { DaliDeviceType } from '../dali/commands.js';
import { DeviceIdentity } from '../gateway/daliDevice.js';
import { LubaPlatform } from '../platform.js';

/** Manufacturer shown when the device's maker can't be determined / overridden. */
const UNKNOWN_MANUFACTURER = 'Unknown';

/** Resolved AccessoryInformation characteristics. */
export interface AccessoryInfo {
  manufacturer: string;
  model: string;
  serialNumber: string;
  firmwareRevision?: string;
  hardwareRevision?: string;
}

/** Optional per-device config overrides for the identity strings. */
export interface IdentityOverride {
  manufacturer?: string;
  model?: string;
}

/** Populate the AccessoryInformation service from resolved {@link AccessoryInfo}. */
export function configureInfo(
  platform: LubaPlatform,
  accessory: PlatformAccessory,
  info: AccessoryInfo,
): void {
  const { Service, Characteristic } = platform;
  const service = accessory
    .getService(Service.AccessoryInformation)!
    .setCharacteristic(Characteristic.Manufacturer, info.manufacturer)
    .setCharacteristic(Characteristic.Model, info.model)
    .setCharacteristic(Characteristic.SerialNumber, info.serialNumber);
  if (info.firmwareRevision !== undefined) {
    service.setCharacteristic(Characteristic.FirmwareRevision, info.firmwareRevision);
  }
  if (info.hardwareRevision !== undefined) {
    service.setCharacteristic(Characteristic.HardwareRevision, info.hardwareRevision);
  }
}

/** Format DALI device types for the Model string, e.g. `DT6` / `DT6, DT8`. */
function formatTypes(deviceTypes: DaliDeviceType[]): string {
  return deviceTypes.map((t) => `DT${t}`).join(', ');
}

/**
 * Resolve the AccessoryInformation fields from a device's discovered identity
 * (memory bank 0), a per-type base model string, and optional config overrides.
 *
 * A GTIN can't be mapped to a manufacturer name offline, so Manufacturer defaults to
 * "Unknown" (overridable); the GTIN identifies the product and is folded into Model
 * along with the discovered device type(s). SerialNumber prefers the device-unique
 * identification number, falling back to a synthetic per-address value.
 */
export function buildAccessoryInfo(
  baseModel: string,
  deviceTypes: DaliDeviceType[],
  serialFallback: string,
  identity?: DeviceIdentity,
  override?: IdentityOverride,
): AccessoryInfo {
  let model = override?.model;
  if (model === undefined) {
    const types = formatTypes(deviceTypes);
    const parts = [types ? `${baseModel} (${types})` : baseModel];
    if (identity?.gtin) {
      parts.push(`GTIN ${identity.gtin}`);
    }
    model = parts.join(' · ');
  }
  return {
    manufacturer: override?.manufacturer ?? UNKNOWN_MANUFACTURER,
    model,
    serialNumber: identity?.serialNumber ?? serialFallback,
    firmwareRevision: identity?.firmwareVersion,
    hardwareRevision: identity?.hardwareVersion,
  };
}

/** Get the accessory's service of the given type, adding it if missing. */
export function acquireService(
  accessory: PlatformAccessory,
  type: WithUUID<typeof Service>,
): Service {
  // addService's constructor overload needs a concrete service type to infer its
  // (optional) constructor args; cast to the instance overload instead.
  // Runtime-safe: HAP coerces a constructor into an instance internally.
  return accessory.getService(type) ?? accessory.addService(type as unknown as Service);
}

/**
 * Get-or-add the accessory's single controllable service, removing any *other*
 * controllable service left over from a previous device-type mapping — e.g. the
 * Lightbulb a device was cached with before its `type` was overridden to a Window
 * Covering. AccessoryInformation is always kept. Without this, changing a type
 * override would leave the accessory exposing both the old and the new HAP
 * service.
 */
export function acquireExclusiveService(
  platform: LubaPlatform,
  accessory: PlatformAccessory,
  type: WithUUID<typeof Service>,
): Service {
  const service = acquireService(accessory, type);
  const keepUuids = new Set([service.UUID, platform.Service.AccessoryInformation.UUID]);
  // Copy first: removeService mutates the live services array.
  for (const existing of [...accessory.services]) {
    if (!keepUuids.has(existing.UUID)) {
      accessory.removeService(existing);
    }
  }
  return service;
}
