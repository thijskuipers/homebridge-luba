/**
 * Reconciles an accessory's optimistic (HomeKit-set) value against the bus reads
 * its own command triggers. The DALI-2 USB filters our own frames, so after a
 * local change we re-query the device to refresh *linked* accessories (a group and
 * its members). Those re-queries also echo back to the accessory that made the
 * change — and during a fade they read intermediate levels, which would drag the
 * slider away from where the user put it.
 *
 * So after a local set we record the target percent and ignore incoming reads
 * until one matches it (the fade reached the target) or a safety window elapses
 * (a clamped/odd level the device never quite reaches). Reads with no pending
 * target — e.g. another controller changing the light — are always applied.
 */

/** Safety cap: accept reality if the bus never converges to the target. */
export const PENDING_TARGET_WINDOW_MS = 10_000;

export class OptimisticTarget {
  private percent?: number;
  private expiry = 0;

  constructor(private readonly windowMs: number = PENDING_TARGET_WINDOW_MS) {}

  /** Record a locally-set target percent; reads are ignored until they match it. */
  expect(percent: number): void {
    this.percent = percent;
    this.expiry = Date.now() + this.windowMs;
  }

  /** Forget any pending target — e.g. an "on" whose resulting level is unknown. */
  clear(): void {
    this.percent = undefined;
  }

  /**
   * Whether a freshly read percent should be applied. Returns true (and clears the
   * target) when there is no pending target, when the read matches it, or when the
   * window has elapsed; false to ignore a stale/mid-fade read.
   */
  accept(percent: number): boolean {
    if (this.percent === undefined) {
      return true;
    }
    if (Date.now() >= this.expiry || percent === this.percent) {
      this.percent = undefined;
      return true;
    }
    return false;
  }
}
