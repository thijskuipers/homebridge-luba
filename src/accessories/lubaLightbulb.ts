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
import { IdentityOverride } from './accessoryServices.js';
import { LevelMapper, makeLevelMapper } from './brightness.js';
import { OnOffBehavior } from './onOffBehavior.js';
import { OptimisticTarget } from './optimistic.js';
import { scoped } from '../logging.js';

/** HomeKit brightness shown after ON AND STEP UP from off (turns on at device min = 1%). */
const STEP_UP_BRIGHTNESS_PERCENT = 1;

export class LubaLightbulbAccessory extends LubaAccessory {
  private readonly mapper: LevelMapper;
  private service!: Service;

  /** Holds the slider at the value the user set, ignoring our own fade re-reads. */
  private readonly optimistic: OptimisticTarget;

  /** Cached HomeKit-facing state. */
  private on = false;
  private brightness = 100;

  constructor(
    platform: LubaPlatform,
    accessory: PlatformAccessory,
    device: DaliDevice,
    private readonly behavior: OnOffBehavior,
    identityOverride?: IdentityOverride,
  ) {
    super(platform, accessory, device, identityOverride);
    this.mapper = makeLevelMapper(device.levelRange);
    this.optimistic = new OptimisticTarget(
      undefined,
      undefined,
      scoped(platform.log, `optim:dev${device.address}`),
    );
    this.configureDevice();
  }

  protected configureDevice(): void {
    const { Characteristic } = this.platform;

    this.configureInfo('DALI');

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
        this.platform.log.debug(
          `[dev${this.device.address}] seed level=${level} on=${this.on} brightness=${this.brightness}%`,
        );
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
    const percent = level > 0 ? this.mapper.levelToPercent(level) : 0;
    this.platform.log.debug(`[dev${this.device.address}] bus update level=${level} (${percent}%)`);
    // Ignore the fade re-reads our own command triggers until they reach the
    // target; always apply reads with no pending target (external changes).
    if (!this.optimistic.accept(percent)) {
      return;
    }
    this.updateOn(level > 0);
    if (level > 0) {
      this.updateBrightness(percent);
    }
  }

  private async setOn(value: CharacteristicValue): Promise<void> {
    const on = value as boolean;
    this.platform.log.debug(`[dev${this.device.address}] HomeKit set On=${on}`);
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
        this.expectBrightness(100);
        return control.recallMaxLevel();
      case 'recallMin':
        this.expectBrightness(this.mapper.levelToPercent(this.device.levelRange.min));
        return control.recallMinLevel();
      case 'level':
        this.expectBrightness(this.behavior.onLevelPercent);
        return control.setLevel(this.mapper.percentToLevel(this.behavior.onLevelPercent));
      case 'onAndStepUp':
        this.expectBrightness(STEP_UP_BRIGHTNESS_PERCENT);
        return control.onAndStepUp();
      case 'lastActiveLevel':
      default:
        // Resulting level is whatever the gear last had — leave the cache alone and
        // let the follow-up re-query populate the real level.
        this.optimistic.clear();
        return control.setOn(true);
    }
  }

  /** Send the configured "off" command. The cached brightness keeps its last value. */
  private sendOff(): Promise<void> {
    const { control } = this.device;
    // Expect level 0 so fade-down re-reads don't flicker the light back on.
    this.optimistic.expect(0);
    return this.behavior.offMode === 'level0' ? control.setLevel(0) : control.setOn(false);
  }

  /** Update the displayed brightness and record it as the pending target. */
  private expectBrightness(percent: number): void {
    this.updateBrightness(percent);
    this.optimistic.expect(percent);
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
    this.platform.log.debug(`[dev${this.device.address}] HomeKit set Brightness=${percent}%`);
    this.brightness = percent;
    this.optimistic.expect(percent);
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
