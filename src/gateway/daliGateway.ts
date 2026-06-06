/**
 * DaliGateway — the adapter that joins the two protocols. Each operation
 * encodes a DALI frame (dali/codec) and ships it over the LUBA transport
 * wrapped in an ADD 16-BIT DALI FRAME TO TX BUFFER command. Also owns bus
 * discovery (device type + level range) and produces per-address control handles.
 */
import { LubaCommand } from '../luba/commands.js';
import { LubaFrame } from '../luba/frame.js';
import { LubaTransport } from '../luba/transport.js';
import { encodeCommand, encodeDapc } from '../dali/codec.js';
import {
  DaliDeviceType,
  DaliOpcode,
  LEVEL_MASK,
  MAX_SHORT_ADDRESS,
  MIN_SHORT_ADDRESS,
} from '../dali/commands.js';
import { DaliControl, DiscoveredDevice, LevelRange } from './daliDevice.js';

/** Fallback level range when a device doesn't answer MIN/MAX LEVEL queries. */
const DEFAULT_LEVEL_RANGE: LevelRange = { min: 1, max: 254 };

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
 * True when a frame is the LUBA EVENT MESSAGE that carries the answer to a sent
 * DALI frame (event type 1). Assumes the device's default event filter (Tick +
 * Line present), so the status byte is at data index 3 and event data begins at
 * index 4 (matches the LUBADevKit demos). Shared by the request matcher and the
 * parser so both agree on what counts as an answer.
 */
export function isDaliAnswer(frame: LubaFrame): boolean {
  return (
    frame.command === LubaCommand.EventMessage &&
    frame.data.length >= 4 &&
    ((frame.data[3] >> 6) & 0x03) === 1
  );
}

/** Classify a DALI answer frame. Non-answer frames return `{ kind: 'other' }`. */
export function parseDaliAnswer(frame: LubaFrame): DaliAnswer {
  if (!isDaliAnswer(frame)) {
    return { kind: 'other' };
  }
  const eventInfo = frame.data[3] & 0x3f;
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

  /** Query a device's DALI device type. Unknown / no answer -> DaliDeviceType.Unknown. */
  async queryDeviceType(address: number): Promise<DaliDeviceType> {
    try {
      const answer = await this.queryCommand(address, DaliOpcode.QueryDeviceType);
      if (answer.kind === 'value' && answer.value !== undefined && answer.value !== LEVEL_MASK) {
        return answer.value as DaliDeviceType;
      }
      return DaliDeviceType.Unknown;
    } catch {
      return DaliDeviceType.Unknown;
    }
  }

  /** Query a device's configured MIN LEVEL, or a default when it doesn't answer. */
  queryMinLevel(address: number): Promise<number> {
    return this.queryLevelValue(address, DaliOpcode.QueryMinLevel, DEFAULT_LEVEL_RANGE.min);
  }

  /** Query a device's configured MAX LEVEL, or a default when it doesn't answer. */
  queryMaxLevel(address: number): Promise<number> {
    return this.queryLevelValue(address, DaliOpcode.QueryMaxLevel, DEFAULT_LEVEL_RANGE.max);
  }

  /**
   * Discover commissioned control gear by querying CONTROL GEAR PRESENT across
   * every short address. For each present device also reads its device type and
   * (for dimmable types) its MIN/MAX level. Returns devices in ascending order.
   */
  async discover(): Promise<DiscoveredDevice[]> {
    const devices: DiscoveredDevice[] = [];
    for (let address = MIN_SHORT_ADDRESS; address <= MAX_SHORT_ADDRESS; address++) {
      try {
        const answer = await this.queryCommand(
          address,
          DaliOpcode.QueryControlGearPresent,
          DISCOVERY_TIMEOUT_MS,
        );
        if (answer.kind !== 'value' && answer.kind !== 'yes') {
          continue;
        }
      } catch {
        continue; // No answer within the timeout -> address is not populated.
      }

      const deviceType = await this.queryDeviceType(address);
      const levelRange =
        deviceType === DaliDeviceType.Switching
          ? { ...DEFAULT_LEVEL_RANGE }
          : { min: await this.queryMinLevel(address), max: await this.queryMaxLevel(address) };
      devices.push({ address, deviceType, levelRange });
    }
    return devices;
  }

  /** A control handle scoped to one short address (the accessory's only dependency). */
  getControl(address: number): DaliControl {
    return {
      address,
      setOn: (on: boolean): Promise<void> => (on ? this.on(address) : this.off(address)),
      setLevel: (level: number): Promise<void> => this.setLevel(address, level),
      getLevel: (): Promise<number | undefined> => this.queryLevel(address),
    };
  }

  private async queryLevelValue(
    address: number,
    opcode: DaliOpcode,
    fallback: number,
  ): Promise<number> {
    try {
      const answer = await this.queryCommand(address, opcode);
      if (answer.kind === 'value' && answer.value !== undefined && answer.value !== LEVEL_MASK) {
        return answer.value;
      }
      return fallback;
    } catch {
      return fallback;
    }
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
      isDaliAnswer,
      timeoutMs,
    );
    return parseDaliAnswer(frame);
  }
}
