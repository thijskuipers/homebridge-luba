/**
 * DaliGateway — the adapter that joins the two protocols. Each operation
 * encodes a DALI frame (dali/codec) and ships it over the LUBA transport
 * wrapped in an ADD 16-BIT DALI FRAME TO TX BUFFER command. Also owns bus
 * discovery and produces per-address `Light` handles.
 */
import { LubaCommand } from '../luba/commands.js';
import { LubaFrame } from '../luba/frame.js';
import { LubaTransport } from '../luba/transport.js';
import { encodeCommand, encodeDapc } from '../dali/codec.js';
import {
  DaliOpcode,
  LEVEL_MASK,
  MAX_LEVEL,
  MAX_SHORT_ADDRESS,
  MIN_SHORT_ADDRESS,
} from '../dali/commands.js';
import { Light } from './light.js';

/** DALI line index — always 0 for the DALI-2 USB (single line). */
const LINE = 0;

/** Mode byte (LUBA §2.1.2): bit 6 = wait for response, bits 0-2 = priority. */
const MODE_SEND = 0x01; // priority 1, no response
const MODE_QUERY = 0x41; // wait for response, priority 1

/** Per-address presence-query timeout during discovery (ms). */
const DISCOVERY_TIMEOUT_MS = 150;

export interface DaliAnswer {
  kind: 'value' | 'yes' | 'no' | 'other';
  value?: number;
}

/**
 * Parse a LUBA EVENT MESSAGE that carries the answer to a sent DALI frame.
 * Assumes the device's default event filter (Tick + Line present), so the
 * status byte is at data index 3 and event data begins at index 4
 * (matches the LUBADevKit demos).
 */
export function parseDaliAnswer(frame: LubaFrame): DaliAnswer {
  if (frame.command !== LubaCommand.EventMessage || frame.data.length < 4) {
    return { kind: 'other' };
  }
  const status = frame.data[3];
  const eventType = (status >> 6) & 0x03;
  const eventInfo = status & 0x3f;
  if (eventType !== 1) {
    return { kind: 'other' }; // not a response to a sent frame
  }
  switch (eventInfo) {
    case 0:
      return { kind: 'no' };
    case 8:
      return { kind: 'value', value: frame.data[5] };
    case 63:
      return { kind: 'yes' };
    default:
      return { kind: 'other' };
  }
}

/** Map a HomeKit brightness percentage (0-100) to a DALI level (0-254). */
export function percentToLevel(percent: number): number {
  const clamped = Math.max(0, Math.min(100, percent));
  return Math.round((clamped / 100) * MAX_LEVEL);
}

/** Map a DALI level (0-254) to a HomeKit brightness percentage (0-100). */
export function levelToPercent(level: number): number {
  const clamped = Math.max(0, Math.min(MAX_LEVEL, level));
  return Math.round((clamped / MAX_LEVEL) * 100);
}

export class DaliGateway {
  constructor(private readonly transport: LubaTransport) {}

  /** Recall the last active level (HomeKit "on"). */
  on(address: number): Promise<void> {
    return this.sendCommand(address, DaliOpcode.GoToLastActiveLevel);
  }

  /** Switch off (DALI OFF). */
  off(address: number): Promise<void> {
    return this.sendCommand(address, DaliOpcode.Off);
  }

  /** Direct arc power: set the level (0-254). */
  setLevel(address: number, level: number): Promise<void> {
    const [addrByte, dataByte] = encodeDapc(address, level);
    return this.transport.send(LubaCommand.Add16BitDaliFrameToTxBuffer, [
      LINE,
      MODE_SEND,
      addrByte,
      dataByte,
    ]);
  }

  /** Query the current arc power level, or undefined if unknown / no answer. */
  async queryLevel(address: number): Promise<number | undefined> {
    try {
      const answer = await this.queryCommand(address, DaliOpcode.QueryActualLevel);
      if (answer.kind === 'value' && answer.value !== undefined && answer.value !== LEVEL_MASK) {
        return answer.value;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Discover commissioned control gear by querying CONTROL GEAR PRESENT across
   * every short address. Returns the present addresses in ascending order.
   */
  async discover(): Promise<number[]> {
    const present: number[] = [];
    for (let address = MIN_SHORT_ADDRESS; address <= MAX_SHORT_ADDRESS; address++) {
      try {
        const answer = await this.queryCommand(
          address,
          DaliOpcode.QueryControlGearPresent,
          DISCOVERY_TIMEOUT_MS,
        );
        if (answer.kind === 'value' || answer.kind === 'yes') {
          present.push(address);
        }
      } catch {
        // No answer within the timeout -> address is not populated.
      }
    }
    return present;
  }

  /** A handle scoped to one short address (the accessory's only dependency). */
  getLight(address: number): Light {
    return {
      address,
      setOn: (on: boolean): Promise<void> => (on ? this.on(address) : this.off(address)),
      setBrightness: (percent: number): Promise<void> =>
        percent <= 0 ? this.off(address) : this.setLevel(address, percentToLevel(percent)),
      getLevel: (): Promise<number | undefined> => this.queryLevel(address),
    };
  }

  private sendCommand(address: number, opcode: DaliOpcode): Promise<void> {
    const [addrByte, dataByte] = encodeCommand(address, opcode);
    return this.transport.send(LubaCommand.Add16BitDaliFrameToTxBuffer, [
      LINE,
      MODE_SEND,
      addrByte,
      dataByte,
    ]);
  }

  private async queryCommand(
    address: number,
    opcode: DaliOpcode,
    timeoutMs?: number,
  ): Promise<DaliAnswer> {
    const [addrByte, dataByte] = encodeCommand(address, opcode);
    const frame = await this.transport.request(
      LubaCommand.Add16BitDaliFrameToTxBuffer,
      [LINE, MODE_QUERY, addrByte, dataByte],
      (f) => f.command === LubaCommand.EventMessage && ((f.data[3] >> 6) & 0x03) === 1,
      timeoutMs,
    );
    return parseDaliAnswer(frame);
  }
}
