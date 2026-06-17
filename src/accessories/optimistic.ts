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
 *
 * Value-matching alone isn't enough during a *sustained* drag: the actual level
 * is fading while the user keeps moving the slider, so a mid-fade read coincides
 * with whatever target the slider momentarily holds, prematurely releasing the
 * guard — then the trailing settle re-queries snap the slider to the live level.
 * To prevent that, a coincidental match is ignored while the user is still
 * actively interacting: every `expect` opens a short "quiet" window, and matches
 * only release the guard once the user has paused for that long.
 */
import { Logger, NO_OP_LOGGER } from '../logging.js';

/** Safety cap: accept reality if the bus never converges to the target. */
export const PENDING_TARGET_WINDOW_MS = 10_000;

/**
 * While the user keeps dragging, the actual level sweeps through values and can
 * coincide with the momentary target — ignore matches until they pause this long.
 */
export const INTERACTION_QUIET_MS = 1_500;

export class OptimisticTarget {
  private percent?: number;
  private expiry = 0;
  private quietUntil = 0;

  constructor(
    private readonly windowMs: number = PENDING_TARGET_WINDOW_MS,
    private readonly quietMs: number = INTERACTION_QUIET_MS,
    private readonly log: Logger = NO_OP_LOGGER,
  ) {}

  /** Record a locally-set target percent; reads are ignored until they match it. */
  expect(percent: number): void {
    const now = Date.now();
    this.percent = percent;
    this.expiry = now + this.windowMs;
    this.quietUntil = now + this.quietMs;
    this.log.debug(`expect ${percent}% (window=${this.windowMs}ms quiet=${this.quietMs}ms)`);
  }

  /** Forget any pending target — e.g. an "on" whose resulting level is unknown. */
  clear(): void {
    this.percent = undefined;
    this.log.debug('cleared pending target');
  }

  /**
   * Whether a freshly read percent should be applied. Returns true (and clears the
   * target) when there is no pending target, when the safety window has elapsed,
   * or when the read matches the target *and* the user has stopped interacting;
   * false to ignore a stale/mid-fade read (or a match the user is still dragging
   * through).
   */
  accept(percent: number): boolean {
    if (this.percent === undefined) {
      this.log.debug(`accept ${percent}% -> yes (no-target)`);
      return true;
    }
    const target = this.percent;
    const now = Date.now();
    if (now >= this.expiry) {
      this.percent = undefined;
      this.log.debug(`accept ${percent}% (target ${target}%) -> yes (safety-expired)`);
      return true;
    }
    // Still mid-drag: ignore every read, including a coincidental match.
    if (now < this.quietUntil) {
      this.log.debug(
        `accept ${percent}% (target ${target}%) -> no (in-quiet-window, ${this.quietUntil - now}ms left)`,
      );
      return false;
    }
    if (percent === this.percent) {
      this.percent = undefined;
      this.log.debug(`accept ${percent}% (target ${target}%) -> yes (matched)`);
      return true;
    }
    this.log.debug(`accept ${percent}% (target ${target}%) -> no (no-match)`);
    return false;
  }
}
