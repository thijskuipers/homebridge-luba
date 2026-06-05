/**
 * DALI command opcodes used by this plugin (IEC 62386 / LUBA Protocol §2.1.2
 * command table). Only the opcodes we actually emit are listed.
 */
export enum DaliOpcode {
  Off = 0x00,
  GoToLastActiveLevel = 0x0a,
  QueryActualLevel = 0xa0,
  QueryControlGearPresent = 0x91,
}

/** Lowest / highest valid DALI short address. */
export const MIN_SHORT_ADDRESS = 0;
export const MAX_SHORT_ADDRESS = 63;

/** DALI arc power level range carried in a DAPC frame. */
export const MIN_LEVEL = 0;
export const MAX_LEVEL = 254;

/** "MASK" value returned by QUERY ACTUAL LEVEL when the level is unknown. */
export const LEVEL_MASK = 0xff;
