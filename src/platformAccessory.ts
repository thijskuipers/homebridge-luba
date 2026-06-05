import type { CharacteristicValue, PlatformAccessory, Service } from 'homebridge';

import { LubaPlatform } from './platform.js';
import { Light } from './gateway/light.js';
import { levelToPercent } from './gateway/daliGateway.js';

/**
 * A HomeKit Lightbulb backed by a single DALI short address. Maps the On and
 * Brightness characteristics onto the `Light` handle. State is cached in the
 * accessory (no live bus monitoring); the actual level is seeded once from the
 * device when the accessory is created.
 */
export class LubaLightAccessory {
  private readonly service: Service;

  /** Cached HomeKit-facing state. */
  private on = false;
  private brightness = 100;

  constructor(
    private readonly platform: LubaPlatform,
    private readonly accessory: PlatformAccessory,
    private readonly light: Light,
  ) {
    const { Service, Characteristic } = this.platform;

    this.accessory
      .getService(Service.AccessoryInformation)!
      .setCharacteristic(Characteristic.Manufacturer, 'Lunatone')
      .setCharacteristic(Characteristic.Model, 'DALI Control Gear')
      .setCharacteristic(Characteristic.SerialNumber, `DALI-${this.light.address}`);

    this.service =
      this.accessory.getService(Service.Lightbulb) ||
      this.accessory.addService(Service.Lightbulb);

    this.service.setCharacteristic(Characteristic.Name, this.accessory.displayName);

    this.service
      .getCharacteristic(Characteristic.On)
      .onGet(() => this.on)
      .onSet(this.setOn.bind(this));

    this.service
      .getCharacteristic(Characteristic.Brightness)
      .onGet(() => this.brightness)
      .onSet(this.setBrightness.bind(this));

    this.seedState();
  }

  private async seedState(): Promise<void> {
    try {
      const level = await this.light.getLevel();
      if (level !== undefined) {
        this.on = level > 0;
        if (level > 0) {
          this.brightness = levelToPercent(level);
        }
        this.service.updateCharacteristic(this.platform.Characteristic.On, this.on);
        this.service.updateCharacteristic(this.platform.Characteristic.Brightness, this.brightness);
      }
    } catch (err) {
      this.platform.log.debug(
        `Could not read initial level for DALI ${this.light.address}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  private async setOn(value: CharacteristicValue): Promise<void> {
    const on = value as boolean;
    this.on = on;
    try {
      await this.light.setOn(on);
    } catch (err) {
      this.platform.log.error(
        `Failed to set On for DALI ${this.light.address}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  private async setBrightness(value: CharacteristicValue): Promise<void> {
    const percent = value as number;
    this.brightness = percent;
    this.on = percent > 0;
    try {
      await this.light.setBrightness(percent);
    } catch (err) {
      this.platform.log.error(
        `Failed to set Brightness for DALI ${this.light.address}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
}
