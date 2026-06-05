/**
 * Per-address light handle exposed to the Homebridge accessory. This is the
 * only surface the accessory depends on (ISP) — it never touches the gateway,
 * transport, framing or serial layers directly.
 */
export interface Light {
  /** DALI short address (0-63) this handle controls. */
  readonly address: number;

  /** Turn the light on (last active level) or off. */
  setOn(on: boolean): Promise<void>;

  /** Set brightness as a HomeKit percentage (0-100). 0 turns the light off. */
  setBrightness(percent: number): Promise<void>;

  /**
   * Query the current arc power level (DALI 0-254), or undefined when the
   * device does not answer / the level is unknown.
   */
  getLevel(): Promise<number | undefined>;
}
