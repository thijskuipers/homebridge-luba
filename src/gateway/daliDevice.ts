/**
 * Gateway-level device model. These types describe a discovered DALI device in
 * pure DALI terms (device type, control primitives, raw level range) and are the
 * only surface the Homebridge accessory layer depends on. Nothing here knows
 * about HomeKit — the percent↔level mapping lives in the accessory layer.
 */
import { DaliDeviceType } from '../dali/commands.js';

/** Raw DALI level range (0-254) reported by a device's MIN/MAX LEVEL queries. */
export interface LevelRange {
  min: number;
  max: number;
}

/**
 * Control surface scoped to one short address. Speaks raw DALI levels (0-254) —
 * no HomeKit percentages. Both dimmable (DT6) and switching (DT7) gear use these
 * same primitives; the accessory layer decides how to present them.
 */
export interface DaliControl {
  /** DALI short address (0-63) this handle controls. */
  readonly address: number;

  /** Turn on (recall last active level) or off. */
  setOn(on: boolean): Promise<void>;

  /** Go to the device's configured maximum level (RECALL MAX LEVEL). */
  recallMaxLevel(): Promise<void>;

  /** Go to the device's configured minimum level (RECALL MIN LEVEL). */
  recallMinLevel(): Promise<void>;

  /** Switch on at min level and step up once (ON AND STEP UP). */
  onAndStepUp(): Promise<void>;

  /** Direct arc power: set the raw DALI level (0-254). */
  setLevel(level: number): Promise<void>;

  /**
   * Query the current arc power level (DALI 0-254), or undefined when the device
   * does not answer / the level is unknown.
   */
  getLevel(): Promise<number | undefined>;
}

/**
 * Per-device identity read from DALI memory bank 0 (IEC 62386-102) at discovery.
 * Every field is optional: gear that doesn't implement bank 0, or a field that reads
 * back as "not implemented", is simply absent. Values are pre-formatted strings,
 * ready to drop into the HomeKit AccessoryInformation service.
 */
export interface DeviceIdentity {
  /** Global Trade Item Number — identifies the product/model (not the unit). */
  gtin?: string;
  /** Device-unique identification / serial number. */
  serialNumber?: string;
  /** Firmware version, formatted "major.minor". */
  firmwareVersion?: string;
  /** Hardware version, formatted "major.minor". */
  hardwareVersion?: string;
}

/** A discovered DALI device: its facts (no live control handle). */
export interface DiscoveredDevice {
  address: number;
  /**
   * Every DALI device type the gear implements, enumerated at discovery (a gear
   * can implement more than one, e.g. DT6 + DT8). Single-element for a normal
   * device; empty when the type is unknown / unanswered. The accessory layer
   * dispatches on a primary type but the full set is kept so secondary
   * capabilities (e.g. DT8 colour) can be exposed later.
   */
  deviceTypes: DaliDeviceType[];
  levelRange: LevelRange;
  /**
   * Group membership bitmask (bit N = member of group N), read once at
   * discovery. Used by bus monitoring to fan group commands out to members;
   * goes stale if membership is re-commissioned while running — the fallback
   * poll covers that.
   */
  groups: number;
  /**
   * Identity read from memory bank 0 at discovery (GTIN, serial, firmware/hardware
   * version). Absent when the gear doesn't implement bank 0 or identity reads were
   * disabled. The accessory layer falls back to a synthetic serial when absent.
   */
  identity?: DeviceIdentity;
}

/** A discovered device plus its control handle — what an accessory is built from. */
export interface DaliDevice extends DiscoveredDevice {
  readonly control: DaliControl;
}

/** Render a device-type set for logs / the probe, e.g. `DT6+DT8` (empty -> `unknown`). */
export function formatDeviceTypes(deviceTypes: DaliDeviceType[]): string {
  return deviceTypes.length === 0 ? 'unknown' : deviceTypes.map((t) => `DT${t}`).join('+');
}
