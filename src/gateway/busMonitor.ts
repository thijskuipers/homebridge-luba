/**
 * BusMonitor — keeps device state fresh when OTHER controllers (wall dimmers,
 * scene panels) change it. Two complementary mechanisms:
 *
 *  - Observe → re-query: the DALI-2 USB pushes an EVENT MESSAGE for every DALI
 *    frame it sees on the bus (own transmissions are filtered out at the device,
 *    see LubaInterface.enableBusMonitorEvents). When an observed frame can
 *    change light output, the affected addresses are re-queried: a quick QUERY
 *    ACTUAL LEVEL after a short debounce, then settle re-queries until the
 *    reading stabilises (fades take time).
 *  - Fallback poll: a slow periodic sweep over all devices catches anything the
 *    event path missed.
 *
 * Levels are reported to listeners as raw DALI levels (0-254) — HomeKit mapping
 * stays in the accessory layer. All queries ride the transport's serialized
 * queue, so monitoring never races the command path.
 */
import { LubaFrame } from '../luba/frame.js';
import { LubaTransport } from '../luba/transport.js';
import { DaliTarget, decodeForwardFrame, isLevelChangingFrame } from '../dali/codec.js';
import { DaliGateway } from './daliGateway.js';
import { DiscoveredDevice } from './daliDevice.js';
import { parseReceivedDaliFrame } from './eventMessage.js';
import { Logger } from '../logging.js';

export interface BusMonitorOptions {
  /** Fallback poll period; 0 disables polling. */
  pollIntervalMs: number;
  /** Observe bus traffic and re-query affected devices. */
  watchBus: boolean;
  /** Quiet time after the last observed frame before the quick query fires. */
  debounceMs?: number;
  /** Cap on debounce deferral, so a steady stream still yields updates. */
  maxDebounceWaitMs?: number;
  /** Delay between settle re-queries while waiting for a fade to finish. */
  settleIntervalMs?: number;
  /** Settle re-queries per change before giving up (fallback poll corrects). */
  maxSettleQueries?: number;
  /** Gap between consecutive addresses during a poll sweep. */
  pollGapMs?: number;
}

const DEFAULT_DEBOUNCE_MS = 500;
const DEFAULT_MAX_DEBOUNCE_WAIT_MS = 1500;
const DEFAULT_SETTLE_INTERVAL_MS = 2000;
const DEFAULT_MAX_SETTLE_QUERIES = 10;
const DEFAULT_POLL_GAP_MS = 150;

export type LevelListener = (address: number, level: number) => void;

/** One-line description of a DALI target for logs. */
function describeTarget(target: DaliTarget): string {
  switch (target.kind) {
    case 'short':
      return `short=${target.address}`;
    case 'group':
      return `group=${target.group}`;
    case 'broadcast':
      return 'broadcast';
  }
}

/** Per-address re-query state machine: debouncing → querying/settling → idle. */
interface AddressState {
  debounceTimer?: NodeJS.Timeout;
  settleTimer?: NodeJS.Timeout;
  /** Start of the current debounce burst, for the max-wait cap. */
  burstStartedAt?: number;
  /** Last level reported to listeners, to suppress no-op notifications. */
  lastNotified?: number;
  /** Previous settle reading; two equal consecutive readings end the cycle. */
  lastReading?: number;
  settleQueriesLeft: number;
  /** True from quick query until the settle cycle ends (poll skips us). */
  active: boolean;
}

export class BusMonitor {
  private readonly listeners: LevelListener[] = [];
  private readonly states = new Map<number, AddressState>();
  private readonly debounceMs: number;
  private readonly maxDebounceWaitMs: number;
  private readonly settleIntervalMs: number;
  private readonly maxSettleQueries: number;
  private readonly pollGapMs: number;
  private pollTimer?: NodeJS.Timeout;
  private pollRunning = false;
  private stopped = false;

  constructor(
    private readonly transport: LubaTransport,
    private readonly gateway: DaliGateway,
    private readonly devices: readonly DiscoveredDevice[],
    private readonly log: Logger,
    private readonly options: BusMonitorOptions,
  ) {
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.maxDebounceWaitMs = options.maxDebounceWaitMs ?? DEFAULT_MAX_DEBOUNCE_WAIT_MS;
    this.settleIntervalMs = options.settleIntervalMs ?? DEFAULT_SETTLE_INTERVAL_MS;
    this.maxSettleQueries = options.maxSettleQueries ?? DEFAULT_MAX_SETTLE_QUERIES;
    this.pollGapMs = options.pollGapMs ?? DEFAULT_POLL_GAP_MS;
  }

  /** Subscribe to externally caused level changes (raw DALI level, 0-254). */
  onLevel(listener: LevelListener): void {
    this.listeners.push(listener);
  }

  /**
   * Note a local (HomeKit-originated) change so linked accessories catch up
   * quickly. The DALI-2 USB filters out our own transmissions, so a command we
   * send is never observed on the bus — without this, a group↔member change only
   * propagates to the *other* accessory on the slow fallback poll. Re-queries the
   * affected addresses via the same debounce/settle path an observed frame uses.
   */
  noteLocalChange(target: DaliTarget): void {
    if (this.stopped) {
      return;
    }
    const addresses = this.affectedAddresses(target);
    this.log.debug(`local change ${describeTarget(target)} -> re-query [${addresses.join(',')}]`);
    for (const address of addresses) {
      this.scheduleRequery(address);
    }
  }

  start(): void {
    if (this.options.watchBus) {
      this.transport.onFrame((frame) => {
        try {
          this.handleFrame(frame);
        } catch (err) {
          // Never let a malformed frame break the RX path.
          this.log.debug(`ignored a frame: ${err instanceof Error ? err.message : err}`);
        }
      });
    }
    if (this.options.pollIntervalMs > 0) {
      this.pollTimer = setInterval(() => {
        this.pollAll().catch((err) => {
          this.log.debug(`poll failed: ${err instanceof Error ? err.message : err}`);
        });
      }, this.options.pollIntervalMs);
    }
  }

  /** Stop all timers. Frame handling becomes a no-op. */
  stop(): void {
    this.stopped = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
    for (const state of this.states.values()) {
      if (state.debounceTimer) {
        clearTimeout(state.debounceTimer);
      }
      if (state.settleTimer) {
        clearTimeout(state.settleTimer);
      }
    }
    this.states.clear();
  }

  private handleFrame(frame: LubaFrame): void {
    if (this.stopped) {
      return;
    }
    const received = parseReceivedDaliFrame(frame);
    if (!received) {
      return;
    }
    const decoded = decodeForwardFrame(received.addressByte, received.dataByte);
    if (!decoded || !isLevelChangingFrame(decoded)) {
      return;
    }
    const addresses = this.affectedAddresses(decoded.target);
    this.log.debug(`observed ${describeTarget(decoded.target)} -> re-query [${addresses.join(',')}]`);
    for (const address of addresses) {
      this.scheduleRequery(address);
    }
  }

  private affectedAddresses(target: DaliTarget): number[] {
    switch (target.kind) {
      case 'short':
        return this.devices.some((d) => d.address === target.address) ? [target.address] : [];
      case 'group':
        return this.devices
          .filter((d) => (d.groups & (1 << target.group)) !== 0)
          .map((d) => d.address);
      case 'broadcast':
        return this.devices.map((d) => d.address);
    }
  }

  /**
   * Trailing-edge debounce with a max-wait cap: the quick query fires once the
   * bus goes quiet for `debounceMs`, but never later than `maxDebounceWaitMs`
   * after the burst began (a held dimmer button keeps producing frames).
   */
  private scheduleRequery(address: number): void {
    const state = this.stateFor(address);
    // New traffic during a settle cycle supersedes it — restart from debounce.
    if (state.settleTimer) {
      clearTimeout(state.settleTimer);
      state.settleTimer = undefined;
      this.log.debug(`addr=${address} settle superseded by new traffic`);
    }
    const now = Date.now();
    state.burstStartedAt ??= now;
    if (state.debounceTimer) {
      if (now - state.burstStartedAt >= this.maxDebounceWaitMs) {
        this.log.debug(`addr=${address} debounce cap (${this.maxDebounceWaitMs}ms) hit — letting timer fire`);
        return; // Cap reached: let the pending timer fire.
      }
      clearTimeout(state.debounceTimer);
      this.log.debug(`addr=${address} debounce restart (${this.debounceMs}ms)`);
    } else {
      this.log.debug(`addr=${address} debounce scheduled (${this.debounceMs}ms)`);
    }
    state.active = true;
    state.debounceTimer = setTimeout(() => {
      const waited = Date.now() - (state.burstStartedAt ?? now);
      state.debounceTimer = undefined;
      state.burstStartedAt = undefined;
      this.log.debug(`addr=${address} debounce fired after ${waited}ms — querying`);
      this.beginQueryCycle(address, state).catch((err) => {
        this.log.debug(`query failed for ${address}: ${err instanceof Error ? err.message : err}`);
      });
    }, this.debounceMs);
  }

  /** Quick query, then settle re-queries until two equal readings (or cap). */
  private async beginQueryCycle(address: number, state: AddressState): Promise<void> {
    state.settleQueriesLeft = this.maxSettleQueries;
    state.lastReading = undefined;
    await this.queryAndNotify(address, state);
    this.scheduleSettle(address, state);
  }

  private scheduleSettle(address: number, state: AddressState): void {
    if (this.stopped || state.settleQueriesLeft <= 0) {
      this.log.debug(`addr=${address} settle cycle ended (queries exhausted)`);
      state.active = false;
      return;
    }
    state.settleTimer = setTimeout(() => {
      state.settleTimer = undefined;
      this.settleStep(address, state).catch((err) => {
        this.log.debug(`settle failed for ${address}: ${err instanceof Error ? err.message : err}`);
      });
    }, this.settleIntervalMs);
  }

  private async settleStep(address: number, state: AddressState): Promise<void> {
    state.settleQueriesLeft--;
    const previous = state.lastReading;
    const level = await this.queryAndNotify(address, state);
    if (level !== undefined && level === previous) {
      // Stable across two consecutive readings — the fade (if any) is done.
      this.log.debug(`addr=${address} settled at level=${level}`);
      state.active = false;
      return;
    }
    this.log.debug(`addr=${address} settle reading=${level} (prev=${previous}), ${state.settleQueriesLeft} left`);
    this.scheduleSettle(address, state);
  }

  private async queryAndNotify(address: number, state: AddressState): Promise<number | undefined> {
    const level = await this.gateway.queryLevel(address);
    if (level === undefined) {
      state.lastReading = undefined;
      return undefined;
    }
    state.lastReading = level;
    if (level !== state.lastNotified) {
      this.log.debug(`addr=${address} level ${state.lastNotified ?? '?'} -> ${level} (notifying)`);
      state.lastNotified = level;
      this.notify(address, level);
    }
    return level;
  }

  private notify(address: number, level: number): void {
    for (const listener of this.listeners) {
      try {
        listener(address, level);
      } catch (err) {
        this.log.debug(`listener failed: ${err instanceof Error ? err.message : err}`);
      }
    }
  }

  /** One fallback sweep: re-query every device not already mid-cycle. */
  private async pollAll(): Promise<void> {
    if (this.pollRunning) {
      return; // A slow sweep outlasted the interval — skip this tick.
    }
    this.pollRunning = true;
    this.log.debug(`fallback poll sweep over ${this.devices.length} device(s)`);
    try {
      for (const device of this.devices) {
        if (this.stopped) {
          return;
        }
        const state = this.stateFor(device.address);
        if (state.active || state.debounceTimer) {
          this.log.debug(`addr=${device.address} poll skipped (event path active)`);
          continue; // The event path is already on it.
        }
        await this.queryAndNotify(device.address, state);
        await new Promise((resolve) => setTimeout(resolve, this.pollGapMs));
      }
    } finally {
      this.pollRunning = false;
    }
  }

  private stateFor(address: number): AddressState {
    let state = this.states.get(address);
    if (!state) {
      state = { settleQueriesLeft: 0, active: false };
      this.states.set(address, state);
    }
    return state;
  }
}
