/**
 * Gateway-level model for a DALI group (0-15) exposed as a single accessory.
 * Mirrors daliDevice.ts but at group scope: writes go out as one group-addressed
 * frame (every member acts on it), and there is no group-level read — a group has
 * no single responder, so state is synthesized from its members' levels.
 */
import { DaliDeviceType } from '../dali/commands.js';
import { DaliControl, DiscoveredDevice, LevelRange } from './daliDevice.js';

/**
 * Write-only control surface scoped to one DALI group. Speaks raw DALI levels
 * (0-254); each member self-clamps an incoming level to its own min/max. No
 * `getLevel` — you cannot query a group (members would answer simultaneously).
 */
export interface DaliGroupControl {
  /** DALI group (0-15) this handle controls. */
  readonly group: number;

  /** Turn the group on (recall last active level) or off. */
  setOn(on: boolean): Promise<void>;

  /** Send every member to its configured maximum level (RECALL MAX LEVEL). */
  recallMaxLevel(): Promise<void>;

  /** Send every member to its configured minimum level (RECALL MIN LEVEL). */
  recallMinLevel(): Promise<void>;

  /** Switch the group on at min level and step up once (ON AND STEP UP). */
  onAndStepUp(): Promise<void>;

  /** Direct arc power: set the raw DALI level (0-254) for the whole group. */
  setLevel(level: number): Promise<void>;
}

/** A discovered DALI group: its facts (no live control handle). */
export interface DiscoveredGroup {
  /** DALI group number (0-15). */
  group: number;
  /** Short addresses of the dimmable members of this group, ascending. */
  memberAddresses: number[];
  /**
   * Representative level range for the group's %↔level mapping:
   * `min` = smallest member min, `max` = largest member max. A single group DAPC
   * is sent within this range and each member self-clamps to its own range.
   */
  levelRange: LevelRange;
}

/**
 * A discovered group plus the handles an accessory is built from: a group control
 * for writes and the members' control handles for synthesizing read state.
 */
export interface DaliGroup extends DiscoveredGroup {
  readonly control: DaliGroupControl;
  readonly members: DaliControl[];
}

/** True when a device's type set is dimmable (anything that is not purely switching). */
function isDimmable(deviceTypes: DaliDeviceType[]): boolean {
  return !(deviceTypes.length > 0 && deviceTypes.every((t) => t === DaliDeviceType.Switching));
}

const GROUPS = 16; // DALI groups 0-15

/**
 * Derive the populated groups from discovered devices: group number -> ascending
 * dimmable member addresses. Only dimmable members are counted (switching-only
 * groups are out of scope); a group with no dimmable members is omitted.
 */
export function populatedGroups(devices: DiscoveredDevice[]): Map<number, number[]> {
  const byGroup = new Map<number, number[]>();
  for (const device of devices) {
    if (!isDimmable(device.deviceTypes)) {
      continue;
    }
    for (let group = 0; group < GROUPS; group++) {
      if ((device.groups & (1 << group)) !== 0) {
        const members = byGroup.get(group) ?? [];
        members.push(device.address);
        byGroup.set(group, members);
      }
    }
  }
  return byGroup;
}

/** Aggregate the representative level range for a group from its members' ranges. */
export function groupLevelRange(memberRanges: LevelRange[]): LevelRange {
  return {
    min: Math.min(...memberRanges.map((r) => r.min)),
    max: Math.max(...memberRanges.map((r) => r.max)),
  };
}

/**
 * Aggregate a group's current level from its members' actual levels: the average
 * of the members that answered (rounded), or undefined when none answered.
 */
export function aggregateGroupLevel(levels: (number | undefined)[]): number | undefined {
  const known = levels.filter((l): l is number => l !== undefined);
  if (known.length === 0) {
    return undefined;
  }
  return Math.round(known.reduce((sum, l) => sum + l, 0) / known.length);
}
