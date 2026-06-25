---
name: dali-probe
description: Run and interpret a hardware smoke test against a connected Lunatone DALI-2 USB device. Use when asked to probe the DALI bus, test against real hardware, check whether the bus is powered, list/discover DALI devices, or diagnose why discovery finds nothing.
---

# dali-probe

Drive `scripts/probe.ts` against a physically connected DALI-2 USB and interpret
the result. This is the end-to-end check below the Homebridge/HomeKit layer.

> **Note:** the DALI-2 USB normally lives on the **Raspberry Pi 5** (plugged into the
> **real home DALI bus**, which has its own supply) where Homebridge uses it. To run
> this probe from the Mac you must physically move the USB to the Mac first — and it
> can't be on both at once. For an on-Pi end-to-end check, prefer the `deploy-to-pi`
> skill instead.

## Steps

1. **Find the port.** On macOS it is usually `/dev/cu.usbmodem*`:
   ```sh
   ls /dev/cu.usbmodem* 2>/dev/null
   ```
   You can also omit the port and let the script auto-detect (matches Lunatone
   VID `17b5`). Prefer the `cu.` device over `tty.` on macOS.

2. **Decide on bus power BEFORE running.** This is a safety decision:
   - If the line has **no external DALI power supply**, pass `--enable-bus-power`
     so the adapter powers the bus from its integrated 30mA supply.
   - If an **external supply exists**, do NOT pass it — two active supplies on one
     bus conflict. When unsure, ask the user.
   - **The real home DALI bus has its own supply**, so when probing against it do
     **not** pass `--enable-bus-power`. (`--enable-bus-power` was only for the old
     bench setup that had no external supply.)

3. **Run:**
   ```sh
   npx tsx scripts/probe.ts /dev/cu.usbmodemXXXX [--enable-bus-power]
   ```

4. **Bus monitoring check (optional):** add `--monitor` to skip the blink test and
   instead dump every DALI frame observed on the bus, decoded
   (`RX <addr> <data> {target} dapc|command=<value> (level-changing)`). Runs until
   Ctrl-C — start it with `run_in_background`, ask the user to actuate another DALI
   controller on the bus (e.g. a wall switch/dimmer in the house), then read the
   output file. It also enables received-frame events on the device (EventFilter),
   which the plugin needs for live bus monitoring.

## Interpreting output

- **"Bus voltage error: the DALI bus is not powered"** → no bus voltage. Either
  re-run with `--enable-bus-power` (no external supply) or have the user enable
  external power. This is the #1 cause of "found 0 devices".
- **"Found N device(s): [...]"** → discovered commissioned short addresses. Zero
  with no voltage error usually means devices aren't commissioned (assign short
  addresses via DALI Cockpit).
- **Levels** print per device; the probe then blinks the first device.
- A level read mid-fade shows an intermediate value, and low brightness clamps to
  the driver's configured DALI **min level** — both are device-side, not bugs.

## Notes

- The probe needs no Homebridge; it builds the real serial→LUBA→DALI→gateway stack.
- The bus-power setting persists in the device across reconnects.
- For deeper protocol inspection, the LUBA spec lives in `reference/LUBA_Protocol_EN.pdf`
  (read via `pdftotext -layout`, it is image-based).
