/**
 * A HomeKit Window Covering backed by a single DALI Jalousie module (e.g. an
 * external solar screen). The Jalousie is a stateless relay interface — it only
 * drives the motor up/down/stop and reports no position — so HomeKit positions
 * are quantised to fully-open / fully-closed rather than estimated.
 *
 * DALI mapping (reusing the standard `DaliControl` primitives — no gateway
 * change needed): RECALL MAX = drive up, RECALL MIN = drive down, DALI OFF =
 * stop. Because the device can't be told apart from a dimmable DT0 light on the
 * bus, this accessory is only reachable via the `windowCovering` config type
 * override, never auto-detection.
 */
import type { CharacteristicValue, PlatformAccessory, Service } from 'homebridge';

import { DaliDevice } from '../gateway/daliDevice.js';
import { LubaPlatform } from '../platform.js';
import { LubaAccessory } from './lubaAccessory.js';
import { IdentityOverride } from './accessoryServices.js';
import {
  CLOSED_POSITION,
  POSITION_MIDPOINT,
  quantizePosition,
  ResolvedWindowCoveringConfig,
  resolveDirection,
} from './windowCovering.js';

const SECONDS_TO_MS = 1000;

export class LubaWindowCoveringAccessory extends LubaAccessory {
  private service!: Service;

  /** Cached HomeKit-facing state (the device reports nothing back). */
  private currentPosition = CLOSED_POSITION;
  private targetPosition = CLOSED_POSITION;
  private positionState!: number; // HAP PositionState enum; seeded in configureDevice

  /** Timer for the "moving" indicator window; cleared on each new command. */
  private travelTimer?: ReturnType<typeof setTimeout>;

  constructor(
    platform: LubaPlatform,
    accessory: PlatformAccessory,
    device: DaliDevice,
    private readonly config: ResolvedWindowCoveringConfig,
    identityOverride?: IdentityOverride,
  ) {
    super(platform, accessory, device, identityOverride);
    this.configureDevice();
  }

  protected configureDevice(): void {
    const { Characteristic } = this.platform;
    this.positionState = Characteristic.PositionState.STOPPED;

    this.configureInfo('DALI Jalousie');

    this.service = this.acquireService(this.platform.Service.WindowCovering);
    this.service.setCharacteristic(Characteristic.Name, this.accessory.displayName);

    this.service.getCharacteristic(Characteristic.CurrentPosition).onGet(() => this.currentPosition);

    this.service
      .getCharacteristic(Characteristic.TargetPosition)
      .onGet(() => this.targetPosition)
      .onSet(this.setTargetPosition.bind(this));

    this.service.getCharacteristic(Characteristic.PositionState).onGet(() => this.positionState);

    this.service
      .getCharacteristic(Characteristic.HoldPosition)
      .onSet(this.setHoldPosition.bind(this));
  }

  /**
   * Move toward a HomeKit target. The stateless Jalousie can only reach the two
   * end stops, so the target is quantised to fully-open / fully-closed.
   */
  private async setTargetPosition(value: CharacteristicValue): Promise<void> {
    const target = quantizePosition(value as number);
    const direction = resolveDirection(this.currentPosition, target);
    this.platform.log.debug(
      `[dev${this.device.address}] HomeKit set TargetPosition=${value as number} -> ${target} (${direction})`,
    );
    this.targetPosition = target;
    this.clearTravelTimer();

    if (direction === 'stopped') {
      this.setPositionState(this.platform.Characteristic.PositionState.STOPPED);
      return;
    }

    this.setPositionState(
      direction === 'opening'
        ? this.platform.Characteristic.PositionState.INCREASING
        : this.platform.Characteristic.PositionState.DECREASING,
    );

    try {
      await this.drive(direction);
    } catch (err) {
      this.platform.log.error(
        `Failed to move DALI ${this.device.address}:`,
        err instanceof Error ? err.message : err,
      );
      // Settle the UI back to a known state so HomeKit doesn't hang "moving".
      this.arrive(target);
      return;
    }

    if (this.config.travelTimeSeconds <= 0) {
      // No moving window configured — report arrival immediately.
      this.arrive(target);
      return;
    }
    // Show "moving" for the configured window so the Home app exposes a Stop
    // control; never interpolate the position from elapsed time.
    this.travelTimer = setTimeout(() => {
      this.travelTimer = undefined;
      this.arrive(target);
    }, this.config.travelTimeSeconds * SECONDS_TO_MS);
  }

  /** HomeKit Stop: halt the motor wherever it is (DALI OFF). */
  private async setHoldPosition(value: CharacteristicValue): Promise<void> {
    if (value !== true) {
      return;
    }
    this.platform.log.debug(`[dev${this.device.address}] HomeKit HoldPosition (stop)`);
    this.clearTravelTimer();
    try {
      await this.device.control.setOn(false); // DALI OFF = stop the relay
    } catch (err) {
      this.platform.log.error(
        `Failed to stop DALI ${this.device.address}:`,
        err instanceof Error ? err.message : err,
      );
    }
    // Stopped mid-travel at an unknown position — report a partial so the Home
    // app shows neither fully open nor fully closed.
    this.currentPosition = POSITION_MIDPOINT;
    this.targetPosition = POSITION_MIDPOINT;
    this.service.updateCharacteristic(this.platform.Characteristic.CurrentPosition, this.currentPosition);
    this.service.updateCharacteristic(this.platform.Characteristic.TargetPosition, this.targetPosition);
    this.setPositionState(this.platform.Characteristic.PositionState.STOPPED);
  }

  /** Drive the motor in the given direction, honouring the `invert` config. */
  private drive(direction: 'opening' | 'closing'): Promise<void> {
    const driveUp = direction === 'opening' ? !this.config.invert : this.config.invert;
    // RECALL MAX drives the screen up (open), RECALL MIN drives it down (close).
    return driveUp ? this.device.control.recallMaxLevel() : this.device.control.recallMinLevel();
  }

  /** Settle the cached state at an end stop once the moving window elapses. */
  private arrive(target: number): void {
    this.currentPosition = target;
    this.service.updateCharacteristic(this.platform.Characteristic.CurrentPosition, target);
    this.setPositionState(this.platform.Characteristic.PositionState.STOPPED);
  }

  private setPositionState(state: number): void {
    this.positionState = state;
    this.service.updateCharacteristic(this.platform.Characteristic.PositionState, state);
  }

  private clearTravelTimer(): void {
    if (this.travelTimer) {
      clearTimeout(this.travelTimer);
      this.travelTimer = undefined;
    }
  }

  /**
   * Bus monitoring pushes raw DALI levels; a Jalousie reports none, so there is
   * nothing to apply. External wall-switch tracking is deferred (see CLAUDE.md).
   */
  override updateFromBus(_level: number): void {}
}
