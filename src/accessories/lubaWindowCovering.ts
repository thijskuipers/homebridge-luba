/**
 * A HomeKit Window Covering backed by a single DALI Jalousie module (e.g. an
 * external solar screen). The Jalousie is a relay interface — it drives the motor
 * up/down/stop — so HomeKit positions are quantised to fully-open / fully-closed
 * rather than estimated.
 *
 * DALI mapping (reusing the standard `DaliControl` primitives — no gateway
 * change needed): RECALL MAX = drive up, RECALL MIN = drive down, DALI OFF =
 * stop. Because the device can't be told apart from a dimmable DT0 light on the
 * bus, this accessory is only reachable via the `windowCovering` config type
 * override, never auto-detection.
 *
 * State correction: the module *does* report its drive direction via QUERY ACTUAL
 * LEVEL (max ⇒ drove up, min ⇒ drove down, 0 ⇒ off — see {@link coverEndForLevel}).
 * Bus monitoring already polls that level, so `updateFromBus` uses it to keep
 * HomeKit in sync — including movements made by an external wall controller — and
 * the real level is read once at startup to seed the correct state.
 */
import type { CharacteristicValue, PlatformAccessory, Service } from 'homebridge';

import { DaliDevice } from '../gateway/daliDevice.js';
import { LubaPlatform } from '../platform.js';
import { LubaAccessory } from './lubaAccessory.js';
import { IdentityOverride } from './accessoryServices.js';
import {
  CLOSED_POSITION,
  coverEndForLevel,
  CoverEnd,
  directionForTarget,
  MOVING_WINDOW_MARGIN_MS,
  OPEN_POSITION,
  POSITION_MIDPOINT,
  quantizePosition,
  ResolvedWindowCoveringConfig,
} from './windowCovering.js';

const SECONDS_TO_MS = 1000;

export class LubaWindowCoveringAccessory extends LubaAccessory {
  private service!: Service;

  /** Cached HomeKit-facing state (position is open/closed only). */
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

    // Seed the cached state from the device's reported drive direction so HomeKit
    // shows the truth from the start instead of defaulting to "closed".
    void this.seedFromDevice();
  }

  /**
   * Move toward a HomeKit target. The stateless Jalousie can only reach the two
   * end stops, so the target is quantised to fully-open / fully-closed; the
   * direction follows from the target itself (never a stale cached position).
   */
  private async setTargetPosition(value: CharacteristicValue): Promise<void> {
    const target = quantizePosition(value as number);
    this.platform.log.debug(
      `[dev${this.device.address}] HomeKit set TargetPosition=${value as number} -> ${target}`,
    );
    await this.beginMove(target, false);
  }

  /**
   * Drive (or, when `alreadyDriving`, just track) the covering toward an end stop:
   * show it moving for the travel window, then settle at the target. Used both for
   * HomeKit-initiated commands and for adopting an externally-observed movement.
   */
  private async beginMove(target: number, alreadyDriving: boolean): Promise<void> {
    this.clearTravelTimer();
    this.targetPosition = target;
    this.service.updateCharacteristic(this.platform.Characteristic.TargetPosition, target);

    const direction = directionForTarget(target);
    this.setPositionState(
      direction === 'opening'
        ? this.platform.Characteristic.PositionState.INCREASING
        : this.platform.Characteristic.PositionState.DECREASING,
    );

    if (!alreadyDriving) {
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
    }

    const windowMs = this.config.travelTimeSeconds * SECONDS_TO_MS;
    if (windowMs <= 0) {
      // No moving window configured — report arrival immediately.
      this.arrive(target);
      return;
    }
    // Show "moving" for the travel time plus a margin so the Home app keeps the
    // Stop control available until the screen has truly reached the end stop.
    // Position is never interpolated from elapsed time.
    this.travelTimer = setTimeout(() => {
      this.travelTimer = undefined;
      this.arrive(target);
    }, windowMs + MOVING_WINDOW_MARGIN_MS);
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

  /** Read the device's actual level once at startup and snap to the true state. */
  private async seedFromDevice(): Promise<void> {
    try {
      const level = await this.device.control.getLevel();
      if (level === undefined) {
        return;
      }
      const end = coverEndForLevel(level, this.device.levelRange, this.config.invert);
      if (end === 'idle') {
        return; // OFF / unknown — keep the default until a movement is observed.
      }
      const position = end === 'open' ? OPEN_POSITION : CLOSED_POSITION;
      this.platform.log.debug(`[dev${this.device.address}] seed level=${level} -> ${end}`);
      this.currentPosition = position;
      this.targetPosition = position;
      this.service.updateCharacteristic(this.platform.Characteristic.CurrentPosition, position);
      this.service.updateCharacteristic(this.platform.Characteristic.TargetPosition, position);
      this.setPositionState(this.platform.Characteristic.PositionState.STOPPED);
    } catch {
      // Fail-soft: a missed seed just leaves the default state until the next poll.
    }
  }

  /**
   * Bus monitoring polls QUERY ACTUAL LEVEL, which a Jalousie answers with its
   * drive direction (max ⇒ up/open, min ⇒ down/closed, 0 ⇒ off). When that
   * implies a different end stop than HomeKit is heading to — e.g. someone used an
   * external wall controller — adopt the movement so HomeKit self-corrects. Our
   * own commands set `targetPosition` first, so the matching poll is a no-op.
   */
  override updateFromBus(level: number): void {
    const end: CoverEnd = coverEndForLevel(level, this.device.levelRange, this.config.invert);
    if (end === 'idle') {
      return; // OFF — our own Stop already reported a partial; nothing to adopt.
    }
    const target = end === 'open' ? OPEN_POSITION : CLOSED_POSITION;
    if (target === this.targetPosition) {
      return; // Already heading to / resting at this end (our command or in sync).
    }
    this.platform.log.debug(`[dev${this.device.address}] bus level=${level} -> adopt ${end}`);
    void this.beginMove(target, true);
  }
}
