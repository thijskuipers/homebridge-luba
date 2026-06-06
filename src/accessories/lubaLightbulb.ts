/**
 * A HomeKit Lightbulb backed by a single dimmable DALI device. Maps the On and
 * Brightness characteristics onto the device's `control` handle, using a
 * per-device level mapper so brightness reflects the device's real min/max range.
 * State is cached in the accessory (no live bus monitoring); the actual level is
 * seeded once from the device when the accessory is created.
 */
import type { CharacteristicValue, PlatformAccessory, Service } from 'homebridge';

import { DaliDevice } from '../gateway/daliDevice.js';
import { LubaPlatform } from '../platform.js';
import { LubaAccessory } from './lubaAccessory.js';
import { LevelMapper, makeLevelMapper } from './brightness.js';

export class LubaLightbulbAccessory extends LubaAccessory {
  private readonly mapper: LevelMapper;
  private service!: Service;

  /** Cached HomeKit-facing state. */
  private on = false;
  private brightness = 100;

  constructor(platform: LubaPlatform, accessory: PlatformAccessory, device: DaliDevice) {
    super(platform, accessory, device);
    this.mapper = makeLevelMapper(device.levelRange);
    this.configureDevice();
  }

  protected configureDevice(): void {
    const { Characteristic } = this.platform;

    this.configureInfo('DALI Control Gear');

    this.service = this.acquireService(this.platform.Service.Lightbulb);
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
      const level = await this.device.control.getLevel();
      if (level !== undefined) {
        this.on = level > 0;
        if (level > 0) {
          this.brightness = this.mapper.levelToPercent(level);
        }
        this.service.updateCharacteristic(this.platform.Characteristic.On, this.on);
        this.service.updateCharacteristic(this.platform.Characteristic.Brightness, this.brightness);
      }
    } catch (err) {
      this.platform.log.debug(
        `Could not read initial level for DALI ${this.device.address}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  private async setOn(value: CharacteristicValue): Promise<void> {
    const on = value as boolean;
    this.on = on;
    try {
      await this.device.control.setOn(on);
    } catch (err) {
      this.platform.log.error(
        `Failed to set On for DALI ${this.device.address}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  private async setBrightness(value: CharacteristicValue): Promise<void> {
    const percent = value as number;
    this.brightness = percent;
    // Changing brightness can switch the light on or off, and HomeKit clients
    // don't always send a matching On write — keep the On characteristic in sync
    // so the toggle reflects the light's real state.
    const on = percent > 0;
    if (on !== this.on) {
      this.on = on;
      this.service.updateCharacteristic(this.platform.Characteristic.On, on);
    }
    try {
      await this.device.control.setLevel(this.mapper.percentToLevel(percent));
    } catch (err) {
      this.platform.log.error(
        `Failed to set Brightness for DALI ${this.device.address}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
}
