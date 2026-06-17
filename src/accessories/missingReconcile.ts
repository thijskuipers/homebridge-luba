/**
 * Pure decision logic for what to do with a cached accessory that was NOT seen in
 * the latest startup discovery. Discovery runs only once at startup, so a device
 * that fails to answer in that single pass would otherwise be unregistered
 * immediately — destroying the end user's HomeKit config (room, name, automations).
 *
 * Instead we stamp the accessory with a `missingSince` timestamp and keep it (shown
 * as "No Response") until it has been missing longer than a grace window, only then
 * removing it. Kept pure (no Homebridge import) so it can be unit-tested; the
 * platform applies the decision.
 */

export type MissingDecision =
  | { action: 'mark'; missingSince: string }
  | { action: 'remove' };

/**
 * Decide whether a missing cached accessory should be kept (marked unavailable) or
 * removed, given when it was first noticed missing and how long the grace window is.
 *
 * @param missingSince ISO timestamp recorded the first time it went missing, or
 *   undefined if this is the first missing pass. A malformed value is treated as
 *   undefined (re-stamped from `nowMs`).
 * @param nowMs current time (ms since epoch).
 * @param graceMs how long to keep a missing device before removing it. `<= 0` means
 *   remove immediately (legacy / opt-out behavior).
 */
export function classifyMissing(
  missingSince: string | undefined,
  nowMs: number,
  graceMs: number,
): MissingDecision {
  if (graceMs <= 0) {
    return { action: 'remove' };
  }

  const since = missingSince === undefined ? NaN : Date.parse(missingSince);
  if (Number.isNaN(since)) {
    // First time missing (or an unreadable stamp) — start the clock now.
    return { action: 'mark', missingSince: new Date(nowMs).toISOString() };
  }

  if (nowMs - since >= graceMs) {
    return { action: 'remove' };
  }
  return { action: 'mark', missingSince: new Date(since).toISOString() };
}
