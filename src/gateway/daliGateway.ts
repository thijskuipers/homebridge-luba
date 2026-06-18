/**
 * DaliGateway — the adapter that joins the two protocols. Each operation
 * encodes a DALI frame (dali/codec) and ships it over the LUBA transport
 * wrapped in an ADD 16-BIT DALI FRAME TO TX BUFFER command. Also owns bus
 * discovery (device type + level range) and produces per-address control handles.
 */
import { LubaCommand } from '../luba/commands.js';
import { LubaTransport } from '../luba/transport.js';
import {
  encodeCommand,
  encodeDapc,
  encodeGroupCommand,
  encodeGroupDapc,
  encodeSpecialCommand,
} from '../dali/codec.js';
import {
  DaliDeviceType,
  DaliOpcode,
  DaliSpecialCommand,
  LEVEL_MASK,
  MAX_DEVICE_TYPE_QUERIES,
  MAX_SHORT_ADDRESS,
  MB0_FIRMWARE_LENGTH,
  MB0_FIRMWARE_OFFSET,
  MB0_GTIN_LENGTH,
  MB0_GTIN_OFFSET,
  MB0_HARDWARE_LENGTH,
  MB0_HARDWARE_OFFSET,
  MB0_SERIAL_LENGTH,
  MB0_SERIAL_OFFSET,
  MEMORY_BANK_0,
  MEMORY_UNIMPLEMENTED,
  MIN_SHORT_ADDRESS,
  MULTIPLE_DEVICE_TYPES,
  NO_MORE_DEVICE_TYPES,
} from '../dali/commands.js';
import { DaliControl, DeviceIdentity, DiscoveredDevice, LevelRange } from './daliDevice.js';
import { DaliGroupControl } from './daliGroup.js';
import { DaliAnswer, isDaliAnswer, parseDaliAnswer } from './eventMessage.js';
import { Logger, NO_OP_LOGGER } from '../logging.js';

export { isDaliAnswer, parseDaliAnswer } from './eventMessage.js';
export type { DaliAnswer } from './eventMessage.js';

/** Fallback level range when a device doesn't answer MIN/MAX LEVEL queries. */
const DEFAULT_LEVEL_RANGE: LevelRange = { min: 1, max: 254 };

/** DALI line index — always 0 for the DALI-2 USB (single line). */
const LINE = 0;

/** Mode byte (LUBA §2.1.2): bit 6 = wait for response, bits 0-2 = priority. */
const MODE_SEND = 0x01; // priority 1, no response
const MODE_QUERY = 0x41; // wait for response, priority 1

/** Per-address presence-query timeout during discovery (ms). */
const DISCOVERY_TIMEOUT_MS = 150;

/** Width of one QUERY GROUPS answer (groups 0-7 / 8-15 each cover 8 groups). */
const GROUPS_PER_QUERY = 8;

/**
 * The contiguous span of memory bank 0 holding the identity fields: from the GTIN
 * offset through the end of the hardware version. Read in one DTR0-incrementing walk.
 */
const MB0_IDENTITY_START = MB0_GTIN_OFFSET;
const MB0_IDENTITY_END = MB0_HARDWARE_OFFSET + MB0_HARDWARE_LENGTH; // exclusive
const MB0_IDENTITY_LENGTH = MB0_IDENTITY_END - MB0_IDENTITY_START;

/** Parse big-endian bytes as a decimal string, or undefined if all unimplemented. */
function parseBigEndianNumber(bytes: number[]): string | undefined {
  if (bytes.every((b) => b === MEMORY_UNIMPLEMENTED)) {
    return undefined;
  }
  let value = 0n;
  for (const b of bytes) {
    value = (value << 8n) | BigInt(b & 0xff);
  }
  return value.toString();
}

/** Parse a [major, minor] pair as "major.minor", or undefined if all unimplemented. */
function parseVersion(bytes: number[]): string | undefined {
  if (bytes.every((b) => b === MEMORY_UNIMPLEMENTED)) {
    return undefined;
  }
  return `${bytes[0]}.${bytes[1]}`;
}

/** Build a DeviceIdentity from the bank-0 identity span (starting at MB0_IDENTITY_START). */
function parseBank0Identity(bytes: number[]): DeviceIdentity | undefined {
  const field = (offset: number, length: number): number[] =>
    bytes.slice(offset - MB0_IDENTITY_START, offset - MB0_IDENTITY_START + length);
  const identity: DeviceIdentity = {};
  const gtin = parseBigEndianNumber(field(MB0_GTIN_OFFSET, MB0_GTIN_LENGTH));
  if (gtin !== undefined) {
    identity.gtin = gtin;
  }
  const serialNumber = parseBigEndianNumber(field(MB0_SERIAL_OFFSET, MB0_SERIAL_LENGTH));
  if (serialNumber !== undefined) {
    identity.serialNumber = serialNumber;
  }
  const firmwareVersion = parseVersion(field(MB0_FIRMWARE_OFFSET, MB0_FIRMWARE_LENGTH));
  if (firmwareVersion !== undefined) {
    identity.firmwareVersion = firmwareVersion;
  }
  const hardwareVersion = parseVersion(field(MB0_HARDWARE_OFFSET, MB0_HARDWARE_LENGTH));
  if (hardwareVersion !== undefined) {
    identity.hardwareVersion = hardwareVersion;
  }
  return Object.keys(identity).length > 0 ? identity : undefined;
}

export class DaliGateway {
  constructor(
    private readonly transport: LubaTransport,
    private readonly log: Logger = NO_OP_LOGGER,
  ) {}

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
    this.log.debug(`addr=${address} setLevel ${level}`);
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
   * Query all DALI device types a device implements. A single-type device answers
   * QUERY DEVICE TYPE with its type; a multi-type device answers
   * {@link MULTIPLE_DEVICE_TYPES} and the set is enumerated via QUERY NEXT DEVICE
   * TYPE until {@link NO_MORE_DEVICE_TYPES}. No answer / no device type -> `[]`.
   */
  async queryDeviceTypes(address: number): Promise<DaliDeviceType[]> {
    const first = await this.queryDeviceTypeValue(address, DaliOpcode.QueryDeviceType);
    if (first === undefined || first === NO_MORE_DEVICE_TYPES) {
      return [];
    }
    if (first !== MULTIPLE_DEVICE_TYPES) {
      return [first as DaliDeviceType];
    }

    const types: DaliDeviceType[] = [];
    for (let i = 0; i < MAX_DEVICE_TYPE_QUERIES; i++) {
      const next = await this.queryDeviceTypeValue(address, DaliOpcode.QueryNextDeviceType);
      if (next === undefined || next === NO_MORE_DEVICE_TYPES) {
        break;
      }
      types.push(next as DaliDeviceType);
    }
    return types;
  }

  /** One device-type query: returns the raw answer value, or undefined on no answer. */
  private async queryDeviceTypeValue(
    address: number,
    opcode: DaliOpcode,
  ): Promise<number | undefined> {
    try {
      const answer = await this.queryCommand(address, opcode);
      return answer.kind === 'value' ? answer.value : undefined;
    } catch {
      return undefined;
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
   * Query a device's group membership as a 16-bit bitmask (bit N = member of
   * group N). Unlike level queries, 0xff is a valid answer here ("member of all
   * eight groups"), so the raw value is used. A half that doesn't answer
   * contributes no memberships.
   */
  async queryGroups(address: number): Promise<number> {
    const low = await this.queryGroupsHalf(address, DaliOpcode.QueryGroups0To7);
    const high = await this.queryGroupsHalf(address, DaliOpcode.QueryGroups8To15);
    return low | (high << GROUPS_PER_QUERY);
  }

  private async queryGroupsHalf(address: number, opcode: DaliOpcode): Promise<number> {
    try {
      const answer = await this.queryCommand(address, opcode);
      return answer.kind === 'value' && answer.value !== undefined ? answer.value : 0;
    } catch {
      return 0;
    }
  }

  /**
   * Read a device's identity (GTIN, serial, firmware/hardware version) from DALI
   * memory bank 0. Pure DALI: loads DTR1 = bank 0 and DTR0 = the start offset, then
   * walks the identity span with READ MEMORY LOCATION (the gear auto-increments
   * DTR0). Returns undefined — never throws — when the gear doesn't implement bank 0
   * or stops answering mid-walk, so discovery degrades gracefully.
   */
  async queryIdentity(address: number): Promise<DeviceIdentity | undefined> {
    try {
      const bytes = await this.readMemoryBank0(address, MB0_IDENTITY_START, MB0_IDENTITY_LENGTH);
      if (bytes.length < MB0_IDENTITY_LENGTH) {
        this.log.debug(`addr=${address} memory bank 0 unreadable (${bytes.length} byte(s))`);
        return undefined;
      }
      const identity = parseBank0Identity(bytes);
      this.log.debug(`addr=${address} identity ${identity ? JSON.stringify(identity) : 'none'}`);
      return identity;
    } catch (err) {
      this.log.debug(
        `addr=${address} identity read failed: ${err instanceof Error ? err.message : err}`,
      );
      return undefined;
    }
  }

  /**
   * Read `count` consecutive bytes of memory bank 0 starting at `firstOffset`,
   * returning what was read (stops early if the device stops answering).
   */
  private async readMemoryBank0(
    address: number,
    firstOffset: number,
    count: number,
  ): Promise<number[]> {
    await this.setDtr(DaliSpecialCommand.Dtr1, MEMORY_BANK_0);
    await this.setDtr(DaliSpecialCommand.Dtr0, firstOffset);
    const bytes: number[] = [];
    for (let i = 0; i < count; i++) {
      const value = await this.readMemoryLocation(address);
      if (value === undefined) {
        break;
      }
      bytes.push(value);
    }
    return bytes;
  }

  /**
   * READ MEMORY LOCATION: read the byte at the device's current DTR0 location of the
   * selected bank (the gear then auto-increments DTR0). Returns the raw byte — 0xff
   * is a valid value here, not a sentinel — or undefined when the device doesn't
   * answer.
   */
  private async readMemoryLocation(address: number): Promise<number | undefined> {
    try {
      const answer = await this.queryCommand(address, DaliOpcode.ReadMemoryLocation);
      return answer.kind === 'value' ? answer.value : undefined;
    } catch {
      return undefined;
    }
  }

  /** Load a Data Transfer Register (special command, fire-and-forget). */
  private setDtr(register: DaliSpecialCommand, value: number): Promise<void> {
    const [addrByte, dataByte] = encodeSpecialCommand(register, value);
    return this.transport.send(LubaCommand.Add16BitDaliFrameToTxBuffer, [
      LINE,
      MODE_SEND,
      addrByte,
      dataByte,
    ]);
  }

  /**
   * Discover commissioned control gear by querying CONTROL GEAR PRESENT across
   * every short address. For each present device also reads its device type,
   * (for dimmable types) its MIN/MAX level, its group membership, and — unless
   * `readIdentity` is disabled — its memory-bank-0 identity. Returns devices in
   * ascending order.
   */
  async discover({ readIdentity = true }: { readIdentity?: boolean } = {}): Promise<
    DiscoveredDevice[]
  > {
    this.log.debug(`discovery scanning short addresses ${MIN_SHORT_ADDRESS}-${MAX_SHORT_ADDRESS}`);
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

      const deviceTypes = await this.queryDeviceTypes(address);
      // Skip MIN/MAX only for purely switching gear (no dimmable type); a hybrid or
      // an unknown/empty result still gets a real level range.
      const purelySwitching =
        deviceTypes.length > 0 && deviceTypes.every((t) => t === DaliDeviceType.Switching);
      const levelRange = purelySwitching
        ? { ...DEFAULT_LEVEL_RANGE }
        : { min: await this.queryMinLevel(address), max: await this.queryMaxLevel(address) };
      const groups = await this.queryGroups(address);
      const identity = readIdentity ? await this.queryIdentity(address) : undefined;
      devices.push({ address, deviceTypes, levelRange, groups, ...(identity ? { identity } : {}) });
      this.log.debug(
        `discovered addr=${address} types=[${deviceTypes.join(',')}] ` +
          `range=${levelRange.min}-${levelRange.max} groups=0x${groups.toString(16)}`,
      );
    }
    this.log.debug(`discovery complete: ${devices.length} device(s)`);
    return devices;
  }

  /** A write-only control handle scoped to one DALI group (0-15). */
  getGroupControl(group: number): DaliGroupControl {
    return {
      group,
      setOn: (on: boolean): Promise<void> =>
        on
          ? this.groupSendCommand(group, DaliOpcode.GoToLastActiveLevel)
          : this.groupSendCommand(group, DaliOpcode.Off),
      recallMaxLevel: (): Promise<void> => this.groupSendCommand(group, DaliOpcode.RecallMaxLevel),
      recallMinLevel: (): Promise<void> => this.groupSendCommand(group, DaliOpcode.RecallMinLevel),
      onAndStepUp: (): Promise<void> => this.groupSendCommand(group, DaliOpcode.OnAndStepUp),
      setLevel: (level: number): Promise<void> => this.groupSetLevel(group, level),
    };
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
    this.log.debug(`addr=${address} command opcode=0x${opcode.toString(16)}`);
    const [addrByte, dataByte] = encodeCommand(address, opcode);
    return this.transport.send(LubaCommand.Add16BitDaliFrameToTxBuffer, [
      LINE,
      MODE_SEND,
      addrByte,
      dataByte,
    ]);
  }

  /** Direct arc power addressed to a group: set every member's level (0-254). */
  private groupSetLevel(group: number, level: number): Promise<void> {
    this.log.debug(`group=${group} setLevel ${level}`);
    const [addrByte, dataByte] = encodeGroupDapc(group, level);
    return this.transport.send(LubaCommand.Add16BitDaliFrameToTxBuffer, [
      LINE,
      MODE_SEND,
      addrByte,
      dataByte,
    ]);
  }

  private groupSendCommand(group: number, opcode: DaliOpcode): Promise<void> {
    this.log.debug(`group=${group} command opcode=0x${opcode.toString(16)}`);
    const [addrByte, dataByte] = encodeGroupCommand(group, opcode);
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
    const answer = parseDaliAnswer(frame);
    this.log.debug(
      `addr=${address} query opcode=0x${opcode.toString(16)} -> ` +
        `kind=${answer.kind}${answer.value !== undefined ? ` value=${answer.value}` : ''}`,
    );
    return answer;
  }
}
