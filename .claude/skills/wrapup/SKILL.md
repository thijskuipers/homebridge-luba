---
name: wrapup
description: End-of-session housekeeping for homebridge-luba — verify CLAUDE.md, README.md, and CHANGELOG.md reflect the work done this session, confirm the package.json version was bumped, and offer to commit. Use when asked to wrap up, finish/close out the session, or tidy/finalize the docs before stopping.
---

# wrapup

Run this at the end of a working session to keep the docs and version in sync with
what actually changed, so the repo stays self-describing and deploys stay traceable
in the Homebridge logs. Work through the steps in order; fix drift as you find it
rather than just reporting it.

## Steps

1. **Review what changed this session.** Establish the diff to reason about:
   ```sh
   git status
   git diff --stat
   git log --oneline -15
   ```
   List the behavior-, config-, or architecture-affecting changes. Trivial edits
   (typos, comments) don't need doc updates; new files/layers, new config options,
   new device types, and protocol changes do.

2. **CLAUDE.md.** Check it still matches reality, especially the **Architecture**
   layer map (every `src/**` file listed with a one-line role), **"Adding a new
   device type"**, **Scope** (vN milestones), and **Conventions**. If a module was
   added, moved, or changed responsibility, update the matching line.

3. **README.md.** Check the user-facing surface against the code and
   `config.schema.json`: **Features**, the **Configuration** table, the **Device
   overrides** / **Group overrides** tables, the **On/Off command variants** tables,
   and the **How it works** architecture diagram. Any new or renamed config key must
   appear in both `config.schema.json` and the README table.

4. **CHANGELOG.md.** Ensure there's an entry covering this session's changes under
   the current version, in [Keep a Changelog](https://keepachangelog.com) style
   (`### Added` / `### Changed` / `### Fixed`). Newest version on top; date in
   `YYYY-MM-DD`. Keep the top entry's version equal to `package.json`.

5. **Version bump check.** The repo rule is **bump the patch/revision in
   `package.json` on every change**. Confirm it was bumped for this session's work
   (`git diff master -- package.json`, or compare against the last commit). If it
   wasn't, bump it now and align the CHANGELOG top entry to the new version.

6. **Commit reminder.** Remind the user the doc/version changes can be committed on
   the **current branch** (branch first if still on `master`). This repo is
   **local-only**: never push, open a PR, or publish. Only commit when the user asks;
   don't merge to `master` until they say so.

## What this skill does NOT do

- **No lint/build/test.** Those are the separate pre-"done" habit
  (`npm run lint && npm run build && npm test`) — run them when finishing a code
  change, not as part of wrapup.
- **No publish/release.** Publishing to npm, tagging, pushing a public repo, or
  applying for Homebridge Verified stays gated until the user explicitly says it's
  ready.
