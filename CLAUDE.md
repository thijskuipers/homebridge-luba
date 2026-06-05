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
platform / platformAccessory  ->  gateway  ->  { dali/codec, luba/transport }  ->  { luba/frame, luba/link }
```

- `src/luba/link.ts` — `SerialLink` interface + serialport impl + `autodetectPort`. Only place that touches hardware I/O.
- `src/luba/frame.ts` — pure LUBA (de)serialization (`'Y'` guard + XOR checksum). No I/O.
- `src/luba/transport.ts` — sends frames, parses RX stream, serializes ops, correlates request→response.
- `src/luba/device.ts` — `LubaInterface`: device-level commands (settings/bus power, line status). Not DALI.
- `src/dali/codec.ts` + `dali/commands.ts` — pure DALI 16-bit frame encoding + opcodes. Knows nothing about LUBA.
- `src/gateway/daliGateway.ts` — adapter joining DALI↔LUBA; owns discovery; emits per-address `Light` handles.
- `src/platform.ts` / `platformAccessory.ts` — Homebridge only; depend on `gateway`/`Light`, never on serial/framing.

Tests use `test/fakeLink.ts` (a fake `SerialLink`) so the whole stack is testable
without hardware. Add tests alongside any protocol/gateway change.

## Conventions

- Match the existing layer boundaries — don't let DALI import LUBA or vice versa.
- Homebridge-Verified standards are a hard requirement: fail soft (never throw out
  of startup / event handlers), config schema stays in sync, no postinstall/analytics.
- `.js` import extensions (Node16 module resolution), even from `.ts` files.

## Hardware gotchas (learned the hard way)

- **Bus power:** the DALI-2 USB's integrated 30mA supply is OFF by default. With no
  bus voltage, discovery silently finds 0 devices and `READ STATUS` reports a bus
  voltage error. Use config `internalBusPower: true` (or probe `--enable-bus-power`).
  NEVER enable it if an external DALI supply is present (two-supply conflict).
- **Port / VID:** Lunatone DALI-2 USB is VID `17b5` (PID `0201`), manufacturer
  "Lunatone". On macOS it enumerates as `/dev/cu.usbmodem*` (and `tty.usbmodem*`).
- **Min level / fade:** low brightness % clamps to the driver's configured DALI min
  level (device-side, set in DALI Cockpit), and reads during a fade show intermediate
  values. Our encoding is correct (`100% → 254` exact).
- **Reference PDFs are image-based** — read them with `pdftotext -layout <pdf> out.txt`
  (poppler), not the Read tool, which can't render them here.

## Scope

- v1: On/Off + Brightness for individual commissioned short addresses (0–63).
- Deferred: DALI groups, colour/tunable white (DT8), live bus monitoring, commissioning.
- Devices must already be commissioned (short addresses assigned via DALI Cockpit).

## Publishing

Do NOT publish to npm, create releases, push a public repo, or apply for Homebridge
Verified until the user explicitly says it's ready. Hardware + end-to-end testing
gate it. The goal is standards-compliance, not shipping early.

## Reference material

`reference/` (Lunatone PDFs + the Python LUBADevKit, the protocol blueprint) is kept
locally but git-ignored — do not rely on it being in the published repo.

For **future feature ideas** beyond v1, mine the npm package `@lunatone/node-red-dali`
(Node-RED nodes for Lunatone DALI) for what capabilities exist and how they're
modelled. Caveat: it uses the Lunatone **IoT gateway web API (HTTP/WebSocket)**, not
USB serial LUBA — port the *features*, not the transport. Our equivalents are built
on LUBA DALI frames/macros.
