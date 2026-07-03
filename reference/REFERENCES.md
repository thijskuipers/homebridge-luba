# Reference Material

This directory contains local-only reference material used during development.
The PDFs and SDK are **not redistributed** in the public repository (licensing +
size) — only this index is tracked. Clone the repo and populate the folder yourself
using the sources below.

## Local files

### `LUBA_Protocol_EN.pdf` · `LUBA_Protocol_EN.txt`

Lunatone's **LUBA serial protocol specification** — the blueprint for the LUBA
frame format, command set, and event-message layout implemented in
`src/luba/{frame,transport,commands}.ts`. The `.txt` file is a `pdftotext -layout`
extract used for text search during development.

**Source:** Lunatone — the German edition is available directly at
[LUBA\_Protocol\_GER.pdf](https://www.lunatone.com/wp-content/uploads/2021/04/LUBA_Protocol_GER.pdf);
the local file is the English edition (`_EN.pdf`), which may be available at the
same path with `GER` replaced by `EN`.

---

### `24138215_DALI-2_USB30mA_EN_D0114.pdf`

Lunatone **DALI-2 USB (30 mA) hardware datasheet** — covers the USB adapter's
electrical specs, the integrated bus-power supply, and the USB device descriptor
(VID `17b5` / PID `0201`).

**Source:** Lunatone (document code `D0114`, full number `24138215`). Available
from [lunatone.com](https://www.lunatone.com) product page for the DALI-2 USB.

---

### `Jalousie/DALI_Jalousie_EN_D0029.pdf` · `Jalousie/DALI_Jalousie_EN_D0029.txt`

Lunatone **DALI Jalousie module datasheet** — describes the relay interface that
drives blinds and external solar screens, its DALI addressing as a DT0 device,
and the `RECALL MAX` / `RECALL MIN` / `OFF` drive semantics implemented in
`src/accessories/lubaWindowCovering.ts`.

**Source:** Lunatone (document code `D0029`). Available from
[lunatone.com](https://www.lunatone.com).

---

### `lubadevkit_V1.3.0/`

Lunatone's **LUBADevKit v1.3.0** — a Python `SimpleCLIDemo` application and
`luba_protocol` package; the reference implementation the LUBA framing was
validated against.

**Source:** Lunatone (shipped with the DALI-2 USB hardware or available from their
developer resources). Version `1.3.0` was used during development.

---

## External sources

These are publicly accessible and referenced from `CLAUDE.md`:

| Source | URL | Used for |
|--------|-----|----------|
| **python-dali** | https://github.com/sde1000/python-dali | Raw DALI opcodes and semantics (IEC 62386). A transport-independent open-source DALI library — used to cross-check commands, query opcodes, and memory-bank-0 read sequences. |
| **@lunatone/node-red-dali** | https://www.npmjs.com/package/@lunatone/node-red-dali | Lunatone's Node-RED DALI nodes (HTTP/WebSocket API, not LUBA). Useful as a feature-completeness reference for capabilities beyond v1 (colour, scenes, inputs). |
| **homebridge-unifi-protect** | https://github.com/hjdhjd/homebridge-unifi-protect | Exemplar Homebridge dynamic platform plugin — reference for accessory reconciliation and fail-soft event handling patterns. |
| **homebridge-mqttthing** | https://github.com/arachnetech/homebridge-mqttthing | Exemplar Homebridge accessory plugin spanning many HAP service types — reference for mapping diverse device types and flexible config schemas. |
