# Absolute GPU Control

## How to
- What: a Manifest V3 extension for Chromium browsers that limits or blocks WebGL and WebGPU per site.
- Install: `npm install`, then `npx playwright install chromium`.
- Run: load `extension/` unpacked on `chrome://extensions`. There is no build step.
- Test: `npm test`. Count open GPU routes: `npm run compare -- <extension folder>`.
- Icons: edit `design/*.svg`, run `npm run icons`. README pictures: `npm run screenshots`.
- Files: see the table in `docs/DESIGN.md`.
- Website: `docs/index.html`, served by GitHub Pages. Its questions are the same as in the README: change both.
- Release: push a tag like `v4.1.0`. The workflow zips `extension/` and publishes it. The zip name must stay
  `absolute-gpu-control.zip`, the download links use it.
- Version: keep `extension/manifest.json`, `package.json` and `CHANGELOG.md` the same, also `softwareVersion` in `docs/index.html`.

## Traps
- `createEngine` in `engine.js` is turned into text for blob workers. It may not use anything outside itself.
- Branded Chrome ignores `--load-extension`. The tests need Playwright's Chromium.
- `navigator.gpu` exists only on secure origins. The tests mark `*.test` as secure with a browser flag.
- Playwright is pinned: the Chromium of 1.66.0 did not start on one Windows PC (side-by-side error).
- A new setting needs an entry in `SETTINGS` (lightest to strictest) and a file in `page/settings/`.

## Verify
`npm test`
