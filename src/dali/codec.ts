/**
 * Pure encoding of 16-bit DALI forward frames. No LUBA, no I/O.
 *
 * Address byte (LUBA Protocol §2.1.2):
 *   Direct Arc Power (level): short address N -> 0AAAAAA0, data byte = level.
 *   Command:                  short address N -> 0AAAAAA1, data byte = opcode.
 *
 * The two bytes are returned high-byte-first ([address, dataOrLevel]); the LUBA
 * layer sends DALI data in big-endian order.
 */
import { MAX_LEVEL, MAX_SHORT_ADDRESS, MIN_LEVEL, MIN_SHORT_ADDRESS } from './commands.js';

export type Dali16BitFrame = [addressByte: number, dataByte: number];

/**
 * Address byte layout: bits 7-1 hold the short address, bit 0 selects the frame
 * type (0 = direct arc power level, 1 = command).
 */
const SHORT_ADDRESS_SHIFT = 1;
const FRAME_TYPE_LEVEL = 0x00; // DAPC: bit 0 = 0
const FRAME_TYPE_COMMAND = 0x01; // command: bit 0 = 1
const BYTE_MASK = 0xff;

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
