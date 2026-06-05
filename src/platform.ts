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
import { autodetectPort, DEFAULT_BAUD_RATE, SerialPortLink } from './luba/link.js';
import { LubaTransport } from './luba/transport.js';
import { DaliGateway } from './gateway/daliGateway.js';
import { LubaLightAccessory } from './platformAccessory.js';
import { MAX_SHORT_ADDRESS, MIN_SHORT_ADDRESS } from './dali/commands.js';

interface LightConfig {
  address: number;
  name?: string;
  exclude?: boolean;
}

interface LubaPlatformConfig extends PlatformConfig {
  port?: string;
  baudRate?: number;
  lights?: LightConfig[];
}

interface LightContext {
  address: number;
  displayName: string;
}

export class LubaPlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service;
  public readonly Characteristic: typeof Characteristic;

  private readonly accessories = new Map<string, PlatformAccessory>();
  private readonly config: LubaPlatformConfig;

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

  private overridesByAddress(): Map<number, LightConfig> {
    const map = new Map<number, LightConfig>();
    for (const entry of this.config.lights ?? []) {
      if (typeof entry.address === 'number') {
        map.set(entry.address, entry);
      }
    }
    return map;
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
    });
    link.onError((err) => this.log.error('Serial link error:', err.message));

    try {
      await link.open();
    } catch (err) {
      this.log.error(`Could not open serial port "${path}":`, err instanceof Error ? err.message : err);
      return;
    }
    this.log.info(`Opened DALI-2 USB on ${path}`);

    const transport = new LubaTransport(link, (msg) => this.log.debug('LUBA decode:', msg));
    const gateway = new DaliGateway(transport);

    let addresses: number[];
    try {
      addresses = await gateway.discover();
    } catch (err) {
      this.log.error('DALI discovery failed:', err instanceof Error ? err.message : err);
      return;
    }
    this.log.info(`Discovered ${addresses.length} DALI device(s): [${addresses.join(', ')}]`);

    this.syncAccessories(addresses, gateway);
  }

  private syncAccessories(addresses: number[], gateway: DaliGateway): void {
    const overrides = this.overridesByAddress();
    const activeUuids = new Set<string>();

    for (const address of addresses) {
      if (address < MIN_SHORT_ADDRESS || address > MAX_SHORT_ADDRESS) {
        continue;
      }
      const override = overrides.get(address);
      if (override?.exclude) {
        this.log.info(`Skipping excluded DALI address ${address}`);
        continue;
      }

      const uuid = this.api.hap.uuid.generate(`${PLUGIN_NAME}:dali:${address}`);
      activeUuids.add(uuid);
      const displayName = override?.name ?? `DALI Light ${address}`;
      const context: LightContext = { address, displayName };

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
        this.log.info(`Added DALI Light ${address} ("${displayName}")`);
      }

      new LubaLightAccessory(this, accessory, gateway.getLight(address));
    }

    // Prune cached accessories that are no longer present on the bus.
    for (const [uuid, accessory] of this.accessories) {
      if (!activeUuids.has(uuid)) {
        this.log.info(`Removing stale accessory "${accessory.displayName}"`);
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        this.accessories.delete(uuid);
      }
    }
  }
}
