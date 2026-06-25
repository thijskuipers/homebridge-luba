/**
 * Abstract base for every HomeKit accessory this plugin exposes. Owns the things
 * common to all device types — the PlatformAccessory, the DALI device handle, and
 * a few HAP helpers — and leaves the per-type service wiring to subclasses via
 * `configureDevice()`. Mirrors the base-device pattern in homebridge-unifi-protect.
 */
import type { PlatformAccessory, Service, WithUUID } from 'homebridge';

import { DaliDevice } from '../gateway/daliDevice.js';
import { LubaPlatform } from '../platform.js';
import { acquireExclusiveService, buildAccessoryInfo, configureInfo, IdentityOverride } from './accessoryServices.js';

export abstract class LubaAccessory {
  protected constructor(
    protected readonly platform: LubaPlatform,
    protected readonly accessory: PlatformAccessory,
    protected readonly device: DaliDevice,
    protected readonly identityOverride?: IdentityOverride,
  ) {}

  /** Subclass composition entry point — wire up HAP services/characteristics. */
  protected abstract configureDevice(): void;

  /**
   * Called when bus monitoring observed this device at a new raw DALI level
   * (0-254), e.g. after another controller changed it. Subclasses override to
   * push the change into HomeKit; the default ignores it.
   */
  updateFromBus(_level: number): void {}

  /** Populate the AccessoryInformation service from the device's discovered identity. */
  protected configureInfo(baseModel: string): void {
    const info = buildAccessoryInfo(
      baseModel,
      this.device.deviceTypes,
      `DALI-${this.device.address}`,
      this.device.identity,
      this.identityOverride,
    );
    configureInfo(this.platform, this.accessory, info);
  }

  /**
   * Get the accessory's primary controllable service, adding it if missing and
   * pruning any stale service from a previous device-type mapping (e.g. a
   * Lightbulb left over before a `type: windowCovering` override).
   */
  protected acquireService(type: WithUUID<typeof Service>): Service {
    return acquireExclusiveService(this.platform, this.accessory, type);
  }
}
