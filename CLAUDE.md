# CLAUDE.md

Context for Claude Code when working in this repo.

## What this is

A Homebridge plugin that controls DALI lights through a **Lunatone DALI-2 USB**
device using Lunatone's **LUBA** serial protocol, exposing each light to HomeKit.
TypeScript, dynamic platform plugin.

## Commands

```sh
npm run build      # tsc -> dist/
npm test           # node:test via tsx, no hardware required
npm run lint       # eslint src
npm run watch      # tsc --watch
npx tsx scripts/probe.ts [port] [--enable-bus-power]   # hardware smoke test
```

Node engines: `^22 || ^24`. Always run lint + build + test before considering a
change done.

## Architecture (keep these layers independent)

DALI and LUBA are two **independent** protocols; LUBA only carries opaque DALI
frame bytes. Dependencies point inward:

```
platform / accessories/*  ->  gateway  ->  { dali/codec, luba/transport }  ->  { luba/frame, luba/link }
```

- `src/luba/link.ts` — `SerialLink` interface + serialport impl + `autodetectPort`. Only place that touches hardware I/O.
- `src/luba/frame.ts` — pure LUBA (de)serialization (`'Y'` guard + XOR checksum). No I/O.
- `src/luba/transport.ts` — sends frames, parses RX stream, serializes ops, correlates request→response.
- `src/luba/device.ts` — `LubaInterface`: device-level commands (settings/bus power, line status). Not DALI.
- `src/dali/codec.ts` + `dali/commands.ts` — pure DALI 16-bit frame encoding/decoding + opcodes + `DaliDeviceType`. Knows nothing about LUBA.
- `src/gateway/daliGateway.ts` — adapter joining DALI↔LUBA; owns discovery (presence + device type + min/max level + group membership + memory-bank-0 identity). HomeKit-agnostic: speaks raw DALI levels (0–254), never HomeKit %. `queryIdentity` reads the device's GTIN/serial/firmware/hardware from **DALI memory bank 0** (pure DALI: DTR1/DTR0 special commands via `encodeSpecialCommand` + `READ MEMORY LOCATION` 0xC5, the gear auto-increments DTR0; opcodes/offsets cross-checked against python-dali). Fail-soft — returns `undefined` when bank 0 isn't implemented.
- `src/gateway/eventMessage.ts` — parsing of LUBA EVENT MESSAGEs: answers to sent frames (type 1) and DALI frames received from the bus (type 2).
- `src/gateway/busMonitor.ts` — `BusMonitor`: reacts to other controllers' bus traffic (observe → debounced QUERY ACTUAL LEVEL with settle re-queries for fades; group/broadcast fan-out) plus a slow fallback poll; reports raw levels via `onLevel`.
- `src/gateway/daliDevice.ts` — the gateway's device model the accessory layer depends on: `DaliControl` (raw on/off/level), `DiscoveredDevice`, `DaliDevice`, `LevelRange`.
- `src/accessories/` — Homebridge only. `lubaAccessory.ts` (abstract base: `configureInfo`/`acquireService`), `accessoryServices.ts` (`buildAccessoryInfo` resolves the AccessoryInformation strings from the device's memory-bank-0 `DeviceIdentity` + per-device `manufacturer`/`model` overrides: Manufacturer defaults to `Unknown`, Model = device type(s) + GTIN, SerialNumber = real identification number or `DALI-<address>`), per-type subclasses (`lubaLightbulb.ts`, `lubaWindowCovering.ts` for DALI Jalousie → HAP `Service.WindowCovering`), `accessoryFactory.ts` (`accessoryKindForDevice` + `createAccessory`, dispatch on `DaliDeviceType` / `type` override), `brightness.ts` (per-device %↔level mapper), `windowCovering.ts` (pure cover helpers: `quantizePosition`/`resolveDirection`/`resolveWindowCoveringConfig`), `onOffBehavior.ts` (resolves the configurable on/off command variants: device override → platform default → built-in default), `missingReconcile.ts` (pure `classifyMissing(missingSince, now, graceMs)` → keep/remove for cached accessories absent from discovery), `unavailableAccessory.ts` (`markUnavailable()` attaches HAP `SERVICE_COMMUNICATION_FAILURE` get/set handlers so a missing device shows as "No Response"). Depend on `gateway`/`DaliDevice`, never on serial/framing.
- `src/platform.ts` — Homebridge platform; runs discovery, reconciles accessories, calls the factory. Devices absent from startup discovery aren't dropped immediately: they're kept as HomeKit "No Response" (a `missingSince` stamp persisted in the accessory context) and only unregistered after `removeMissingAfterDays` (default 7; `0` = remove immediately). Reappearing in a later discovery clears the stamp. Accessories *intentionally* omitted by config — `exclude: true` devices/groups and members hidden by `hideGroupedMembers` — are a different case: their cached accessories are unregistered **immediately** (not parked as "No Response"), keyed by an `excludedUuids` set built from config so the removal fires even if the device is also offline that scan.
- `src/logging.ts` — layer-neutral `Logger` abstraction (`debug` only) + `NO_OP_LOGGER`, `scoped(log, name)`, `hex(bytes)`. Cross-cutting leaf any layer may import. Lets the lower layers emit debug traces without importing Homebridge's `Logging` type (Homebridge's logger satisfies `Logger` structurally; the platform injects scoped loggers). Debug logging is silent unless Homebridge debug mode is on.

### Adding a new device type

1. Add the DALI device-type code to `DaliDeviceType` (`dali/commands.ts`) if new.
2. Add an `AccessoryKind` + a `LubaAccessory` subclass (e.g. `lubaSwitch.ts` for DT7
   switching → HAP `Service.Switch`), reusing `DaliControl` (on/off) — no new gateway
   capability needed unless the type needs new DALI commands (e.g. DT8 colour would
   add a `DaliColourControl` capability).
3. Map the type in `accessoryKindForDevice` and instantiate it in `createAccessory`.
4. Extend the `type` override enum in `config.schema.json` + `TypeOverride`.

Tests use `test/fakeLink.ts` (a fake `SerialLink`) so the whole stack is testable
without hardware. Add tests alongside any protocol/gateway change.

## Conventions

- Match the existing layer boundaries — don't let DALI import LUBA or vice versa.
- Homebridge-Verified standards are a hard requirement: fail soft (never throw out
  of startup / event handlers), config schema stays in sync, no postinstall/analytics.
- `.js` import extensions (Node16 module resolution), even from `.ts` files.
- **Avoid magic numbers.** Give protocol constants, opcodes, bit masks/shifts,
  thresholds and byte indices descriptive named `const`s or enums rather than
  inlining bare literals, so the intent is clear at the use site (see the LUBA
  status-byte constants in `gateway/daliGateway.ts` and `dali/commands.ts`).
  Trivially obvious values (e.g. `0`/`1`, a loop index) don't need naming.
- **Logging stays layer-clean.** Below the platform/accessory layers, depend on the
  `Logger` interface from `src/logging.ts`, never Homebridge's `Logging` — take a
  `log: Logger = NO_OP_LOGGER` constructor param and let the platform inject a
  `scoped(this.log, '…')` logger. Traces go to `log.debug` (silent unless Homebridge
  debug mode is on); keep pure modules (codec/frame/eventMessage) logger-free.
- **Bump the version on every change:** increment the patch/revision in
  `package.json` as part of the change, so deploys are traceable in the logs.

## Hardware gotchas (learned the hard way)

- **Bus power:** the DALI-2 USB's integrated 30mA supply is OFF by default. With no
  bus voltage, discovery silently finds 0 devices and `READ STATUS` reports a bus
  voltage error. Use config `internalBusPower: true` (or probe `--enable-bus-power`).
  NEVER enable it if an external DALI supply is present (two-supply conflict). The
  bit persists in the device across restarts, so the config is authoritative both
  ways: `internalBusPower: false` (default) actively turns the supply *off* at
  startup (probe equivalent: `--disable-bus-power`).
- **Port / VID:** Lunatone DALI-2 USB is VID `17b5` (PID `0201`), manufacturer
  "Lunatone". On macOS it enumerates as `/dev/cu.usbmodem*` (and `tty.usbmodem*`).
- **Min level / fade:** each device's configured DALI min/max level (set in DALI
  Cockpit) is queried at discovery; `accessories/brightness.ts` maps HomeKit % onto
  that range (1% → device min, 100% → device max, 0% → off). Reads during a fade show
  intermediate values.
- **Reference PDFs are image-based** — read them with `pdftotext -layout <pdf> out.txt`
  (poppler), not the Read tool, which can't render them here.

## Scope

- v1: On/Off + Brightness for individual commissioned short addresses (0–63). The
  accessory layer is structured (base + factory + per-type subclasses) to add more
  device types; DT7 switching/relay → HomeKit Switch is the documented next type
  (factory currently falls back to Lightbulb for it).
- v0.2: live bus monitoring — external controllers' changes reach HomeKit via
  `BusMonitor` (observe → re-query + fallback poll). The received-frame event layout
  (`[addr, data]` at event data[4..5]) is hardware-verified (probe `--monitor` decoded
  a wall dimmer's group + short-address commands correctly).
- v0.3: DALI groups (DT6) as single HomeKit Lightbulbs. The codec now *encodes*
  group frames (`encodeGroupDapc`/`encodeGroupCommand`, the inverse of the existing
  group decode; bit-for-bit matched to python-dali `GearGroup`). Writes use native
  group addressing (one `100AAAAS` frame; each member self-clamps to its own
  min/max); a group has no readable level, so state is synthesized — brightness =
  average of members' actual levels, On if any member is on, kept fresh by
  `BusMonitor` per-member updates. Populated groups auto-expose alongside members;
  `hideGroupedMembers` hides the standalone members. See `gateway/daliGroup.ts` +
  `accessories/lubaGroupLightbulb.ts`.
- v0.4: per-device identity on the HomeKit accessory. Discovery reads **DALI memory
  bank 0** (`DaliGateway.queryIdentity`, pure DALI READ MEMORY LOCATION via DTR0/DTR1,
  cross-checked against python-dali; bank-0 read hardware-verified on device 7).
  `accessories/accessoryServices.ts:buildAccessoryInfo` maps the `DeviceIdentity` onto
  Serial/Firmware/Hardware; Model = device type(s) + GTIN (base kept short to avoid
  iOS truncation), Manufacturer defaults to `Unknown` (a GTIN can't be mapped to a
  maker name offline). `manufacturer`/`model` config overrides + the `queryDeviceInfo`
  flag (default on) control it.
- v0.5: DALI Jalousie (blinds / external solar screens) as HomeKit **Window Coverings**.
  A Lunatone Jalousie is a relay interface that identifies on the bus as a plain
  DT0 light, so it **can't be auto-detected** — it's surfaced only via the `windowCovering`
  `type` config override (`accessoryKindForDevice` returns it solely for that override).
  No protocol changes: it reuses the existing `DaliControl` primitives — `recallMaxLevel()`
  = drive up (open), `recallMinLevel()` = drive down (close), `setOn(false)` (DALI OFF) =
  stop. HomeKit shows Open/Close (slider snaps 0=closed/100=open) plus a Stop (`HoldPosition`)
  control. See `accessories/lubaWindowCovering.ts` (the `Service.WindowCovering` accessory)
  and `accessories/windowCovering.ts` (pure helpers: `quantizePosition`, `directionForTarget`,
  `coverEndForLevel`, `resolveWindowCoveringConfig`). Per-device config: `invert` (flip
  open/close direction) and `travelTimeSeconds` (the screen's measured full travel time;
  drives the *moving*-state window so the Stop control stays available — never position
  interpolation; default 20, `0` disables).
  - v0.5.1 (state correction): contrary to the original assumption, a Lunatone Jalousie
    **does report its drive direction via QUERY ACTUAL LEVEL** (hardware-verified on the Pi,
    devices 21/22): a narrow configured range (min..max, e.g. **253–254**) where RECALL MAX
    parks the actual level at **max** (drove up), RECALL MIN at **min** (drove down) and DALI
    OFF at **0**. The level reflects the last *command/intent* instantly (not physical travel
    progress). `coverEndForLevel(level, range, invert)` decodes it. The cover's `updateFromBus`
    is no longer a no-op: bus monitoring already polls QUERY ACTUAL LEVEL for every device, so
    the cover **self-corrects HomeKit state from the poll** — including movements made by an
    **external wall controller** (it adopts the observed direction and runs the moving window).
    State is also **seeded once at startup** via `control.getLevel()`. `directionForTarget`
    derives the drive direction from the (quantised) target alone, so a mid-travel reversal no
    longer compares against a stale cached position (the old stuck-state bug). `setTargetPosition`
    always drives; the moving window is extended by `MOVING_WINDOW_MARGIN_MS` so Stop stays
    available for the full real travel.
  - Deferred: proportional positioning (interpolate + auto-stop at any % via OFF; the polled
    level gives reliable end-state/direction but not fractional progress), tilt via `GOTO SCENE`
    profiles (add `GoToScene = 0x10` opcode + `DaliControl.goToScene`), command-level (not just
    level) bus tracking. Note (this home's hardware): the existing wall controller **latches
    UP/DOWN and never sends OFF** (relay holds, so the polled level stays at max/min — which is
    exactly why level-polling corrects it); the planned future controller uses scene recalls
    (single press = full-duration scene, long-hold = ~0.2 s scene to stop on release).
- Deferred: colour/tunable white (DT8), DT7 Switch accessory, switching-only group
  accessories, commissioning, DALI-2 input devices (sensors, part 103 — different
  frame format).
- Devices must already be commissioned (short addresses assigned via DALI Cockpit).

## Publishing

Do NOT publish to npm, create releases, push a public repo, or apply for Homebridge
Verified until the user explicitly says it's ready. Hardware + end-to-end testing
gate it. The goal is standards-compliance, not shipping early.

## Reference material

`reference/` (Lunatone PDFs + the Python LUBADevKit, the protocol blueprint) is kept
locally but git-ignored — do not rely on it being in the published repo.

For **raw DALI semantics** (IEC 62386 opcodes, query response/sentinel values), the
best cross-check is **python-dali** (https://github.com/sde1000/python-dali) — a
high-quality, transport-independent open-source DALI implementation. It's how the
`QUERY NEXT DEVICE TYPE = 0xa7` opcode and the `0xff`="multiple" / `0xfe`="none/end"
device-type sentinels were verified. Not LUBA-specific (no serial framing), so use it
for command/opcode/semantics questions, not transport.

For **future feature ideas** beyond v1, mine the npm package `@lunatone/node-red-dali`
(Node-RED nodes for Lunatone DALI) for what capabilities exist and how they're
modelled. Caveat: it uses the Lunatone **IoT gateway web API (HTTP/WebSocket)**, not
USB serial LUBA — port the *features*, not the transport. Our equivalents are built
on LUBA DALI frames/macros.

For **Homebridge plugin patterns / standards** (dynamic platform structure, child
bridges, config schema, accessory lifecycle, Homebridge-Verified conventions), study
two exemplary plugins — fetch them on demand, don't vendor them:
- **homebridge-unifi-protect** (https://github.com/hjdhjd/homebridge-unifi-protect) —
  a polished, Verified dynamic platform plugin; good reference for accessory
  reconciliation, feature-option config, and robust fail-soft event handling.
- **homebridge-mqttthing** (https://github.com/arachnetech/homebridge-mqttthing) —
  a highly generic accessory plugin spanning many HAP service types; good reference
  for mapping diverse device types onto HAP services and a flexible config schema
  (relevant when we add DT7 Switch / DT8 colour accessories).
