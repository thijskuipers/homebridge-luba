/**
 * Interface-level (non-DALI) control of the LUBA device itself: reading/writing
 * settings and reading DALI line status. Kept separate from DaliGateway, which
 * owns DALI light operations.
 *
 * Settings (LUBA Protocol §2.4.1) are three bytes: [Mode, EventFilter,
 * HardwareSettings]. HardwareSettings bit 7 toggles the integrated, switchable
 * bus power supply (only on devices whose descriptor advertises it).
 *
 * Line status (§2.4.2) bit 7 of the status byte indicates a bus voltage error.
 */
import { LubaCommand } from './commands.js';
import { LubaTransport } from './transport.js';
import { Logger, NO_OP_LOGGER } from '../logging.js';

const BUS_POWER_BIT = 0x80;
const BUS_VOLTAGE_ERROR_BIT = 0x80;

/**
 * EventFilter bits (LUBA Protocol §2.4.1) — each set bit DEACTIVATES a class of
 * EVENT MESSAGEs. Type-1 "answer to a sent frame" events have no filter bit and
 * are always delivered, so filtering never breaks the query path.
 */
const EVENT_FILTER_ALL_OFF = 0x80;
const EVENT_FILTER_SENT_OFF = 0x40; // own-TX "frame sent" events
const EVENT_FILTER_RECEIVED_OFF = 0x20; // frames received from the bus
const EVENT_FILTER_TICK_OFF = 0x08; // tick bytes in event data
const EVENT_FILTER_LINE_OFF = 0x04; // line byte in event data

export interface LubaSettings {
  mode: number;
  eventFilter: number;
  hardware: number;
}

export class LubaInterface {
  constructor(
    private readonly transport: LubaTransport,
    private readonly log: Logger = NO_OP_LOGGER,
  ) {}

  /** Read the interface settings (Mode / EventFilter / HardwareSettings). */
  async readSettings(): Promise<LubaSettings> {
    const frame = await this.transport.request(
      LubaCommand.ReadWriteSettings,
      [],
      (f) => f.command === LubaCommand.AnswerReadWriteSettings,
    );
    return { mode: frame.data[0], eventFilter: frame.data[1], hardware: frame.data[2] };
  }

  /** Write all three settings bytes, returning the device's echoed result. */
  async writeSettings(settings: LubaSettings): Promise<LubaSettings> {
    const frame = await this.transport.request(
      LubaCommand.ReadWriteSettings,
      [settings.mode, settings.eventFilter, settings.hardware],
      (f) => f.command === LubaCommand.AnswerReadWriteSettings,
    );
    return { mode: frame.data[0], eventFilter: frame.data[1], hardware: frame.data[2] };
  }

  /**
   * Enable or disable the integrated bus power supply, preserving the other
   * settings. Returns true if the device reports bus power on afterwards.
   */
  async setBusPower(on: boolean): Promise<boolean> {
    const current = await this.readSettings();
    const hardware = on
      ? current.hardware | BUS_POWER_BIT
      : current.hardware & ~BUS_POWER_BIT;
    const result = await this.writeSettings({ ...current, hardware });
    const enabled = (result.hardware & BUS_POWER_BIT) !== 0;
    this.log.debug(`setBusPower(${on}) -> hardware=0x${result.hardware.toString(16)} enabled=${enabled}`);
    return enabled;
  }

  /**
   * Configure the EventFilter for bus monitoring: enable events for DALI frames
   * received from the bus (with tick + line bytes, which the event parsers'
   * data layout assumes) and suppress events for our own transmitted frames, so
   * the monitor never reacts to commands this plugin sent itself. Preserves the
   * other settings. Returns true if the device's echo confirms received-frame
   * events are enabled.
   */
  async enableBusMonitorEvents(): Promise<boolean> {
    const current = await this.readSettings();
    const eventFilter =
      (current.eventFilter &
        ~(EVENT_FILTER_ALL_OFF |
          EVENT_FILTER_RECEIVED_OFF |
          EVENT_FILTER_TICK_OFF |
          EVENT_FILTER_LINE_OFF)) |
      EVENT_FILTER_SENT_OFF;
    const result = await this.writeSettings({ ...current, eventFilter });
    const enabled = (result.eventFilter & (EVENT_FILTER_ALL_OFF | EVENT_FILTER_RECEIVED_OFF)) === 0;
    this.log.debug(
      `enableBusMonitorEvents -> eventFilter=0x${result.eventFilter.toString(16)} ` +
        `received-events=${enabled ? 'on' : 'off'}`,
    );
    return enabled;
  }

  /** True if the DALI line currently reports a bus voltage error (no power). */
  async hasBusVoltageError(line = 0): Promise<boolean> {
    const frame = await this.transport.request(
      LubaCommand.ReadStatus,
      [line],
      (f) => f.command === LubaCommand.AnswerReadStatus,
    );
    // status byte is the 6th data byte (index 5) when present
    if (frame.data.length < 6) {
      this.log.debug(`hasBusVoltageError(line ${line}): short status answer, assuming no error`);
      return false;
    }
    const error = (frame.data[5] & BUS_VOLTAGE_ERROR_BIT) !== 0;
    this.log.debug(`hasBusVoltageError(line ${line}) -> ${error} (status=0x${frame.data[5].toString(16)})`);
    return error;
  }
}
