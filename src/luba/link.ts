/**
 * Serial link abstraction. The rest of the stack depends only on `SerialLink`,
 * so the protocol/transport logic can be exercised with a fake implementation
 * (see test/fakeLink.ts) without any hardware.
 */
import { SerialPort } from 'serialport';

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

export interface SerialPortLinkOptions {
  path: string;
  baudRate?: number;
}

/** A `SerialLink` backed by node-serialport. */
export class SerialPortLink implements SerialLink {
  private port?: SerialPort;
  private readonly dataListeners: ((chunk: Buffer) => void)[] = [];
  private readonly errorListeners: ((error: Error) => void)[] = [];

  constructor(private readonly options: SerialPortLinkOptions) {}

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      const port = new SerialPort(
        {
          path: this.options.path,
          baudRate: this.options.baudRate ?? DEFAULT_BAUD_RATE,
          autoOpen: false,
        },
        (err) => {
          // Construction-time validation errors surface here.
          if (err) {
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
        for (const listener of this.errorListeners) {
          listener(err);
        }
      });

      port.open((err) => {
        if (err) {
          reject(err);
          return;
        }
        this.port = port;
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
