/**
 * Abstract base for every HomeKit accessory this plugin exposes. Owns the things
 * common to all device types — the PlatformAccessory, the DALI device handle, and
 * a few HAP helpers — and leaves the per-type service wiring to subclasses via
 * `configureDevice()`. Mirrors the base-device pattern in homebridge-unifi-protect.
 */
import type { PlatformAccessory, Service, WithUUID } from 'homebridge';

import { DaliDevice } from '../gateway/daliDevice.js';
import { LubaPlatform } from '../platform.js';
import { acquireService, configureInfo } from './accessoryServices.js';

export abstract class LubaAccessory {
  protected constructor(
    protected readonly platform: LubaPlatform,
    protected readonly accessory: PlatformAccessory,
    protected readonly device: DaliDevice,
  ) {}

  /** Subclass composition entry point — wire up HAP services/characteristics. */
  protected abstract configureDevice(): void;

  /**
   * Called when bus monitoring observed this device at a new raw DALI level
   * (0-254), e.g. after another controller changed it. Subclasses override to
   * push the change into HomeKit; the default ignores it.
   */
  updateFromBus(_level: number): void {}

  /** Populate the AccessoryInformation service. */
  protected configureInfo(model: string): void {
    configureInfo(this.platform, this.accessory, model, `DALI-${this.device.address}`);
  }

  /** Get the accessory's service of the given type, adding it if missing. */
  protected acquireService(type: WithUUID<typeof Service>): Service {
    return acquireService(this.accessory, type);
  }
}
