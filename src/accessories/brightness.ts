/**
 * Per-device HomeKit brightness ↔ DALI level mapping. This is HomeKit-facing math
 * (the gateway speaks raw DALI levels only), so it lives in the accessory layer.
 *
 * A device's usable arc-power range is [minLevel, maxLevel] (queried at startup).
 * We map HomeKit percentage onto that range so 100% is the device's real max and
 * 1% its real min, with 0% switching the device off:
 *   percent 0   ↔ level 0        (off)
 *   percent 1   ↔ level minLevel
 *   percent 100 ↔ level maxLevel
 * and on read, any level at or below minLevel shows as 1%.
 */
import { LevelRange } from '../gateway/daliDevice.js';

export interface LevelMapper {
  /** HomeKit percentage (0-100) -> raw DALI level (0-254). */
  percentToLevel(percent: number): number;
  /** Raw DALI level (0-254) -> HomeKit percentage (0-100). */
  levelToPercent(level: number): number;
}

export function makeLevelMapper(range: LevelRange): LevelMapper {
  const min = Math.max(1, Math.min(254, Math.round(range.min)));
  const max = Math.max(min, Math.min(254, Math.round(range.max)));
  const span = max - min;

  return {
    percentToLevel(percent: number): number {
      const p = Math.max(0, Math.min(100, percent));
      if (p < 1) {
        return 0; // off
      }
      if (span === 0) {
        return max;
      }
      return Math.round(min + ((p - 1) / 99) * span);
    },

    levelToPercent(level: number): number {
      const l = Math.max(0, Math.min(max, level));
      if (l <= 0) {
        return 0;
      }
      if (span === 0) {
        return 100;
      }
      if (l <= min) {
        return 1;
      }
      return Math.round(1 + ((l - min) / span) * 99);
    },
  };
}
