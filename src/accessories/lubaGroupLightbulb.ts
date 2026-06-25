/**
 * A HomeKit Lightbulb backed by a whole DALI group. Writes go out as a single
 * group-addressed frame (every member acts on it); each member self-clamps the
 * level to its own min/max, so one representative level mapper covers the group.
 *
 * A group has no readable level — there's no single responder — so state is
 * synthesized from the members: brightness is the average of the members' actual
 * levels and the group is On if any member is on. The member levels are seeded
 * once at creation and kept fresh by bus monitoring via `updateMember`.
 */
import type { CharacteristicValue, PlatformAccessory, Service } from 'homebridge';

import { DaliGroup, aggregateGroupLevel } from '../gateway/daliGroup.js';
import { LubaPlatform } from '../platform.js';
import { acquireExclusiveService, buildAccessoryInfo, configureInfo, IdentityOverride } from './accessoryServices.js';
import { LevelMapper, makeLevelMapper } from './brightness.js';
import { OnOffBehavior } from './onOffBehavior.js';
import { OptimisticTarget } from './optimistic.js';
import { scoped } from '../logging.js';

/** HomeKit brightness shown after ON AND STEP UP from off (members turn on at min ≈ 1%). */
const STEP_UP_BRIGHTNESS_PERCENT = 1;

export class LubaGroupLightbulb {
  private readonly mapper: LevelMapper;
  private service!: Service;

  /** Holds the slider at the value the user set, ignoring our own fade re-reads. */
  private readonly optimistic: OptimisticTarget;

  /** Last-known raw DALI level (0-254) per member short address. */
  private readonly memberLevels = new Map<number, number>();

  /** Cached HomeKit-facing state. */
  private on = false;
  private brightness = 100;

  constructor(
    private readonly platform: LubaPlatform,
    private readonly accessory: PlatformAccessory,
    private readonly group: DaliGroup,
    private readonly behavior: OnOffBehavior,
    private readonly identityOverride?: IdentityOverride,
  ) {
    this.mapper = makeLevelMapper(group.levelRange);
    this.optimistic = new OptimisticTarget(
      undefined,
      undefined,
      scoped(platform.log, `optim:grp${group.group}`),
    );
    this.configureDevice();
  }

  private configureDevice(): void {
    const { Characteristic } = this.platform;

    const info = buildAccessoryInfo(
      'DALI Group',
      [],
      `DALI-group-${this.group.group}`,
      undefined,
      this.identityOverride,
    );
    configureInfo(this.platform, this.accessory, info);

    this.service = acquireExclusiveService(this.platform, this.accessory, this.platform.Service.Lightbulb);
    this.service.setCharacteristic(Characteristic.Name, this.accessory.displayName);

    this.service
      .getCharacteristic(Characteristic.On)
      .onGet(() => this.on)
      .onSet(this.setOn.bind(this));

    this.service
      .getCharacteristic(Characteristic.Brightness)
      .onGet(() => this.brightness)
      .onSet(this.setBrightness.bind(this));

    this.seedState();
  }

  private async seedState(): Promise<void> {
    await Promise.all(
      this.group.members.map(async (member) => {
        try {
          const level = await member.getLevel();
          if (level !== undefined) {
            this.memberLevels.set(member.address, level);
          }
        } catch (err) {
          this.platform.log.debug(
            `Could not read initial level for DALI ${member.address} (group ${this.group.group}):`,
            err instanceof Error ? err.message : err,
          );
        }
      }),
    );
    this.recompute();
  }

  /**
   * Push an externally observed member level (bus monitoring) into the group's
   * aggregate state. Called for every member of this group whenever the monitor
   * re-reads one of them.
   */
  updateMember(address: number, level: number): void {
    this.platform.log.debug(`[grp${this.group.group}] member ${address} level=${level}`);
    this.memberLevels.set(address, level);
    this.recompute();
  }

  /** Recompute the group's On/Brightness from the cached member levels. */
  private recompute(): void {
    const levels = this.group.memberAddresses.map((a) => this.memberLevels.get(a));
    const anyOn = levels.some((l) => l !== undefined && l > 0);
    const aggregate = aggregateGroupLevel(levels);
    const percent = aggregate !== undefined && aggregate > 0 ? this.mapper.levelToPercent(aggregate) : 0;
    this.platform.log.debug(
      `[grp${this.group.group}] recompute anyOn=${anyOn} aggregate=${aggregate} (${percent}%)`,
    );
    // Ignore the fade re-reads our own command triggers until the aggregate
    // reaches the target; always apply when there's no pending target.
    if (!this.optimistic.accept(percent)) {
      return;
    }
    this.updateOn(anyOn);
    if (aggregate !== undefined && aggregate > 0) {
      this.updateBrightness(percent);
    }
  }

  private async setOn(value: CharacteristicValue): Promise<void> {
    const on = value as boolean;
    this.platform.log.debug(`[grp${this.group.group}] HomeKit set On=${on}`);
    this.on = on;
    try {
      await (on ? this.sendOn() : this.sendOff());
      // Our own group frame is filtered from the bus, so re-query the members —
      // that refreshes both the member accessories and this group's aggregate.
      this.platform.noteLocalGroupChange(this.group.group);
    } catch (err) {
      this.platform.log.error(
        `Failed to set On for DALI group ${this.group.group}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  /** Send the configured "on" command to the group and sync the cached brightness when known. */
  private sendOn(): Promise<void> {
    const { control } = this.group;
    switch (this.behavior.onMode) {
      case 'recallMax':
        this.expectBrightness(100);
        return control.recallMaxLevel();
      case 'recallMin':
        this.expectBrightness(this.mapper.levelToPercent(this.group.levelRange.min));
        return control.recallMinLevel();
      case 'level':
        this.expectBrightness(this.behavior.onLevelPercent);
        return control.setLevel(this.mapper.percentToLevel(this.behavior.onLevelPercent));
      case 'onAndStepUp':
        this.expectBrightness(STEP_UP_BRIGHTNESS_PERCENT);
        return control.onAndStepUp();
      case 'lastActiveLevel':
      default:
        // Each member recalls its own last active level — leave the cache alone and
        // let the follow-up member re-query populate the real aggregate.
        this.optimistic.clear();
        return control.setOn(true);
    }
  }

  /** Send the configured "off" command to the group. The cached brightness keeps its last value. */
  private sendOff(): Promise<void> {
    const { control } = this.group;
    // Expect level 0 so members' fade-down re-reads don't flicker the group on.
    this.optimistic.expect(0);
    return this.behavior.offMode === 'level0' ? control.setLevel(0) : control.setOn(false);
  }

  /** Update the displayed brightness and record it as the pending target. */
  private expectBrightness(percent: number): void {
    this.updateBrightness(percent);
    this.optimistic.expect(percent);
  }

  private updateBrightness(percent: number): void {
    if (percent !== this.brightness) {
      this.brightness = percent;
      this.service.updateCharacteristic(this.platform.Characteristic.Brightness, percent);
    }
  }

  private updateOn(on: boolean): void {
    if (on !== this.on) {
      this.on = on;
      this.service.updateCharacteristic(this.platform.Characteristic.On, on);
    }
  }

  private async setBrightness(value: CharacteristicValue): Promise<void> {
    const percent = value as number;
    this.platform.log.debug(`[grp${this.group.group}] HomeKit set Brightness=${percent}%`);
    this.brightness = percent;
    this.optimistic.expect(percent);
    // Changing brightness can switch the group on or off, and HomeKit clients
    // don't always send a matching On write — keep the On characteristic in sync.
    this.updateOn(percent > 0);
    try {
      await this.group.control.setLevel(this.mapper.percentToLevel(percent));
      this.platform.noteLocalGroupChange(this.group.group);
    } catch (err) {
      this.platform.log.error(
        `Failed to set Brightness for DALI group ${this.group.group}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
}
