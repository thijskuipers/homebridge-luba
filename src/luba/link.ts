/**
 * Serial link abstraction. The rest of the stack depends only on `SerialLink`,
 * so the protocol/transport logic can be exercised with a fake implementation
 * (see test/fakeLink.ts) without any hardware.
 */
import { SerialPort } from 'serialport';

import { Logger, NO_OP_LOGGER } from '../logging.js';

export interface SerialLink {
  /** Open the underlying port. Rejects if it cannot be opened. */
  open(): Promise<void>;
  /** Write raw bytes to the wire. */
  write(data: Buffer): Promise<void>;
  /** Close the port. Safe to call when already closed. */
  close(): Promise<void>;
  /** Register a listener for inbound raw bytes. */
  onData(listener: (chunk: Buffer) => void): void;
  /** Register a listener for asynchronous link errors. */
  onError(listener: (error: Error) => void): void;
}

/** Default transfer rate for the DALI-2 USB (LUBA Protocol §1.1.1). */
export const DEFAULT_BAUD_RATE = 38400;

/**
 * Whether a failed `open()` is worth retrying. Transient cases include the port
 * still being locked by a previous process (e.g. during a Homebridge restart or
 * when switching to a child bridge) or the USB device still settling. Permission
 * and missing-device errors are NOT transient — retrying won't help.
 */
export function isTransientOpenError(message: string): boolean {
  return /temporarily unavailable|cannot lock|EAGAIN|resource busy|EBUSY|port is busy|in use/i.test(
    message,
  );
}

export interface OpenRetryOptions {
  attempts?: number;
  delayMs?: number;
  isTransient?: (message: string) => boolean;
  onRetry?: (message: string, attempt: number, attempts: number) => void;
  /** Injectable delay, for tests. */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Open a `SerialLink`, retrying transient failures (e.g. a port still locked by
 * a restarting instance). Non-transient errors (permission denied, no such
 * device) are thrown immediately so callers can surface them. Throws the last
 * error if all attempts are exhausted.
 */
export async function openWithRetry(link: SerialLink, opts: OpenRetryOptions = {}): Promise<void> {
  const attempts = opts.attempts ?? 5;
  const delayMs = opts.delayMs ?? 1500;
  const isTransient = opts.isTransient ?? isTransientOpenError;
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));

  for (let attempt = 1; ; attempt++) {
    try {
      await link.open();
      return;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (attempt >= attempts || !isTransient(message)) {
        throw err;
      }
      opts.onRetry?.(message, attempt, attempts);
      await sleep(delayMs);
    }
  }
}

export interface SerialPortLinkOptions {
  path: string;
  baudRate?: number;
  /** Optional debug logger for port lifecycle events (open/close/error). */
  log?: Logger;
}

/** A `SerialLink` backed by node-serialport. */
export class SerialPortLink implements SerialLink {
  private port?: SerialPort;
  private readonly dataListeners: ((chunk: Buffer) => void)[] = [];
  private readonly errorListeners: ((error: Error) => void)[] = [];
  private readonly log: Logger;

  constructor(private readonly options: SerialPortLinkOptions) {
    this.log = options.log ?? NO_OP_LOGGER;
  }

  open(): Promise<void> {
    const baudRate = this.options.baudRate ?? DEFAULT_BAUD_RATE;
    this.log.debug(`opening ${this.options.path} @ ${baudRate} baud`);
    return new Promise((resolve, reject) => {
      const port = new SerialPort(
        {
          path: this.options.path,
          baudRate,
          autoOpen: false,
        },
        (err) => {
          // Construction-time validation errors surface here.
          if (err) {
            this.log.debug(`port construction failed: ${err.message}`);
            reject(err);
          }
        },
      );

      port.on('data', (chunk: Buffer) => {
        for (const listener of this.dataListeners) {
          listener(chunk);
        }
      });
      // Never let an asynchronous serial error become an unhandled exception.
      port.on('error', (err: Error) => {
        this.log.debug(`port error: ${err.message}`);
        for (const listener of this.errorListeners) {
          listener(err);
        }
      });

      port.open((err) => {
        if (err) {
          this.log.debug(`open failed: ${err.message}`);
          reject(err);
          return;
        }
        this.port = port;
        this.log.debug(`open succeeded on ${this.options.path}`);
        resolve();
      });
    });
  }

  write(data: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.port || !this.port.isOpen) {
        reject(new Error('Serial port is not open'));
        return;
      }
      this.port.write(data, (err) => {
        if (err) {
          reject(err);
          return;
        }
        this.port!.drain((drainErr) => (drainErr ? reject(drainErr) : resolve()));
      });
    });
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.port || !this.port.isOpen) {
        resolve();
        return;
      }
      this.log.debug(`closing ${this.options.path}`);
      this.port.close(() => resolve());
    });
  }

  onData(listener: (chunk: Buffer) => void): void {
    this.dataListeners.push(listener);
  }

  onError(listener: (error: Error) => void): void {
    this.errorListeners.push(listener);
  }
}

/**
 * Best-effort auto-detection of a Lunatone DALI-2 USB serial port. The device
 * does not publish a documented VID/PID, so we match on the manufacturer /
 * product strings exposed by the OS. Returns the matching port path, or
 * undefined when none is found (callers should fall back to manual config).
 */
export async function autodetectPort(): Promise<string | undefined> {
  const ports = await SerialPort.list();
  const match = ports.find((p) => {
    if ((p.vendorId ?? '').toLowerCase() === LUNATONE_VENDOR_ID) {
      return true;
    }
    const haystack = `${p.manufacturer ?? ''} ${p.pnpId ?? ''}`.toLowerCase();
    return haystack.includes('lunatone') || haystack.includes('dali');
  });
  return match?.path;
}

/** USB vendor ID reported by the Lunatone DALI-2 USB (observed on hardware). */
const LUNATONE_VENDOR_ID = '17b5';
