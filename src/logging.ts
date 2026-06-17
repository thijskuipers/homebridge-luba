/**
 * Layer-neutral logging abstraction.
 *
 * The non-Homebridge layers (gateway, transport, device, link, optimistic guard)
 * must not import Homebridge's `Logging` type — that would leak a presentation
 * detail across the layer boundaries defined in CLAUDE.md. Instead they depend on
 * this minimal `Logger` interface (Dependency Inversion). Homebridge's `Logging`
 * satisfies it structurally, so `platform.ts` injects `this.log` (usually wrapped
 * with {@link scoped}) without any adapter.
 *
 * Everything here is for *debug* tracing of the asynchronous messaging paths
 * (transport request/response correlation, the bus-monitor debounce/settle state
 * machine, the optimistic slider guard), so the interface intentionally exposes
 * only `debug` — output stays silent unless Homebridge debug mode is enabled.
 */

export interface Logger {
  debug(message: string, ...params: unknown[]): void;
}

/** Null object: lets constructors default the logger so callers/tests can omit it. */
export const NO_OP_LOGGER: Logger = { debug: () => {} };

/** Wrap a logger so every message is prefixed with `[scope]`. */
export function scoped(log: Logger, scope: string): Logger {
  return {
    debug: (message: string, ...params: unknown[]): void =>
      log.debug(`[${scope}] ${message}`, ...params),
  };
}

/** Compact space-separated hex for frame/level byte arrays in log messages. */
export function hex(bytes: readonly number[]): string {
  return bytes.map((b) => (b & 0xff).toString(16).padStart(2, '0')).join(' ');
}
