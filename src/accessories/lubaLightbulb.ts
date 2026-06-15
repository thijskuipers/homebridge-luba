/**
 * A HomeKit Lightbulb backed by a single dimmable DALI device. Maps the On and
 * Brightness characteristics onto the device's `control` handle, using a
 * per-device level mapper so brightness reflects the device's real min/max range.
 * State is cached in the accessory: seeded once from the device when the
 * accessory is created, then kept fresh by HomeKit writes and by bus monitoring
 * (`updateFromBus`) when other DALI controllers change the level.
 */
import type { CharacteristicValue, PlatformAccessory, Service } from 'homebridge';

import { DaliDevice } from '../gateway/daliDevice.js';
import { LubaPlatform } from '../platform.js';
import { LubaAccessory } from './lubaAccessory.js';
import { LevelMapper, makeLevelMapper } from './brightness.js';
import { OnOffBehavior } from './onOffBehavior.js';

/** HomeKit brightness shown after ON AND STEP UP (device min + one step ≈ 1%). */
const STEP_UP_BRIGHTNESS_PERCENT = 1;

export class LubaLightbulbAccessory extends LubaAccessory {
  private readonly mapper: LevelMapper;
  private service!: Service;

  /** Cached HomeKit-facing state. */
  private on = false;
  private brightness = 100;

  constructor(
    platform: LubaPlatform,
    accessory: PlatformAccessory,
    device: DaliDevice,
    private readonly behavior: OnOffBehavior,
  ) {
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

  /**
   * Push an externally observed level (bus monitoring) into HomeKit. Level 0
   * turns the light off but keeps the cached brightness, mirroring sendOff.
   */
  updateFromBus(level: number): void {
    this.updateOn(level > 0);
    if (level > 0) {
      this.updateBrightness(this.mapper.levelToPercent(level));
    }
  }

  private async setOn(value: CharacteristicValue): Promise<void> {
    const on = value as boolean;
    this.on = on;
    try {
      await (on ? this.sendOn() : this.sendOff());
      // Our own frame is filtered from the bus, so tell the monitor to re-query —
      // that's how any group this device belongs to learns about the change.
      this.platform.noteLocalLevelChange(this.device.address);
    } catch (err) {
      this.platform.log.error(
        `Failed to set On for DALI ${this.device.address}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  /** Send the configured "on" command and sync the cached brightness when the resulting level is known. */
  private sendOn(): Promise<void> {
    const { control } = this.device;
    switch (this.behavior.onMode) {
      case 'recallMax':
        this.updateBrightness(100);
        return control.recallMaxLevel();
      case 'recallMin':
        this.updateBrightness(this.mapper.levelToPercent(this.device.levelRange.min));
        return control.recallMinLevel();
      case 'level':
        this.updateBrightness(this.behavior.onLevelPercent);
        return control.setLevel(this.mapper.percentToLevel(this.behavior.onLevelPercent));
      case 'onAndStepUp':
        this.updateBrightness(STEP_UP_BRIGHTNESS_PERCENT);
        return control.onAndStepUp();
      case 'lastActiveLevel':
      default:
        // Resulting level is whatever the gear last had — leave the cache alone.
        return control.setOn(true);
    }
  }

  /** Send the configured "off" command. The cached brightness keeps its last value. */
  private sendOff(): Promise<void> {
    const { control } = this.device;
    return this.behavior.offMode === 'level0' ? control.setLevel(0) : control.setOn(false);
  }

  private updateBrightness(percent: number): void {
    if (percent !== this.brightness) {
      this.brightness = percent;
      this.service.updateCharacteristic(this.platform.Characteristic.Brightness, percent);
    }
  }

  private updateOn(on: boolean): void {
    if (on !== this.on) {
      this.on = on;
      this.service.updateCharacteristic(this.platform.Characteristic.On, on);
    }
  }

  private async setBrightness(value: CharacteristicValue): Promise<void> {
    const percent = value as number;
    this.brightness = percent;
    // Changing brightness can switch the light on or off, and HomeKit clients
    // don't always send a matching On write — keep the On characteristic in sync
    // so the toggle reflects the light's real state.
    this.updateOn(percent > 0);
    try {
      await this.device.control.setLevel(this.mapper.percentToLevel(percent));
      this.platform.noteLocalLevelChange(this.device.address);
    } catch (err) {
      this.platform.log.error(
        `Failed to set Brightness for DALI ${this.device.address}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
}
