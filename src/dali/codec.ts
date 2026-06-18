/**
 * Pure encoding and decoding of 16-bit DALI forward frames. No LUBA, no I/O.
 *
 * Address byte (LUBA Protocol §2.1.2 / IEC 62386-102):
 *   Direct Arc Power (level): short address N -> 0AAAAAA0, data byte = level.
 *   Command:                  short address N -> 0AAAAAA1, data byte = opcode.
 *   Group address G:          100AAAAS
 *   Broadcast:                1111111S (and 1111110S broadcast unaddressed)
 *
 * The two bytes are returned high-byte-first ([address, dataOrLevel]); the LUBA
 * layer sends DALI data in big-endian order.
 */
import {
  MAX_GROUP_ADDRESS,
  MAX_LEVEL,
  MAX_LEVEL_AFFECTING_OPCODE,
  MAX_SHORT_ADDRESS,
  MIN_GROUP_ADDRESS,
  MIN_LEVEL,
  MIN_SHORT_ADDRESS,
} from './commands.js';

export type Dali16BitFrame = [addressByte: number, dataByte: number];

/**
 * Address byte layout: bits 7-1 hold the short address, bit 0 selects the frame
 * type (0 = direct arc power level, 1 = command).
 */
const SHORT_ADDRESS_SHIFT = 1;
const FRAME_TYPE_LEVEL = 0x00; // DAPC: bit 0 = 0
const FRAME_TYPE_COMMAND = 0x01; // command: bit 0 = 1
const BYTE_MASK = 0xff;

/**
 * Group address byte: top three bits = 100, group number (0-15) in bits 4-1,
 * bit 0 selects level vs command (same frame-type bit as short addresses).
 */
const GROUP_ADDRESS_PREFIX = 0x80; // 100xxxxx
const GROUP_ADDRESS_MASK = 0x0f; // bits 4-1 after the frame-type shift

function assertShortAddress(addr: number): void {
  if (!Number.isInteger(addr) || addr < MIN_SHORT_ADDRESS || addr > MAX_SHORT_ADDRESS) {
    throw new RangeError(`DALI short address must be ${MIN_SHORT_ADDRESS}-${MAX_SHORT_ADDRESS}, got ${addr}`);
  }
}

/** Direct Arc Power Control: set a short address to a level (0-254). */
export function encodeDapc(shortAddress: number, level: number): Dali16BitFrame {
  assertShortAddress(shortAddress);
  if (!Number.isInteger(level) || level < MIN_LEVEL || level > MAX_LEVEL) {
    throw new RangeError(`DALI level must be ${MIN_LEVEL}-${MAX_LEVEL}, got ${level}`);
  }
  return [
    ((shortAddress << SHORT_ADDRESS_SHIFT) | FRAME_TYPE_LEVEL) & BYTE_MASK,
    level & BYTE_MASK,
  ];
}

/** A command (non-DAPC) frame addressed to a short address. */
export function encodeCommand(shortAddress: number, opcode: number): Dali16BitFrame {
  assertShortAddress(shortAddress);
  return [
    ((shortAddress << SHORT_ADDRESS_SHIFT) | FRAME_TYPE_COMMAND) & BYTE_MASK,
    opcode & BYTE_MASK,
  ];
}

/**
 * A DALI special command (e.g. DTR0/DTR1): the command selector occupies the
 * address byte and its argument the data byte. Verified against python-dali, whose
 * `_SpecialCommand` frames are `[cmdval, param]`.
 */
export function encodeSpecialCommand(command: number, value: number): Dali16BitFrame {
  return [command & BYTE_MASK, value & BYTE_MASK];
}

function assertGroupAddress(group: number): void {
  if (!Number.isInteger(group) || group < MIN_GROUP_ADDRESS || group > MAX_GROUP_ADDRESS) {
    throw new RangeError(`DALI group must be ${MIN_GROUP_ADDRESS}-${MAX_GROUP_ADDRESS}, got ${group}`);
  }
}

/** Direct Arc Power Control addressed to a group (0-15): set every member to a level (0-254). */
export function encodeGroupDapc(group: number, level: number): Dali16BitFrame {
  assertGroupAddress(group);
  if (!Number.isInteger(level) || level < MIN_LEVEL || level > MAX_LEVEL) {
    throw new RangeError(`DALI level must be ${MIN_LEVEL}-${MAX_LEVEL}, got ${level}`);
  }
  return [
    (GROUP_ADDRESS_PREFIX | (group << SHORT_ADDRESS_SHIFT) | FRAME_TYPE_LEVEL) & BYTE_MASK,
    level & BYTE_MASK,
  ];
}

/** A command (non-DAPC) frame addressed to a group (0-15). */
export function encodeGroupCommand(group: number, opcode: number): Dali16BitFrame {
  assertGroupAddress(group);
  return [
    (GROUP_ADDRESS_PREFIX | (group << SHORT_ADDRESS_SHIFT) | FRAME_TYPE_COMMAND) & BYTE_MASK,
    opcode & BYTE_MASK,
  ];
}

/** Who a decoded forward frame addresses. */
export type DaliTarget =
  | { kind: 'short'; address: number }
  | { kind: 'group'; group: number }
  | { kind: 'broadcast' };

/** A 16-bit DALI forward frame observed on the bus, decoded. */
export interface DecodedForwardFrame {
  target: DaliTarget;
  /** `value` holds the level for 'dapc', the opcode for 'command'. */
  type: 'dapc' | 'command';
  value: number;
}

/**
 * Address-byte patterns beyond short addresses. A short address has bit 7 = 0;
 * group addresses are 100AAAAS (top three bits 100); 0xfc-0xff cover broadcast
 * (1111111S) and broadcast unaddressed (1111110S). The remaining patterns
 * (101xxxxx / 110xxxxx) are DALI special commands and reserved values.
 */
const SHORT_ADDRESS_FLAG_BIT = 0x80; // bit 7 = 0 -> short address
const GROUP_PREFIX_MASK = 0xe0; // top three bits select group addressing
const BROADCAST_MIN = 0xfc; // 1111110S (unaddressed) and 1111111S
const FRAME_TYPE_BIT = 0x01;

/**
 * Decode an observed 16-bit forward frame's address byte. Returns undefined for
 * frames that don't address control gear (special commands, reserved patterns).
 */
export function decodeForwardFrame(
  addressByte: number,
  dataByte: number,
): DecodedForwardFrame | undefined {
  const type = (addressByte & FRAME_TYPE_BIT) === FRAME_TYPE_LEVEL ? 'dapc' : 'command';
  const value = dataByte & BYTE_MASK;
  if ((addressByte & SHORT_ADDRESS_FLAG_BIT) === 0) {
    return { target: { kind: 'short', address: addressByte >> SHORT_ADDRESS_SHIFT }, type, value };
  }
  if (addressByte >= BROADCAST_MIN) {
    return { target: { kind: 'broadcast' }, type, value };
  }
  if ((addressByte & GROUP_PREFIX_MASK) === GROUP_ADDRESS_PREFIX) {
    return {
      target: { kind: 'group', group: (addressByte >> SHORT_ADDRESS_SHIFT) & GROUP_ADDRESS_MASK },
      type,
      value,
    };
  }
  return undefined;
}

/** True when an observed frame can change a device's light output. */
export function isLevelChangingFrame(frame: DecodedForwardFrame): boolean {
  return frame.type === 'dapc' || frame.value <= MAX_LEVEL_AFFECTING_OPCODE;
}
