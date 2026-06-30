/**
 * Pure HomeKit window-covering math and config resolution for DALI Jalousie
 * modules. No HAP, no I/O — like `brightness.ts` / `onOffBehavior.ts`, so it can
 * be unit-tested without hardware.
 *
 * A Lunatone Jalousie is a relay interface that only drives the motor up / down /
 * stop, so HomeKit positions are quantised to fully-open / fully-closed rather
 * than estimated. It does, however, report a usable *direction* via QUERY ACTUAL
 * LEVEL (hardware-verified): RECALL MAX (drive up) leaves the actual level at the
 * device's **max** and RECALL MIN (drive down) at its **min**, while DALI OFF
 * leaves it at 0. {@link coverEndForLevel} decodes that so bus polling can correct
 * HomeKit state — including changes made by an external wall controller.
 */
import { LevelRange } from '../gateway/daliDevice.js';

/** HomeKit position for a fully open covering (screen retracted / up). */
export const OPEN_POSITION = 100;
/** HomeKit position for a fully closed covering (screen lowered / down). */
export const CLOSED_POSITION = 0;
/** A target at or above this snaps to open; below it snaps to closed. */
export const POSITION_MIDPOINT = 50;

/** DALI level a Jalousie reports when both relays are off (stopped / idle). */
export const OFF_LEVEL = 0;

/**
 * Extra time the cover keeps reporting "moving" past {@link ResolvedWindowCoveringConfig.travelTimeSeconds},
 * so the Home app's Stop control stays available until the screen has truly
 * reached the end stop (travel time is only ever an estimate).
 */
export const MOVING_WINDOW_MARGIN_MS = 1500;

/** Default moving-window duration (seconds) — see {@link WindowCoveringConfig}. */
export const DEFAULT_TRAVEL_TIME_SECONDS = 20;
const MAX_TRAVEL_TIME_SECONDS = 600;

/** Which way a covering must drive to reach an end stop (maps to HAP PositionState). */
export type CoverDirection = 'opening' | 'closing';

/** Where a Jalousie's reported level says it is/was driving (HomeKit-facing). */
export type CoverEnd = 'open' | 'closed' | 'idle';

/**
 * Snap an arbitrary HomeKit target (0-100) onto the only two positions a
 * stateless Jalousie can reach: fully open or fully closed.
 */
export function quantizePosition(target: number): number {
  return target >= POSITION_MIDPOINT ? OPEN_POSITION : CLOSED_POSITION;
}

/**
 * Direction the motor must run to reach an (already quantised) end-stop target.
 * The target alone determines it — open ⇒ drive open, closed ⇒ drive closed — so
 * this never depends on a stale cached position.
 */
export function directionForTarget(target: number): CoverDirection {
  return target === OPEN_POSITION ? 'opening' : 'closing';
}

/**
 * Decode a Jalousie's reported DALI level into the HomeKit end stop it is at or
 * driving toward. RECALL MAX (drive up) parks the level at the device's max and
 * RECALL MIN (drive down) at its min; DALI OFF parks it at {@link OFF_LEVEL}.
 * `invert` swaps which physical direction is HomeKit-open. The level reflects the
 * last *command/intent* immediately (not physical travel progress), so callers
 * use it for direction/end-state correction, not to interpolate position.
 */
export function coverEndForLevel(level: number, range: LevelRange, invert: boolean): CoverEnd {
  if (level <= OFF_LEVEL) {
    return 'idle';
  }
  const drivingUp = level >= range.max;
  // XOR with invert: up + not-inverted ⇒ open; up + inverted ⇒ closed; etc.
  return drivingUp !== invert ? 'open' : 'closed';
}

/** Raw (unvalidated) window-covering settings as they appear in the plugin config. */
export interface WindowCoveringConfig {
  /** Swap which DALI direction is HomeKit-open (for screens wired the other way). */
  invert?: boolean;
  /**
   * Seconds to report the covering as "moving" after an Open/Close command. This
   * is purely a movement indicator so the Home app exposes a Stop control — the
   * position is never interpolated from elapsed time. `0` disables it (movement
   * completes instantly; no Stop affordance).
   */
  travelTimeSeconds?: number;
}

/** Resolved, validated window-covering behaviour an accessory acts on. */
export interface ResolvedWindowCoveringConfig {
  invert: boolean;
  travelTimeSeconds: number;
}

/**
 * Resolve raw config into validated values, failing soft to defaults for missing
 * or out-of-range input (never throws — config comes from untrusted JSON).
 */
export function resolveWindowCoveringConfig(raw?: WindowCoveringConfig): ResolvedWindowCoveringConfig {
  const invert = raw?.invert === true;
  let travelTimeSeconds = DEFAULT_TRAVEL_TIME_SECONDS;
  const requested = raw?.travelTimeSeconds;
  if (typeof requested === 'number' && Number.isFinite(requested) && requested >= 0) {
    travelTimeSeconds = Math.min(requested, MAX_TRAVEL_TIME_SECONDS);
  }
  return { invert, travelTimeSeconds };
}
