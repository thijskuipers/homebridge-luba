import type {
  API,
  Characteristic,
  DynamicPlatformPlugin,
  Logging,
  PlatformAccessory,
  PlatformConfig,
  Service,
} from 'homebridge';

import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';
import { autodetectPort, DEFAULT_BAUD_RATE, openWithRetry, SerialPortLink } from './luba/link.js';
import { LubaTransport } from './luba/transport.js';
import { LubaInterface } from './luba/device.js';
import { DaliGateway } from './gateway/daliGateway.js';
import { DiscoveredDevice, formatDeviceTypes } from './gateway/daliDevice.js';
import { DaliGroup, groupLevelRange, populatedGroups } from './gateway/daliGroup.js';
import { BusMonitor } from './gateway/busMonitor.js';
import { createAccessory, createGroupAccessory, TypeOverride } from './accessories/accessoryFactory.js';
import { LubaAccessory } from './accessories/lubaAccessory.js';
import { LubaGroupLightbulb } from './accessories/lubaGroupLightbulb.js';
import { resolveOnOffBehavior } from './accessories/onOffBehavior.js';
import { resolveWindowCoveringConfig } from './accessories/windowCovering.js';
import { markUnavailable } from './accessories/unavailableAccessory.js';
import { classifyMissing } from './accessories/missingReconcile.js';
import { DaliDeviceType, MAX_SHORT_ADDRESS, MIN_SHORT_ADDRESS } from './dali/commands.js';
import { scoped } from './logging.js';

interface DeviceConfig {
  address: number;
  name?: string;
  type?: TypeOverride;
  exclude?: boolean;
  offMode?: string;
  onMode?: string;
  onLevel?: number;
  manufacturer?: string;
  model?: string;
  /** Window-covering only: swap which DALI direction is HomeKit-open. */
  invert?: boolean;
  /** Window-covering only: "moving" indicator window after Open/Close (seconds). */
  travelTimeSeconds?: number;
}

interface GroupConfig {
  group: number;
  name?: string;
  exclude?: boolean;
  offMode?: string;
  onMode?: string;
  onLevel?: number;
  manufacturer?: string;
  model?: string;
}

interface LubaPlatformConfig extends PlatformConfig {
  port?: string;
  baudRate?: number;
  internalBusPower?: boolean;
  defaultOffMode?: string;
  defaultOnMode?: string;
  defaultOnLevel?: number;
  busMonitor?: boolean;
  pollIntervalSeconds?: number;
  removeMissingAfterDays?: number;
  hideGroupedMembers?: boolean;
  queryDeviceInfo?: boolean;
  devices?: DeviceConfig[];
  groups?: GroupConfig[];
}

/** Time for the DALI bus to power up control gear after enabling power (ms). */
const BUS_POWERUP_DELAY_MS = 2500;

/** Default fallback poll period (s) for catching missed external changes. */
const DEFAULT_POLL_INTERVAL_SECONDS = 60;
const MS_PER_SECOND = 1000;

/**
 * How long a device absent from startup discovery is kept (shown as "No Response")
 * before it is unregistered. Gives the admin time to recover it without losing the
 * end user's HomeKit config. 0 removes missing devices immediately.
 */
const DEFAULT_REMOVE_MISSING_DAYS = 7;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

interface DeviceContext {
  address: number;
  deviceTypes: DaliDeviceType[];
  displayName: string;
  /** ISO timestamp of when this device first went missing; absent while present. */
  missingSince?: string;
}

interface GroupContext {
  group: number;
  memberAddresses: number[];
  displayName: string;
  /** ISO timestamp of when this group first went missing; absent while present. */
  missingSince?: string;
}

/** What the bus monitor routes level updates to: individual accessories and groups. */
interface AccessoryRouting {
  byAddress: Map<number, LubaAccessory>;
  groupsByMember: Map<number, LubaGroupLightbulb[]>;
}

export class LubaPlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service;
  public readonly Characteristic: typeof Characteristic;

  private readonly accessories = new Map<string, PlatformAccessory>();
  private readonly config: LubaPlatformConfig;
  private monitor?: BusMonitor;

  constructor(
    public readonly log: Logging,
    config: PlatformConfig,
    public readonly api: API,
  ) {
    this.Service = api.hap.Service;
    this.Characteristic = api.hap.Characteristic;
    this.config = config as LubaPlatformConfig;

    // Discovery and serial I/O must wait until Homebridge has restored the
    // cached accessories.
    this.api.on('didFinishLaunching', () => {
      this.start().catch((err) => {
        // Never throw out of the event handler — keep Homebridge running.
        this.log.error('Failed to start homebridge-luba:', err instanceof Error ? err.message : err);
      });
    });
  }

  /** Called by Homebridge for each accessory restored from disk. */
  configureAccessory(accessory: PlatformAccessory): void {
    this.accessories.set(accessory.UUID, accessory);
  }

  /**
   * A device accessory just changed its level via HomeKit. Our own bus frames are
   * filtered out by the DALI-2 USB, so nudge the monitor to re-query the address —
   * this is how the groups the device belongs to find out about the change.
   */
  noteLocalLevelChange(address: number): void {
    this.monitor?.noteLocalChange({ kind: 'short', address });
  }

  /**
   * A group accessory just changed its level via HomeKit. Re-query the group's
   * members so both the member accessories and the group's own aggregate catch up
   * without waiting for the fallback poll.
   */
  noteLocalGroupChange(group: number): void {
    this.monitor?.noteLocalChange({ kind: 'group', group });
  }

  private overridesByAddress(): Map<number, DeviceConfig> {
    const map = new Map<number, DeviceConfig>();
    for (const entry of this.config.devices ?? []) {
      if (typeof entry.address === 'number') {
        map.set(entry.address, entry);
      }
    }
    return map;
  }

  private overridesByGroup(): Map<number, GroupConfig> {
    const map = new Map<number, GroupConfig>();
    for (const entry of this.config.groups ?? []) {
      if (typeof entry.group === 'number') {
        map.set(entry.group, entry);
      }
    }
    return map;
  }

  /** Get-or-create the cached PlatformAccessory for a UUID and refresh its context. */
  private acquireAccessory(
    uuid: string,
    displayName: string,
    context: DeviceContext | GroupContext,
    addedLog: string,
  ): PlatformAccessory {
    let accessory = this.accessories.get(uuid);
    if (accessory) {
      accessory.context = context;
      accessory.displayName = displayName;
      this.api.updatePlatformAccessories([accessory]);
    } else {
      accessory = new this.api.platformAccessory(displayName, uuid);
      accessory.context = context;
      this.accessories.set(uuid, accessory);
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      this.log.info(addedLog);
    }
    return accessory;
  }

  private async start(): Promise<void> {
    const path = this.config.port ?? (await autodetectPort());
    if (!path) {
      this.log.error(
        'No serial port configured and the Lunatone DALI-2 USB could not be auto-detected. ' +
          'Set "port" in the plugin config (e.g. /dev/ttyACM0 or COM3).',
      );
      return;
    }

    const link = new SerialPortLink({
      path,
      baudRate: this.config.baudRate ?? DEFAULT_BAUD_RATE,
      log: scoped(this.log, 'link'),
    });
    link.onError((err) => this.log.error('Serial link error:', err.message));

    try {
      await openWithRetry(link, {
        onRetry: (msg, attempt, attempts) =>
          this.log.warn(
            `Serial port "${path}" is busy (attempt ${attempt}/${attempts}): ${msg}. ` +
              'Retrying — this is normal briefly after a restart.',
          ),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/permission denied|EACCES/i.test(message)) {
        this.log.error(
          `Could not open serial port "${path}": permission denied. The user running Homebridge ` +
            'needs access to the serial device. Add it to the "dialout" group, e.g. ' +
            '"sudo usermod -aG dialout homebridge", then restart Homebridge.',
        );
      } else {
        this.log.error(`Could not open serial port "${path}":`, message);
      }
      return;
    }
    this.log.info(`Opened DALI-2 USB on ${path}`);

    const transport = new LubaTransport(link, scoped(this.log, 'transport'));
    const iface = new LubaInterface(transport, scoped(this.log, 'device'));
    const gateway = new DaliGateway(transport, scoped(this.log, 'gateway'));

    // Drive the DALI-2 USB's integrated bus supply from config. Enable only when
    // explicitly requested (never alongside an external supply); otherwise actively
    // disable, since the setting persists in the device across restarts and config
    // must be authoritative in both directions.
    const wantBusPower = this.config.internalBusPower === true;
    try {
      const on = await iface.setBusPower(wantBusPower);
      if (wantBusPower) {
        this.log.info(`Integrated DALI bus power: ${on ? 'enabled' : 'not supported by device'}`);
        if (on) {
          await new Promise((resolve) => setTimeout(resolve, BUS_POWERUP_DELAY_MS));
        }
      } else {
        this.log.debug(`Integrated DALI bus power: ${on ? 'still on' : 'disabled'}`);
      }
    } catch (err) {
      this.log.error(
        `Failed to ${wantBusPower ? 'enable' : 'disable'} integrated bus power:`,
        err instanceof Error ? err.message : err,
      );
    }

    // Surface a clear, actionable message when the bus has no voltage, instead
    // of silently discovering zero devices.
    try {
      if (await iface.hasBusVoltageError()) {
        this.log.error(
          'DALI bus voltage error: the bus is not powered. Enable "internalBusPower" in the ' +
            'plugin config (if no external DALI power supply is present) or connect external bus power.',
        );
        return;
      }
    } catch (err) {
      this.log.debug('Could not read DALI line status:', err instanceof Error ? err.message : err);
    }

    // Watch the bus for other controllers' commands unless disabled. Configure
    // the device's event filter so it reports received frames (and not our own
    // transmissions) before any monitoring starts.
    const watchBus = this.config.busMonitor !== false;
    if (watchBus) {
      try {
        const enabled = await iface.enableBusMonitorEvents();
        if (!enabled) {
          this.log.warn(
            'Could not enable DALI bus event reporting — changes made by other ' +
              'controllers will not be detected (the fallback poll still applies).',
          );
        }
      } catch (err) {
        this.log.warn(
          'Failed to configure DALI bus event reporting — changes made by other controllers ' +
            'will not be detected (the fallback poll still applies):',
          err instanceof Error ? err.message : err,
        );
      }
    }

    let devices: DiscoveredDevice[];
    try {
      devices = await gateway.discover({ readIdentity: this.config.queryDeviceInfo !== false });
    } catch (err) {
      this.log.error('DALI discovery failed:', err instanceof Error ? err.message : err);
      return;
    }
    this.log.info(
      `Discovered ${devices.length} DALI device(s): ` +
        `[${devices.map((d) => `${d.address}:${formatDeviceTypes(d.deviceTypes)}`).join(', ')}]`,
    );

    const routing = this.syncAccessories(devices, gateway);

    const pollIntervalMs =
      (this.config.pollIntervalSeconds ?? DEFAULT_POLL_INTERVAL_SECONDS) * MS_PER_SECOND;
    if (watchBus || pollIntervalMs > 0) {
      const monitor = new BusMonitor(transport, gateway, devices, scoped(this.log, 'busmon'), {
        watchBus,
        pollIntervalMs,
      });
      monitor.onLevel((address, level) => {
        routing.byAddress.get(address)?.updateFromBus(level);
        for (const group of routing.groupsByMember.get(address) ?? []) {
          group.updateMember(address, level);
        }
      });
      monitor.start();
      this.monitor = monitor;
    }
  }

  private defaultOnOffConfig(): { offMode?: string; onMode?: string; onLevel?: number } {
    return {
      offMode: this.config.defaultOffMode,
      onMode: this.config.defaultOnMode,
      onLevel: this.config.defaultOnLevel,
    };
  }

  private syncAccessories(devices: DiscoveredDevice[], gateway: DaliGateway): AccessoryRouting {
    const activeUuids = new Set<string>();

    // Resolve the exposed groups first, so members can be hidden if configured.
    const groupOverrides = this.overridesByGroup();
    const exposedGroups = [...populatedGroups(devices)]
      .filter(([group]) => !groupOverrides.get(group)?.exclude)
      .sort(([a], [b]) => a - b);
    const hiddenMembers = new Set<number>();
    if (this.config.hideGroupedMembers) {
      for (const [, members] of exposedGroups) {
        for (const address of members) {
          hiddenMembers.add(address);
        }
      }
    }

    // UUIDs of accessories intentionally omitted by config (excluded devices/groups,
    // or members hidden behind their group). Derived from config — not the discovered
    // set — so an excluded device that's also offline this scan is still removed.
    const excludedUuids = new Set<string>();
    for (const [address, override] of this.overridesByAddress()) {
      if (override.exclude) {
        excludedUuids.add(this.api.hap.uuid.generate(`${PLUGIN_NAME}:dali:${address}`));
      }
    }
    for (const address of hiddenMembers) {
      excludedUuids.add(this.api.hap.uuid.generate(`${PLUGIN_NAME}:dali:${address}`));
    }
    for (const [group, override] of groupOverrides) {
      if (override.exclude) {
        excludedUuids.add(this.api.hap.uuid.generate(`${PLUGIN_NAME}:dali:group:${group}`));
      }
    }

    const byAddress = this.syncDeviceAccessories(devices, gateway, activeUuids, hiddenMembers);
    const groupsByMember = this.syncGroupAccessories(
      devices,
      gateway,
      activeUuids,
      exposedGroups,
      groupOverrides,
    );

    // Reconcile cached accessories (device or group) absent from this discovery.
    // Rather than dropping them immediately — which would lose the end user's room,
    // name and automations on one flaky bus moment — keep them as "No Response" and
    // only unregister once they've been missing past the grace window.
    const graceDays = this.config.removeMissingAfterDays ?? DEFAULT_REMOVE_MISSING_DAYS;
    const graceMs = graceDays * MS_PER_DAY;
    const now = Date.now();
    for (const [uuid, accessory] of this.accessories) {
      if (activeUuids.has(uuid)) {
        continue;
      }
      if (excludedUuids.has(uuid)) {
        // Intentionally omitted by config — remove cleanly rather than parking it as
        // "No Response" through the missing-device grace window below.
        this.log.info(`Removing "${accessory.displayName}": excluded by configuration`);
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        this.accessories.delete(uuid);
        continue;
      }
      const context = accessory.context as DeviceContext | GroupContext;
      const decision = classifyMissing(context.missingSince, now, graceMs);
      if (decision.action === 'remove') {
        this.log.info(
          `Removing "${accessory.displayName}": not found on the bus` +
            (graceMs > 0 ? ` for over ${graceDays} day(s)` : ''),
        );
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        this.accessories.delete(uuid);
        continue;
      }
      if (context.missingSince !== decision.missingSince) {
        context.missingSince = decision.missingSince;
        this.api.updatePlatformAccessories([accessory]);
        this.log.warn(
          `"${accessory.displayName}" not found on the bus — keeping it as "No Response". ` +
            `It will be removed if still missing after ${graceDays} day(s); recover the device ` +
            'and restart Homebridge to restore it.',
        );
      }
      markUnavailable(this, accessory);
    }

    return { byAddress, groupsByMember };
  }

  private syncDeviceAccessories(
    devices: DiscoveredDevice[],
    gateway: DaliGateway,
    activeUuids: Set<string>,
    hiddenMembers: Set<number>,
  ): Map<number, LubaAccessory> {
    const overrides = this.overridesByAddress();
    const byAddress = new Map<number, LubaAccessory>();

    for (const { address, deviceTypes, levelRange, groups, identity } of devices) {
      if (address < MIN_SHORT_ADDRESS || address > MAX_SHORT_ADDRESS) {
        continue;
      }
      const override = overrides.get(address);
      if (override?.exclude) {
        this.log.info(`Skipping excluded DALI address ${address}`);
        continue;
      }
      if (hiddenMembers.has(address)) {
        this.log.debug(`Hiding DALI address ${address}: exposed via its group ("hideGroupedMembers")`);
        continue;
      }

      const uuid = this.api.hap.uuid.generate(`${PLUGIN_NAME}:dali:${address}`);
      activeUuids.add(uuid);
      const displayName = override?.name ?? `DALI Device ${address}`;
      const context: DeviceContext = { address, deviceTypes, displayName };
      const accessory = this.acquireAccessory(
        uuid,
        displayName,
        context,
        `Added DALI Device ${address} ("${displayName}")`,
      );

      const device = {
        address,
        deviceTypes,
        levelRange,
        groups,
        identity,
        control: gateway.getControl(address),
      };
      const behavior = resolveOnOffBehavior(this.defaultOnOffConfig(), override);
      const identityOverride = { manufacturer: override?.manufacturer, model: override?.model };
      const coverConfig = resolveWindowCoveringConfig(override);
      byAddress.set(
        address,
        createAccessory(this, accessory, device, behavior, override?.type, identityOverride, coverConfig),
      );
      // Persist again now the accessory is fully configured: createAccessory may
      // have added/removed services (e.g. a cached Lightbulb swapped for a Window
      // Covering after a `type` override), which the earlier persist in
      // acquireAccessory ran before.
      this.api.updatePlatformAccessories([accessory]);
    }

    return byAddress;
  }

  private syncGroupAccessories(
    devices: DiscoveredDevice[],
    gateway: DaliGateway,
    activeUuids: Set<string>,
    exposedGroups: [number, number[]][],
    groupOverrides: Map<number, GroupConfig>,
  ): Map<number, LubaGroupLightbulb[]> {
    const rangeByAddress = new Map(devices.map((d) => [d.address, d.levelRange]));
    const groupsByMember = new Map<number, LubaGroupLightbulb[]>();

    for (const [group, memberAddresses] of exposedGroups) {
      const override = groupOverrides.get(group);
      const uuid = this.api.hap.uuid.generate(`${PLUGIN_NAME}:dali:group:${group}`);
      activeUuids.add(uuid);
      const displayName = override?.name ?? `DALI Group ${group}`;
      const context: GroupContext = { group, memberAddresses, displayName };
      const accessory = this.acquireAccessory(
        uuid,
        displayName,
        context,
        `Added DALI Group ${group} ("${displayName}") with ${memberAddresses.length} member(s)`,
      );

      const daliGroup: DaliGroup = {
        group,
        memberAddresses,
        levelRange: groupLevelRange(memberAddresses.map((a) => rangeByAddress.get(a)!)),
        control: gateway.getGroupControl(group),
        members: memberAddresses.map((a) => gateway.getControl(a)),
      };
      const behavior = resolveOnOffBehavior(this.defaultOnOffConfig(), override);
      const identityOverride = { manufacturer: override?.manufacturer, model: override?.model };
      const groupAccessory = createGroupAccessory(this, accessory, daliGroup, behavior, identityOverride);
      // Persist after configuration, in case services were pruned (see syncDeviceAccessories).
      this.api.updatePlatformAccessories([accessory]);

      for (const address of memberAddresses) {
        const list = groupsByMember.get(address) ?? [];
        list.push(groupAccessory);
        groupsByMember.set(address, list);
      }
    }

    return groupsByMember;
  }
}
