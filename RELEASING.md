# Releasing

How `homebridge-luba` gets published to npm. This is a maintainer runbook, not a
contributor requirement — see [CONTRIBUTING.md](CONTRIBUTING.md) for the normal
change workflow (branch, tests, version bump, CHANGELOG entry).

## How it works

Publishing happens in CI, triggered by a **GitHub Release**, authenticated with
**npm Trusted Publishing (OIDC)** — see `.github/workflows/publish.yml`. There is no
`NPM_TOKEN` secret: GitHub Actions proves its identity to npm with a short-lived OIDC
token scoped to this repo and workflow, and npm auto-attaches a **provenance
attestation** to the published package. That attestation is what lets anyone verify a
given npm version was built from this exact public source commit by this exact CI run
— see the [authenticity note](#authenticity) below.

The workflow re-runs lint, build, and test before publishing, and refuses to publish
if the release tag doesn't match the `version` in `package.json` (a guard against a
forgotten version bump).

## Cutting a release

1. On `main`, make sure the change already has (per `CONTRIBUTING.md`):
   - a bumped `version` in `package.json`
   - a matching `CHANGELOG.md` entry
2. Draft a new [GitHub Release](https://github.com/thijskuipers/homebridge-luba/releases/new):
   - **Tag:** `vX.Y.Z`, matching `package.json` exactly (e.g. `package.json` at
     `0.5.7` → tag `v0.5.7`).
   - **Title / notes:** summarize the release; the CHANGELOG entry is a good source.
3. Click **Publish release.** This fires `.github/workflows/publish.yml`, which
   lints, builds, tests, and publishes to npm under the `latest` dist-tag.
4. Confirm on npm: `npm view homebridge-luba` should show the new version as
   `latest`, and the package page on npmjs.com should show a **Provenance** badge.

## One-time bootstrap (already done once; kept here for reference)

npm Trusted Publishing has to be configured *on an existing package* — there's no
"pending publisher" for a name that doesn't exist yet (unlike PyPI). The very first
publish is therefore a manual, local, token-based bootstrap:

1. Ensure the maintainer's npmjs.com account exists with **2FA enabled**, and is
   logged in locally (`npm login`).
2. From `main`, run `npm publish --access public` once, locally, to claim the
   `homebridge-luba` name. (This interim publish has no provenance — it's a normal
   local publish, superseded by the next step.)
3. On npmjs.com, open the package → **Settings → Trusted Publishing** → add a GitHub
   Actions publisher for `thijskuipers/homebridge-luba`, workflow
   `.github/workflows/publish.yml`.
4. From then on, every release goes through the **Cutting a release** steps above —
   no local `npm publish` and no stored token, ever again.

## Authenticity

Every version published after the bootstrap step carries an npm **provenance
attestation**: a signed statement, recorded in the public
[Sigstore](https://www.sigstore.dev/) transparency log, that ties the exact published
tarball to the exact GitHub commit and Actions run that built it. This means:

- No maintainer laptop ever produces the artifact users install — CI does, from the
  public source tree.
- Anyone can verify a downloaded package against its claimed origin:
  ```sh
  npm audit signatures
  ```
- The npmjs.com package page shows a green **Provenance** badge linking to the
  build's source commit and workflow run.

If a published version predates the bootstrap (i.e. the interim manual publish),
it will not carry a provenance badge — only releases cut via the GitHub Release flow
do.
