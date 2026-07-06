# Changelog

All notable changes to **homebridge-luba** are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Versions below are the in-repo `package.json` bumps that make each change traceable
in the Homebridge logs; see [RELEASING.md](RELEASING.md) for which of them were
actually published to npm.

## [0.5.8] – 2026-07-06

### Added
- **npm/CI badges in README.md** — npm version, CI status, supported Node version,
  and license, linking to the published package and workflow.

## [0.5.7] – 2026-07-06

### Added
- **npm publish pipeline.** A GitHub Release now triggers
  `.github/workflows/publish.yml`, which re-runs lint/build/test and publishes to npm
  using **Trusted Publishing (OIDC)** — no stored npm token. Every release published
  this way carries an npm **provenance attestation**, letting users verify the
  package was built from this exact public source commit. See `RELEASING.md` for the
  release runbook and the one-time bootstrap needed to claim the package name.
- **`SECURITY.md`** added with a private vulnerability-reporting channel.

## [0.5.6] – 2026-07-03

### Changed
- **Package description** made more generic: "Control DALI devices via Lunatone's
  LUBA protocol from HomeKit." (was specific to lights and the DALI-2 USB adapter).

## [0.5.5] – 2026-07-03

### Added
- **GitHub issue and PR templates.** Bug reports prompt for plugin/Homebridge/Node
  versions, hardware config (adapter, bus power, DALI device types), a config snippet,
  and debug log output. Feature requests ask for the HomeKit goal, DALI device type,
  and whether the reporter has hardware to test. The PR checklist covers lint/build/test,
  version bump, CHANGELOG entry, layer boundaries, and hardware verification.

## [0.5.4] – 2026-07-03

### Changed
- **Repository cleaned up for public GitHub publication.** Personal developer
  tooling (IDE settings, static-analysis config, Claude Code hooks and skills) is
  no longer tracked; the `.gitignore` now covers these wholesale so they can't be
  re-added. `package.json` gains `author` and `homepage` fields and includes
  `CHANGELOG.md` in the published `files` list. A GitHub Actions CI workflow runs
  lint + build + test against Node 22 and 24 on every push and pull request.
- **`reference/REFERENCES.md` added** — a tracked contributor index of the
  local-only Lunatone PDFs and LUBADevKit with sources and external references.

## [0.5.3] – 2026-06-30

### Fixed
- **Window covering no longer gets stuck in the wrong state on reversal.** The drive
  direction was derived from the cached `currentPosition`, which only updated when the
  travel timer fired — so tapping Open/Close mid-travel could resolve to "stopped" and
  silently fail to drive the motor. Direction is now derived from the target alone
  (`directionForTarget`) and the accessory always issues the drive, so a reversal always
  moves the screen.
- **The Stop control stays available for the full travel.** The moving-state window is
  now extended by a margin past `travelTimeSeconds` so the Home app keeps showing **Stop**
  until the screen has truly reached its end stop (set `travelTimeSeconds` to the measured
  full travel time).

### Added
- **Window covering self-corrects its HomeKit state from the bus.** Contrary to the
  earlier assumption, a Lunatone Jalousie *does* report its drive direction via
  `QUERY ACTUAL LEVEL` (hardware-verified: RECALL MAX parks the actual level at the
  device's max ⇒ open, RECALL MIN at its min ⇒ closed, DALI OFF ⇒ 0). The accessory now
  decodes that (`coverEndForLevel`): state is **seeded correctly at startup** from the
  device's reported level, and the existing bus poll **adopts changes made by an external
  wall controller** — a screen driven up/down by a physical switch is reflected in HomeKit
  within a poll cycle. `updateFromBus` is no longer a no-op.

## [0.5.2] – 2026-06-25

### Fixed
- **The pruned/swapped HAP service is now persisted to the HomeKit cache.** The
  0.5.1 service pruning ran *after* the platform had already written the accessory
  to its cached-accessories file (the persist in `acquireAccessory` happens before
  the per-type accessory configures its services), so a cached Lightbulb swapped for
  a Window Covering reverted on the next restart. The platform now re-persists each
  accessory (`updatePlatformAccessories`) after it is fully configured, in both the
  device and group sync paths, so the new service survives a restart.

## [0.5.1] – 2026-06-25

### Fixed
- **Changing a device's `type` now prunes the stale HAP service.** When a device
  already cached in HomeKit as a Lightbulb is reconfigured (e.g. `type: windowCovering`),
  the accessory no longer keeps the old Lightbulb service alongside the new one — the
  previous controllable service is removed so the accessory exposes only its current
  type. Applies in both directions (and to group lights).

## [0.5.0] – 2026-06-25

### Added
- **DALI Jalousie (window covering) support.** Lunatone DALI Jalousie modules —
  relay interfaces driving blinds / external solar screens — can now be exposed as
  HomeKit **Window Coverings** instead of (broken) lights. Set a device's `type` to
  `windowCovering` in the config: the module is stateless and identifies on the bus
  as a plain DT0 light, so it **cannot be auto-detected** and the override is the only
  way to surface it correctly. The accessory reuses the existing DALI primitives
  (RECALL MAX = open/up, RECALL MIN = close/down, DALI OFF = stop) — no protocol
  changes. Because the hardware reports no position, HomeKit shows Open / Close
  (the slider snaps to 0/100) plus a **Stop** control. Two per-device options:
  `invert` (swap which direction is "open" if a screen runs the wrong way) and
  `travelTimeSeconds` (how long to show the screen "moving" so the Stop control
  appears — a movement indicator only, never used to estimate position; default 20,
  `0` disables it). Tilt and external wall-switch tracking are deferred.

## [0.4.2] – 2026-06-19

### Fixed
- **Excluded / hidden devices already in HomeKit are now removed immediately.**
  Marking a device or group `exclude: true` (or hiding a group member via
  `hideGroupedMembers`) only stopped *re-adding* it — an accessory already cached
  from a previous run was treated like a device that had vanished from the bus, so it
  lingered as a **"No Response"** tile and was only unregistered after the
  `removeMissingAfterDays` grace window (default 7 days). The platform now recognises
  config-driven omissions and unregisters those cached accessories right away, keyed
  by a config-derived set so the removal also fires when the excluded device happens
  to be offline that scan. Devices that genuinely disappear from the bus keep the
  unchanged "No Response" grace behaviour.

## [0.4.1] – 2026-06-18

### Added
- **Real device identity on each HomeKit accessory.** Discovery now reads every
  device's **DALI memory bank 0** (IEC 62386-102) and populates the accessory's
  *Information* screen with the device-unique **Serial Number**, **Firmware** and
  **Hardware** revisions, and a **Model** built from the discovered device type(s)
  plus the device's **GTIN** (e.g. `DALI (DT6) · GTIN 9008390123456`) — kept short so
  it isn't truncated in the iOS Home app.
  Manufacturer now defaults to `Unknown` (a DALI device's maker can't be read from
  the bus) instead of the previous hardcoded `Lunatone`. Reading uses pure DALI
  `READ MEMORY LOCATION` (DTR0/DTR1 + opcode `0xC5`, cross-checked against
  python-dali) over the existing query path; it degrades gracefully (synthetic
  `DALI-<address>` serial) when a device doesn't implement memory bank 0.
- **`manufacturer` / `model` overrides** on `devices` and `groups` config entries,
  to show real names for gear you recognise.
- **`queryDeviceInfo` option** (default `true`) to disable the memory-bank reads, and
  `scripts/probe.ts` now dumps each device's identity for hardware verification.

## [0.3.9] – 2026-06-18

### Changed
- **`internalBusPower` is now authoritative in both directions.** The DALI-2 USB
  remembers its integrated bus-power bit across restarts, so once enabled the supply
  stayed on even after setting the config back to `false`. The plugin now actively
  **turns the integrated supply off** at startup when `internalBusPower` is false
  (the default), so config fully controls it. The probe gains a matching
  `--disable-bus-power` flag alongside `--enable-bus-power`.

### Fixed
- **`scripts/probe.ts` crashed on startup** (`this.log.debug is not a function`):
  it passed a bare callback where `LubaTransport` now expects a `Logger`. It now
  passes a console-backed `Logger`, so the hardware smoke test runs again.

## [0.3.8] – 2026-06-17

### Changed
- **Temporarily-unavailable devices are no longer removed immediately.** Discovery
  runs only at startup, so a device that briefly fails to answer (powered down,
  mid-update, off the bus) used to be unregistered at once — discarding the end
  user's HomeKit room, name and automations. Now such a device is kept and shown as
  **"No Response"** in HomeKit (via `SERVICE_COMMUNICATION_FAILURE`), with a warning
  logged. It is restored automatically if it reappears in a later startup discovery,
  and only unregistered once it has been missing longer than the new
  `removeMissingAfterDays` grace window (default `7`; `0` restores the previous
  immediate-removal behavior). New pure helper `accessories/missingReconcile.ts`
  (`classifyMissing`) holds the keep/remove decision; `accessories/unavailableAccessory.ts`
  attaches the "No Response" handlers. Applies to both device and group accessories.

## [0.3.7] – 2026-06-17

### Added
- **Debug logging across the async messaging paths.** A new layer-neutral `Logger`
  abstraction (`src/logging.ts`) is threaded through the transport, gateway, device,
  link, bus monitor, and the optimistic slider guard — without leaking Homebridge's
  `Logging` type below the platform/accessory layers (the platform injects scoped
  loggers; lower layers depend only on the `Logger` interface). The transport now tags
  every operation with a sequence number and latency so a request can be followed from
  enqueue → write → matched response (or timeout). The bus monitor traces its
  debounce/settle/poll state transitions, and `OptimisticTarget` logs each
  accept/reject decision with a reason (no-target / safety-expired / in-quiet-window /
  matched / no-match) to aid diagnosing the slider feedback loop. All output is at
  `debug` level, so it stays silent unless Homebridge debug mode is enabled.

## [0.3.6] – 2026-06-17

### Added
- This `CHANGELOG.md`, reconstructed from git history, plus a Changelog link in the
  README.

## [0.3.0]–[0.3.4] – 2026-06-15 … 2026-06-16

### Added
- **DALI groups (DT6) as single HomeKit Lightbulbs.** Populated groups auto-expose
  alongside their members; the codec now *encodes* group frames
  (`encodeGroupDapc` / `encodeGroupCommand`) so writes use native group addressing
  (one `100AAAAS` frame, each member self-clamps to its own min/max). A group has no
  readable level, so state is synthesized (brightness = average of members' actual
  levels, On if any member is on) and kept fresh by the bus monitor per-member.
- `hideGroupedMembers` config option to hide the standalone member lights once a group
  is exposed.

### Fixed
- Slider feedback loop: added an `OptimisticTarget` guard plus an interaction quiet
  window so self-set re-reads no longer bounce the brightness slider (0.3.2–0.3.4).
- Propagate HomeKit changes to linked group/member accessories so a member and its
  group stay in sync (0.3.1).

## [0.2.0]–[0.2.3] – 2026-06-12 … 2026-06-14

### Added
- **Live bus monitoring** — external controllers' changes reach HomeKit via
  `BusMonitor` (observe received DALI frames → debounced QUERY ACTUAL LEVEL with
  settle re-queries for fades; group/broadcast fan-out) plus a slow fallback poll.
- **Multiple DALI device-type enumeration** via pure DALI (`QUERY NEXT DEVICE TYPE`,
  with the `0xff`/`0xfe` "multiple"/"none" sentinels).
- Configurable per-light On/Off command variants (device override → platform default
  → built-in default).

### Changed
- Documented bus monitoring and per-device override options in the README.
- Added exemplary Homebridge plugins (unifi-protect, mqttthing) to the reference
  material.

## [0.1.0]–[0.1.8] – 2026-06-05 … 2026-06-12

### Added
- **Initial release: On/Off + Brightness** for individually commissioned DALI short
  addresses (0–63) over the Lunatone LUBA serial protocol, exposed to HomeKit as
  Lightbulbs. Per-device DALI min/max level is queried at discovery and mapped onto
  HomeKit %.
- Serial port auto-detection (Lunatone VID `17b5`) and child-bridge support.
- DALI bus-power handling — `internalBusPower` config to drive the bus from the
  adapter's integrated 30mA supply when no external supply is present — plus the
  device-level interface controller.
- Multi-device-type accessory architecture (abstract base + factory + per-type
  subclasses) to make adding device types straightforward.

### Changed
- Named the LUBA status-byte and DALI address-byte fields instead of inlining magic
  numbers; shared the DALI-answer predicate between matcher and parser.
- Sync the On characteristic when a brightness change turns the light on/off.

### Fixed
- Retry transient serial-open failures (child-bridge restart race).
- Give an actionable error on serial permission denied (`dialout` / udev guidance).
