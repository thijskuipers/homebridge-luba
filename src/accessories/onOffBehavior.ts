/**
 * Configurable HomeKit On/Off → DALI command mapping. Some control gear switches
 * off instantly on DALI OFF (but fades on DAPC level 0), and some ignores GO TO
 * LAST ACTIVE LEVEL entirely (and needs RECALL MAX LEVEL, a fixed level, or ON
 * AND STEP UP instead). The user picks per light, with a platform-wide default.
 *
 * This is config-facing semantics (the on level is a HomeKit percent), so it
 * lives in the accessory layer like `brightness.ts`. Pure — no HAP, no I/O.
 */

/** How HomeKit "off" is sent on the bus. */
export type OffMode = 'off' | 'level0';

/** How HomeKit "on" is sent on the bus. */
export type OnMode = 'lastActiveLevel' | 'recallMax' | 'recallMin' | 'level' | 'onAndStepUp';

const OFF_MODES: readonly OffMode[] = ['off', 'level0'];
const ON_MODES: readonly OnMode[] = [
  'lastActiveLevel',
  'recallMax',
  'recallMin',
  'level',
  'onAndStepUp',
];

/** Built-in defaults — today's behavior (DALI OFF / GO TO LAST ACTIVE LEVEL). */
const DEFAULT_OFF_MODE: OffMode = 'off';
const DEFAULT_ON_MODE: OnMode = 'lastActiveLevel';
const DEFAULT_ON_LEVEL_PERCENT = 100;

const MIN_ON_LEVEL_PERCENT = 1;
const MAX_ON_LEVEL_PERCENT = 100;

/** Raw (unvalidated) on/off settings as they appear in the plugin config. */
export interface OnOffConfig {
  offMode?: string;
  onMode?: string;
  onLevel?: number;
}

/** Resolved, validated behavior an accessory acts on. */
export interface OnOffBehavior {
  offMode: OffMode;
  onMode: OnMode;
  /** HomeKit percent (1-100) used when `onMode` is 'level'. */
  onLevelPercent: number;
}

function pickMode<T extends string>(valid: readonly T[], ...candidates: (string | undefined)[]): T | undefined {
  for (const candidate of candidates) {
    if (candidate !== undefined && (valid as readonly string[]).includes(candidate)) {
      return candidate as T;
    }
  }
  return undefined;
}

function pickOnLevel(...candidates: (number | undefined)[]): number | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return Math.round(
        Math.max(MIN_ON_LEVEL_PERCENT, Math.min(MAX_ON_LEVEL_PERCENT, candidate)),
      );
    }
  }
  return undefined;
}

/**
 * Resolve the effective behavior for one device: device override → platform
 * default → built-in default. Unknown mode strings (including the schema's
 * explicit "default" choice) are treated as unset — fail soft, never throw.
 */
export function resolveOnOffBehavior(defaults?: OnOffConfig, override?: OnOffConfig): OnOffBehavior {
  return {
    offMode: pickMode(OFF_MODES, override?.offMode, defaults?.offMode) ?? DEFAULT_OFF_MODE,
    onMode: pickMode(ON_MODES, override?.onMode, defaults?.onMode) ?? DEFAULT_ON_MODE,
    onLevelPercent:
      pickOnLevel(override?.onLevel, defaults?.onLevel) ?? DEFAULT_ON_LEVEL_PERCENT,
  };
}
