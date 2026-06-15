/**
 * Small HAP helpers shared by the device accessories (LubaAccessory) and the
 * group accessory, which doesn't fit the DaliDevice-shaped base. Kept free of any
 * device/group model so both can reuse them.
 */
import type { PlatformAccessory, Service, WithUUID } from 'homebridge';

import { LubaPlatform } from '../platform.js';

/** Populate the AccessoryInformation service (Manufacturer is always Lunatone). */
export function configureInfo(
  platform: LubaPlatform,
  accessory: PlatformAccessory,
  model: string,
  serialNumber: string,
): void {
  const { Service, Characteristic } = platform;
  accessory
    .getService(Service.AccessoryInformation)!
    .setCharacteristic(Characteristic.Manufacturer, 'Lunatone')
    .setCharacteristic(Characteristic.Model, model)
    .setCharacteristic(Characteristic.SerialNumber, serialNumber);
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
