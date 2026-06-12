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
 * Layout of a LUBA EVENT MESSAGE that answers a sent DALI frame. With the
 * device's default event filter (Tick + Line present) the status byte sits at
 * data index 3 and an 8-bit answer value (when present) at index 5 (matches the
 * LUBADevKit demos). The status byte packs an event TYPE in bits 7-6 and an
 * event INFO code in bits 5-0.
 */
const STATUS_BYTE_INDEX = 3;
const ANSWER_VALUE_INDEX = 5;
const EVENT_TYPE_SHIFT = 6; // bits 7-6
const EVENT_TYPE_MASK = 0x03;
const EVENT_INFO_MASK = 0x3f; // bits 5-0
const EVENT_TYPE_ANSWER = 1; // "response to a sent forward frame"

/** Event INFO codes (bits 5-0) carried by an answer event. */
const ANSWER_NONE = 0; // no device answered / collision
const ANSWER_WITH_VALUE = 8; // an 8-bit data value follows
const ANSWER_YES = 0x3f; // backward frame received ("yes")

/**
 * True when a frame is the LUBA EVENT MESSAGE that carries the answer to a sent
 * DALI frame (event type 1). Shared by the request matcher and the parser so
 * both agree on what counts as an answer.
 */
export function isDaliAnswer(frame: LubaFrame): boolean {
  return (
    frame.command === LubaCommand.EventMessage &&
    frame.data.length > STATUS_BYTE_INDEX &&
    ((frame.data[STATUS_BYTE_INDEX] >> EVENT_TYPE_SHIFT) & EVENT_TYPE_MASK) === EVENT_TYPE_ANSWER
  );
}

/** Classify a DALI answer frame. Non-answer frames return `{ kind: 'other' }`. */
export function parseDaliAnswer(frame: LubaFrame): DaliAnswer {
  if (!isDaliAnswer(frame)) {
    return { kind: 'other' };
  }
  const eventInfo = frame.data[STATUS_BYTE_INDEX] & EVENT_INFO_MASK;
  switch (eventInfo) {
    case ANSWER_NONE:
      return { kind: 'no' };
    case ANSWER_WITH_VALUE:
      return { kind: 'value', value: frame.data[ANSWER_VALUE_INDEX] };
    case ANSWER_YES:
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

  /** Go to the device's configured maximum level (DALI RECALL MAX LEVEL). */
  recallMaxLevel(address: number): Promise<void> {
    return this.sendCommand(address, DaliOpcode.RecallMaxLevel);
  }

  /** Go to the device's configured minimum level (DALI RECALL MIN LEVEL). */
  recallMinLevel(address: number): Promise<void> {
    return this.sendCommand(address, DaliOpcode.RecallMinLevel);
  }

  /** Switch on at min level and step up once (DALI ON AND STEP UP). */
  onAndStepUp(address: number): Promise<void> {
    return this.sendCommand(address, DaliOpcode.OnAndStepUp);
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
      recallMaxLevel: (): Promise<void> => this.recallMaxLevel(address),
      recallMinLevel: (): Promise<void> => this.recallMinLevel(address),
      onAndStepUp: (): Promise<void> => this.onAndStepUp(address),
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
