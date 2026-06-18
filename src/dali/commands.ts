/**
 * DALI command opcodes used by this plugin (IEC 62386 / LUBA Protocol §2.1.2
 * command table). Only the opcodes we actually emit are listed.
 */
export enum DaliOpcode {
  Off = 0x00,
  RecallMaxLevel = 0x05,
  RecallMinLevel = 0x06,
  OnAndStepUp = 0x08,
  GoToLastActiveLevel = 0x0a,
  QueryActualLevel = 0xa0,
  QueryControlGearPresent = 0x91,
  QueryDeviceType = 0x99,
  QueryNextDeviceType = 0xa7,
  QueryMaxLevel = 0xa1,
  QueryMinLevel = 0xa2,
  QueryGroups0To7 = 0xc0,
  QueryGroups8To15 = 0xc1,
  ReadMemoryLocation = 0xc5,
}

/**
 * DALI special commands (IEC 62386-102). Unlike {@link DaliOpcode} — opcodes that
 * ride in the *data* byte of an address-/group-directed frame — a special command's
 * selector occupies the *address* byte and its argument the data byte (frame =
 * `[selector, value]`, see `encodeSpecialCommand`). Used to load the Data Transfer
 * Registers that select a memory-bank location before READ MEMORY LOCATION.
 * Verified against python-dali (`DTR0` = 0xa3, `DTR1` = 0xc3).
 */
export enum DaliSpecialCommand {
  Dtr0 = 0xa3, // DATA TRANSFER REGISTER 0 — memory-bank byte offset
  Dtr1 = 0xc3, // DATA TRANSFER REGISTER 1 — memory-bank number
}

/**
 * DALI memory bank 0 layout (IEC 62386-102): per-device identity. Read by loading
 * DTR1 = {@link MEMORY_BANK_0} and DTR0 = the offset, then issuing READ MEMORY
 * LOCATION repeatedly (the gear auto-increments DTR0). Offsets are byte addresses
 * within the bank; the fields are contiguous from {@link MB0_GTIN_OFFSET} through the
 * end of the hardware version. Verified against python-dali's `dali/memory/info.py`.
 */
export const MEMORY_BANK_0 = 0;
export const MB0_GTIN_OFFSET = 0x03;
export const MB0_GTIN_LENGTH = 6;
export const MB0_FIRMWARE_OFFSET = 0x09;
export const MB0_FIRMWARE_LENGTH = 2;
export const MB0_SERIAL_OFFSET = 0x0b;
export const MB0_SERIAL_LENGTH = 8;
export const MB0_HARDWARE_OFFSET = 0x13;
export const MB0_HARDWARE_LENGTH = 2;

/** A memory-bank location reads back as 0xff when it is not implemented. */
export const MEMORY_UNIMPLEMENTED = 0xff;

/**
 * Highest opcode that changes a device's light output (IEC 62386-102 command
 * table): 0x00-0x1f are OFF, UP/DOWN, STEP*, RECALL MAX/MIN, GO TO LAST ACTIVE
 * LEVEL and GO TO SCENE 0-15; 0x20 is RESET. Everything above is configuration
 * or queries. Used by bus monitoring to decide whether an observed command
 * warrants re-reading the actual level.
 */
export const MAX_LEVEL_AFFECTING_OPCODE = 0x20;

/**
 * DALI control-gear device types (IEC 62386 part 2xx). Only the ones this plugin
 * distinguishes are listed; everything else is carried through as its raw number
 * (a {@link DaliDeviceType} value with no named member) or {@link DaliDeviceType.Unknown}.
 *
 * A device that implements more than one device type answers QUERY DEVICE TYPE
 * with {@link MULTIPLE_DEVICE_TYPES} (0xff); the full set is then enumerated via
 * QUERY NEXT DEVICE TYPE until {@link NO_MORE_DEVICE_TYPES} (0xfe). See
 * `DaliGateway.queryDeviceTypes`.
 */
export enum DaliDeviceType {
  Fluorescent = 0, // DT0
  Led = 6, // DT6
  Switching = 7, // DT7
  Colour = 8, // DT8
  Unknown = 0xff,
}

/**
 * QUERY DEVICE TYPE answer signalling the gear implements more than one device
 * type, which must be enumerated with QUERY NEXT DEVICE TYPE (IEC 62386-102).
 */
export const MULTIPLE_DEVICE_TYPES = 0xff;

/**
 * QUERY NEXT DEVICE TYPE answer meaning "no more device types" (end of
 * enumeration); also the QUERY DEVICE TYPE answer for "no device type at all".
 * Distinct from {@link MULTIPLE_DEVICE_TYPES} — verified on hardware and in
 * python-dali's QueryDeviceTypeResponse (254 = "none / end", 255 = "multiple").
 */
export const NO_MORE_DEVICE_TYPES = 0xfe;

/**
 * Safety bound on the QUERY NEXT DEVICE TYPE enumeration loop, so a device that
 * never returns the terminator can't spin forever.
 */
export const MAX_DEVICE_TYPE_QUERIES = 16;

/** Lowest / highest valid DALI short address. */
export const MIN_SHORT_ADDRESS = 0;
export const MAX_SHORT_ADDRESS = 63;

/** Lowest / highest valid DALI group address. */
export const MIN_GROUP_ADDRESS = 0;
export const MAX_GROUP_ADDRESS = 15;

/** DALI arc power level range carried in a DAPC frame. */
export const MIN_LEVEL = 0;
export const MAX_LEVEL = 254;

/** "MASK" value returned by QUERY ACTUAL LEVEL when the level is unknown. */
export const LEVEL_MASK = 0xff;
