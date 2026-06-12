import { SerialLink } from '../src/luba/link.js';
import { encode, FrameDecoder, LubaFrame } from '../src/luba/frame.js';

/**
 * In-memory SerialLink for tests. Captures everything written and lets a test
 * install a `responder` that reacts to each written LUBA frame by emitting
 * inbound bytes (simulating the DALI-2 USB device).
 */
export class FakeLink implements SerialLink {
  readonly writes: Buffer[] = [];
  responder?: (frame: LubaFrame) => void;
  /** Number of initial open() calls that should fail before succeeding. */
  openFailures = 0;
  /** Error message used for simulated open failures. */
  openFailMessage = 'Resource temporarily unavailable Cannot lock port';
  openAttempts = 0;
  private readonly dataListeners: ((chunk: Buffer) => void)[] = [];
  private readonly errorListeners: ((error: Error) => void)[] = [];

  async open(): Promise<void> {
    this.openAttempts++;
    if (this.openAttempts <= this.openFailures) {
      throw new Error(this.openFailMessage);
    }
  }
  async close(): Promise<void> {}

  async write(data: Buffer): Promise<void> {
    this.writes.push(data);
    if (this.responder) {
      this.responder(decodeOne(data));
    }
  }

  onData(listener: (chunk: Buffer) => void): void {
    this.dataListeners.push(listener);
  }

  onError(listener: (error: Error) => void): void {
    this.errorListeners.push(listener);
  }

  /** Emit raw inbound bytes to the transport. */
  emit(chunk: Buffer): void {
    for (const listener of this.dataListeners) {
      listener(chunk);
    }
  }

  /** The most recently written frame, decoded. */
  lastWrite(): LubaFrame {
    return decodeOne(this.writes[this.writes.length - 1]);
  }
}

/** Decode a single complete frame from a buffer. */
export function decodeOne(buffer: Buffer): LubaFrame {
  let result: LubaFrame | undefined;
  const decoder = new FrameDecoder((frame) => {
    result = frame;
  });
  decoder.push(buffer);
  if (!result) {
    throw new Error('Buffer did not contain a complete frame');
  }
  return result;
}

/** Build a LUBA EVENT MESSAGE carrying an 8-bit DALI answer value. */
export function answerEvent(value: number): Buffer {
  // [tick, tick, line, status=0x48 (type 1, info 8), id, value]
  return encode(49, [0, 0, 0, 0x48, 1, value & 0xff]);
}

/** Build a LUBA EVENT MESSAGE representing "answer: NO" (no device). */
export function noAnswerEvent(): Buffer {
  // status 0x40 = event type 1, info 0
  return encode(49, [0, 0, 0, 0x40, 1]);
}

/**
 * Build a LUBA EVENT MESSAGE for a 16-bit DALI forward frame observed on the
 * bus (event type 2, info 16 = received bit count), as sent by another
 * controller.
 */
export function receivedFrameEvent(addressByte: number, dataByte: number): Buffer {
  // status 0x90 = event type 2, info 16
  return encode(49, [0, 0, 0, 0x90, addressByte, dataByte]);
}
