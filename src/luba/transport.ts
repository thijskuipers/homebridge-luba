/**
 * LUBA transport: turns the raw byte stream from a `SerialLink` into LUBA
 * frames, sends command frames, and correlates request -> response.
 *
 * All operations are serialized through an internal queue: only one frame is
 * in flight at a time, and a `request` blocks the queue until its matching
 * response arrives (or it times out). This lets higher layers issue queries
 * without having to track per-frame IDs themselves.
 *
 * Every operation is tagged with a monotonic sequence number (`#N`) and timed,
 * so debug logs let you follow a single request from enqueue → write → matched
 * response (or timeout) and spot queue-ordering / latency issues.
 */
import { SerialLink } from './link.js';
import { encode, FrameDecoder, LubaFrame } from './frame.js';
import { hex, Logger, NO_OP_LOGGER } from '../logging.js';

export type FrameMatcher = (frame: LubaFrame) => boolean;

export const DEFAULT_REQUEST_TIMEOUT_MS = 1000;

interface Waiter {
  id: number;
  startedAt: number;
  matcher: FrameMatcher;
  resolve: (frame: LubaFrame) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/** One-line description of a frame for logs: `cmd=0x.. data=[hex]`. */
function describe(command: number, data: readonly number[]): string {
  return `cmd=0x${command.toString(16)} data=[${hex(data)}]`;
}

export class LubaTransport {
  private readonly decoder: FrameDecoder;
  private readonly waiters = new Set<Waiter>();
  private readonly frameListeners: ((frame: LubaFrame) => void)[] = [];
  private tail: Promise<void> = Promise.resolve();
  private seq = 0;

  constructor(
    private readonly link: SerialLink,
    private readonly log: Logger = NO_OP_LOGGER,
  ) {
    this.decoder = new FrameDecoder(
      (frame) => this.dispatch(frame),
      (message) => this.log.debug(`decode error: ${message}`),
    );
    this.link.onData((chunk) => this.decoder.push(chunk));
  }

  /** Observe every inbound frame (e.g. for logging). */
  onFrame(listener: (frame: LubaFrame) => void): void {
    this.frameListeners.push(listener);
  }

  /** Fire-and-forget: send a command frame, resolving once written. */
  send(command: number, data: readonly number[] = []): Promise<void> {
    const id = ++this.seq;
    this.log.debug(`#${id} send (fire-and-forget) ${describe(command, data)}`);
    return this.enqueue(() => this.link.write(encode(command, data)));
  }

  /**
   * Send a command frame and resolve with the first inbound frame matching
   * `matcher`. Rejects on timeout. Serialized with all other operations.
   */
  request(
    command: number,
    data: readonly number[],
    matcher: FrameMatcher,
    timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS,
  ): Promise<LubaFrame> {
    const id = ++this.seq;
    this.log.debug(`#${id} request ${describe(command, data)} timeout=${timeoutMs}ms (enqueued)`);
    return this.enqueue(
      () =>
        new Promise<LubaFrame>((resolve, reject) => {
          const startedAt = Date.now();
          const waiter: Waiter = {
            id,
            startedAt,
            matcher,
            resolve,
            reject,
            timer: setTimeout(() => {
              this.waiters.delete(waiter);
              this.log.debug(`#${id} timed out after ${Date.now() - startedAt}ms`);
              reject(new Error('LUBA request timed out'));
            }, timeoutMs),
          };
          this.waiters.add(waiter);
          this.log.debug(`#${id} written, awaiting response (waiters=${this.waiters.size})`);
          this.link.write(encode(command, data)).catch((err) => {
            clearTimeout(waiter.timer);
            this.waiters.delete(waiter);
            this.log.debug(`#${id} write failed: ${err instanceof Error ? err.message : err}`);
            reject(err instanceof Error ? err : new Error(String(err)));
          });
        }),
    );
  }

  private dispatch(frame: LubaFrame): void {
    for (const waiter of this.waiters) {
      if (waiter.matcher(frame)) {
        clearTimeout(waiter.timer);
        this.waiters.delete(waiter);
        this.log.debug(
          `#${waiter.id} matched after ${Date.now() - waiter.startedAt}ms -> ` +
            `${describe(frame.command, frame.data)}`,
        );
        waiter.resolve(frame);
        this.notifyListeners(frame);
        return;
      }
    }
    // No pending request claimed it — an unsolicited frame (e.g. a bus EVENT
    // MESSAGE) consumed only by the frame listeners.
    this.log.debug(
      `rx unsolicited ${describe(frame.command, frame.data)} ` +
        `(waiters=${this.waiters.size} listeners=${this.frameListeners.length})`,
    );
    this.notifyListeners(frame);
  }

  private notifyListeners(frame: LubaFrame): void {
    for (const listener of this.frameListeners) {
      listener(frame);
    }
  }

  /** Serialize a task after any previously queued task (success or failure). */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
