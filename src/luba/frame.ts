/**
 * Pure (de)serialization of LUBA frames. No I/O.
 *
 * Frame layout (LUBA Protocol §1.1.2):
 *   [SYNC 'Y' (0x59)] [CMD] [LEN] [DATA...] [CHECKSUM]
 * where CHECKSUM = CMD xor LEN xor DATA[0] xor ... xor DATA[LEN-1]
 * (the SYNC byte and the checksum itself are not included in the XOR).
 */

export const SYNC = 0x59; // ASCII 'Y'

export interface LubaFrame {
  command: number;
  data: number[];
}

/** XOR checksum over command, length and data bytes. */
export function checksum(command: number, data: readonly number[]): number {
  let sum = command ^ (data.length & 0xff);
  for (const b of data) {
    sum ^= b & 0xff;
  }
  return sum & 0xff;
}

/** Encode a command + data into a complete on-the-wire LUBA frame. */
export function encode(command: number, data: readonly number[] = []): Buffer {
  const length = data.length & 0xff;
  const bytes = [SYNC, command & 0xff, length, ...data.map((b) => b & 0xff)];
  bytes.push(checksum(command, data));
  return Buffer.from(bytes);
}

type DecoderState = 'sync' | 'command' | 'length' | 'data' | 'checksum';

/**
 * Streaming decoder. Feed raw bytes as they arrive; each fully-formed, valid
 * frame is delivered to the `onFrame` callback. Malformed frames (bad sync or
 * bad checksum) are reported via `onError` (when supplied) and the decoder
 * resynchronizes rather than throwing — keeping the host process alive.
 */
export class FrameDecoder {
  private state: DecoderState = 'sync';
  private command = 0;
  private length = 0;
  private data: number[] = [];

  constructor(
    private readonly onFrame: (frame: LubaFrame) => void,
    private readonly onError?: (message: string) => void,
  ) {}

  push(chunk: Buffer | number[]): void {
    for (const byte of chunk) {
      this.pushByte(byte & 0xff);
    }
  }

  private reset(): void {
    this.state = 'sync';
    this.command = 0;
    this.length = 0;
    this.data = [];
  }

  private pushByte(byte: number): void {
    switch (this.state) {
      case 'sync':
        if (byte === SYNC) {
          this.state = 'command';
        } else {
          this.onError?.(`Unexpected byte while waiting for SYNC: 0x${byte.toString(16)}`);
        }
        break;
      case 'command':
        this.command = byte;
        this.state = 'length';
        break;
      case 'length':
        this.length = byte;
        this.data = [];
        this.state = this.length > 0 ? 'data' : 'checksum';
        break;
      case 'data':
        this.data.push(byte);
        if (this.data.length >= this.length) {
          this.state = 'checksum';
        }
        break;
      case 'checksum': {
        const expected = checksum(this.command, this.data);
        if (byte === expected) {
          this.onFrame({ command: this.command, data: this.data });
        } else {
          this.onError?.(
            `Invalid checksum: got 0x${byte.toString(16)}, expected 0x${expected.toString(16)}`,
          );
        }
        this.reset();
        break;
      }
    }
  }
}
