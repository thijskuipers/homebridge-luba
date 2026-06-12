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
  QueryMinLevel = 0x9a,
  QueryMaxLevel = 0x9b,
}

/**
 * DALI control-gear device types (IEC 62386 part 2xx). Only the ones this plugin
 * distinguishes are listed; everything else is treated as {@link DaliDeviceType.Unknown}.
 *
 * Note: a device that implements more than one device type answers QUERY DEVICE
 * TYPE with 0xff ("more than one") and must be enumerated via QUERY NEXT DEVICE
 * TYPE — deferred. Both that 0xff response and a no-answer map to `Unknown`.
 */
export enum DaliDeviceType {
  Fluorescent = 0, // DT0
  Led = 6, // DT6
  Switching = 7, // DT7
  Colour = 8, // DT8
  Unknown = 0xff,
}

/** Lowest / highest valid DALI short address. */
export const MIN_SHORT_ADDRESS = 0;
export const MAX_SHORT_ADDRESS = 63;

/** DALI arc power level range carried in a DAPC frame. */
export const MIN_LEVEL = 0;
export const MAX_LEVEL = 254;

/** "MASK" value returned by QUERY ACTUAL LEVEL when the level is unknown. */
export const LEVEL_MASK = 0xff;
