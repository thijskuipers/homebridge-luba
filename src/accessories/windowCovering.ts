/**
 * Pure HomeKit window-covering math and config resolution for DALI Jalousie
 * modules. No HAP, no I/O — like `brightness.ts` / `onOffBehavior.ts`, so it can
 * be unit-tested without hardware.
 *
 * A Lunatone Jalousie is a stateless relay interface: it only drives the motor
 * up / down / stop and reports no position. HomeKit positions are therefore
 * quantised to fully-open / fully-closed rather than estimated.
 */

/** HomeKit position for a fully open covering (screen retracted / up). */
export const OPEN_POSITION = 100;
/** HomeKit position for a fully closed covering (screen lowered / down). */
export const CLOSED_POSITION = 0;
/** A target at or above this snaps to open; below it snaps to closed. */
export const POSITION_MIDPOINT = 50;

/** Default moving-window duration (seconds) — see {@link WindowCoveringConfig}. */
export const DEFAULT_TRAVEL_TIME_SECONDS = 20;
const MAX_TRAVEL_TIME_SECONDS = 600;

/** Which way a covering is travelling (maps to HAP PositionState). */
export type CoverDirection = 'opening' | 'closing' | 'stopped';

/**
 * Snap an arbitrary HomeKit target (0-100) onto the only two positions a
 * stateless Jalousie can reach: fully open or fully closed.
 */
export function quantizePosition(target: number): number {
  return target >= POSITION_MIDPOINT ? OPEN_POSITION : CLOSED_POSITION;
}

/** Direction implied by moving from `current` to the (already quantised) `target`. */
export function resolveDirection(current: number, target: number): CoverDirection {
  if (target > current) {
    return 'opening';
  }
  if (target < current) {
    return 'closing';
  }
  return 'stopped';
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
