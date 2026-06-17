/**
 * Marks a cached accessory as HomeKit "No Response" without unregistering it, so a
 * temporarily-missing DALI device keeps its room/name/automations while clearly
 * signalling it is unavailable. The platform calls this for accessories that were
 * not seen in startup discovery but are still within their grace window.
 *
 * Homebridge restores the accessory's services from disk before discovery runs, so
 * we reuse those services and simply attach handlers that fail every read/write
 * with SERVICE_COMMUNICATION_FAILURE — the HAP status HomeKit renders as the greyed
 * "No Response" tile. Device-type agnostic: works for Lightbulb today and any future
 * Switch/colour services too.
 */
import type { PlatformAccessory } from 'homebridge';

import { LubaPlatform } from '../platform.js';

/** Attach "No Response" handlers to every controllable characteristic of `accessory`. */
export function markUnavailable(platform: LubaPlatform, accessory: PlatformAccessory): void {
  const { hap } = platform.api;
  const infoUuid = platform.Service.AccessoryInformation.UUID;
  // Metadata characteristics must keep working so the tile still shows its name.
  const keep = new Set<string>([
    platform.Characteristic.Name.UUID,
    platform.Characteristic.ConfiguredName.UUID,
  ]);

  const fail = (): never => {
    throw new hap.HapStatusError(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  };

  for (const service of accessory.services) {
    if (service.UUID === infoUuid) {
      continue;
    }
    for (const characteristic of service.characteristics) {
      if (keep.has(characteristic.UUID)) {
        continue;
      }
      characteristic.onGet(fail).onSet(fail);
    }
  }
}
