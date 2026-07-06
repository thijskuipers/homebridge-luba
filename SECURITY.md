# Security Policy

## Supported Versions

`homebridge-luba` is pre-1.0 and released as a single rolling `latest` version.
Only the most recently published version is supported; there is no separate
long-term-support branch.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report privately via
[GitHub Security Advisories](https://github.com/thijskuipers/homebridge-luba/security/advisories/new)
for this repository. Include:

- A description of the vulnerability and its potential impact.
- Steps to reproduce, if possible.
- The plugin version, Homebridge version, and Node.js version involved.

You should expect an initial response within a few days. If a fix is needed, it will
be released as a new npm version with a corresponding `CHANGELOG.md` entry; the
advisory will be credited unless you ask otherwise.

## Scope Notes

This plugin communicates with a DALI-2 USB device over a local serial connection and
does not make outbound network calls. The most relevant risk surface is the config
Homebridge passes in (`config.schema.json`) and the local serial port permissions
documented in [README.md](README.md#serial-port-access-linux).
