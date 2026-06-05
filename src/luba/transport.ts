/**
 * LUBA transport: turns the raw byte stream from a `SerialLink` into LUBA
 * frames, sends command frames, and correlates request -> response.
 *
 * All operations are serialized through an internal queue: only one frame is
 * in flight at a time, and a `request` blocks the queue until its matching
 * response arrives (or it times out). This lets higher layers issue queries
 * without having to track per-frame IDs themselves.
 */
import { SerialLink } from './link.js';
import { encode, FrameDecoder, LubaFrame } from './frame.js';

export type FrameMatcher = (frame: LubaFrame) => boolean;

export const DEFAULT_REQUEST_TIMEOUT_MS = 1000;

interface Waiter {
  matcher: FrameMatcher;
  resolve: (frame: LubaFrame) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export class LubaTransport {
  private readonly decoder: FrameDecoder;
  private readonly waiters = new Set<Waiter>();
  private readonly frameListeners: ((frame: LubaFrame) => void)[] = [];
  private tail: Promise<void> = Promise.resolve();

  constructor(
    private readonly link: SerialLink,
    private readonly onDecodeError?: (message: string) => void,
  ) {
    this.decoder = new FrameDecoder(
      (frame) => this.dispatch(frame),
      (message) => this.onDecodeError?.(message),
    );
    this.link.onData((chunk) => this.decoder.push(chunk));
  }

  /** Observe every inbound frame (e.g. for logging). */
  onFrame(listener: (frame: LubaFrame) => void): void {
    this.frameListeners.push(listener);
  }

  /** Fire-and-forget: send a command frame, resolving once written. */
  send(command: number, data: readonly number[] = []): Promise<void> {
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
    return this.enqueue(
      () =>
        new Promise<LubaFrame>((resolve, reject) => {
          const waiter: Waiter = {
            matcher,
            resolve,
            reject,
            timer: setTimeout(() => {
              this.waiters.delete(waiter);
              reject(new Error('LUBA request timed out'));
            }, timeoutMs),
          };
          this.waiters.add(waiter);
          this.link.write(encode(command, data)).catch((err) => {
            clearTimeout(waiter.timer);
            this.waiters.delete(waiter);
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
        waiter.resolve(frame);
        break;
      }
    }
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
