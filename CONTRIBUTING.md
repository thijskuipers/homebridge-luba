# Contributing

Thanks for your interest in improving homebridge-luba.

This project was born out of two personal interests: making a home DALI lighting
setup usable through Apple Home, and exploring what it's like to build a real project
end-to-end with agentic tooling (in this case, Claude Code). Both are ongoing
experiments, and contributions are welcome on either front.

## Prerequisites

- **Node.js 22 or 24** (see `engines` in `package.json`)
- A **Lunatone DALI-2 USB** adapter and commissioned DALI devices are needed for
  hardware testing, but not for building or running the unit tests

## Development setup

```sh
git clone https://github.com/thijskuipers/homebridge-luba.git
cd homebridge-luba
npm install
npm run build
npm test
npm run lint
```

All unit tests run without hardware — they use a fake serial link (`test/fakeLink.ts`)
that exercises the full LUBA/DALI stack in memory.

## Hardware smoke test

To verify against a real device:

```sh
npx tsx scripts/probe.ts /dev/ttyACM0
```

Add `--enable-bus-power` if the DALI bus has no external power supply. **Never** use
this flag when an external supply is already present — two active supplies on one bus
will conflict. See the [DALI bus power](README.md#dali-bus-power) section in the
README.

## Code organisation

The codebase is split into strict layers that don't cross-import:

```
platform / accessories  →  gateway  →  { dali/codec, luba/transport }  →  { luba/frame, luba/link }
```

- **`src/luba/`** — serial framing and device-level commands; the only place that
  touches hardware I/O
- **`src/dali/`** — pure DALI frame encoding/decoding; no I/O, no LUBA
- **`src/gateway/`** — joins DALI ops to LUBA transport; owns discovery and the bus
  monitor
- **`src/accessories/`** — Homebridge/HomeKit only; depends on the gateway, never on
  serial or framing

Keep this layering intact. The reference material in `reference/REFERENCES.md` points
to the Lunatone protocol specs and the external DALI sources the implementation is
built against.

## Making a change

1. **Branch** off `main` for your change.
2. **Write tests** alongside any protocol or gateway change. Accessory-layer changes
   that can be unit-tested should be too.
3. **Bump the patch version** in `package.json` — every change gets a version bump
   so deploys are traceable in the Homebridge logs.
4. **Add a `CHANGELOG.md` entry** under a new version heading following the
   [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.
5. **Pass CI** — `npm run lint && npm run build && npm test` must all be green.
6. Open a pull request against `main` with a clear description of what changed and why.

Publishing a new npm release from an approved change is a separate, maintainer-only
step — see [RELEASING.md](RELEASING.md).

## Homebridge Verified

This plugin aims to meet the
[Homebridge Verified](https://github.com/homebridge/homebridge/wiki/Verified-Plugins)
requirements. Please keep that bar in mind: fail soft (never throw out of startup or
event handlers), keep `config.schema.json` in sync with any new options, and avoid
postinstall scripts or analytics.

## Conventions

- Match the existing layer boundaries — don't let `dali/` import `luba/` or vice versa.
- Name protocol constants, opcodes, bit masks, and byte indices — avoid magic numbers.
- Default to writing no comments; add one only when the *why* is non-obvious.
- Debug traces go to `log.debug` (silent unless Homebridge debug mode is on). Below
  the platform/accessory layers, use the `Logger` interface from `src/logging.ts`,
  never Homebridge's `Logging` type directly.
- `.js` import extensions on all imports, even from `.ts` files (Node16 module
  resolution).

## Questions

Open an issue on GitHub if something is unclear or you want to discuss an approach
before investing time in an implementation.
