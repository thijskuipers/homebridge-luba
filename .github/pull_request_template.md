## What and why

<!-- One paragraph: what changed and the motivation behind it. -->

## Checklist

- [ ] `npm run lint && npm run build && npm test` all pass
- [ ] Patch version bumped in `package.json`
- [ ] `CHANGELOG.md` entry added under a new version heading
- [ ] Layer boundaries respected (`dali/` ↔ `luba/` don't cross-import; accessories don't import transport/framing)
- [ ] New protocol or gateway changes have tests in `test/`
- [ ] Hardware tested? (yes / no / N/A)
