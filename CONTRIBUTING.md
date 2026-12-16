# Contributing

There is no build step. Load the `extension` folder with **Load unpacked**, edit, then press the reload arrow
on the extensions page.

```sh
npm install
npx playwright install chromium
npm test
```

The tests open a real Chromium and try every way a page can reach the GPU. A fix for a bug comes with a test
that fails without it.

- [Design notes](docs/DESIGN.md): what each file does and why.
- No runtime dependencies, and no code in pages that have no setting.
- Text in the popup is short and plain: say what happens, not how.
- `npm run icons` and `npm run screenshots` rebuild the pictures. The second needs ffmpeg.
