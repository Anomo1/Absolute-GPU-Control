<p align="center">
  <img src="docs/banner.png" alt="Absolute GPU Control: turn a website's 3D down, or off, one site at a time" width="100%">
</p>

<p align="center">
  <a href="https://github.com/Anomo1/Absolute-GPU-Control/releases/latest/download/absolute-gpu-control.zip"><b>Download</b></a> ·
  <a href="#install">Install</a> ·
  <a href="#questions">Questions</a> ·
  <a href="#what-it-cannot-do">Limits</a> ·
  <a href="https://anomo1.github.io/Absolute-GPU-Control/">Website</a>
</p>

<p align="center">
  <a href="https://github.com/Anomo1/Absolute-GPU-Control/actions/workflows/test.yml"><img src="https://github.com/Anomo1/Absolute-GPU-Control/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <a href="https://github.com/Anomo1/Absolute-GPU-Control/releases/latest"><img src="https://img.shields.io/github/v/release/Anomo1/Absolute-GPU-Control?color=0d2226&label=release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/manifest-v3-0d2226" alt="Manifest V3">
</p>

**Absolute GPU Control is a free browser extension that blocks WebGL and WebGPU, or limits the frame rate,
on the websites you choose.** Use it when a site makes your fans spin or drains your battery for a 3D
background you never asked for. It runs in Chrome, Edge, Brave, Opera and Opera GX.

<p align="center">
  <img src="docs/demo.gif" width="760" alt="A bike shop with a spinning 3D wheel. The popup limits it to 5 frames a second, then blocks it. The page never reloads.">
</p>

## What it does

| Setting | What happens on the site |
| :-- | :-- |
| **Allow** | Nothing. The extension does not touch the page. |
| **Limit** | Animation is held to 60, 30, 15 or 5 frames a second. The site still works. |
| **Block** | WebGL and WebGPU are refused. The site sees a computer without a usable GPU. |

- **Live.** Changes apply to the open page. Only lifting a block reloads it, and only if it stopped something.
- **Whole sites.** A rule covers subdomains. A rule for `maps.example.com` beats one for `example.com`.
- **Everywhere else.** Choose what happens on sites without a rule: block everything but your favourite
  game, or the other way round.
- **At a glance.** The badge shows `OFF` or the frame limit. The popup shows the frame rate it measures.
- **Fast.** <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd> blocks or allows the current site. So does the
  right-click menu.
- **Private.** No account, no tracking, no network requests.

<p>
  <img src="docs/popup-limit.png" width="32%" alt="Popup, Limit chosen: held to 30 frames a second">
  <img src="docs/popup-block.png" width="32%" alt="Popup, Block chosen: 3D is off, one attempt stopped">
  <img src="docs/popup-dark.png" width="32%" alt="Popup in dark mode">
</p>

## Install

1. **[Download absolute-gpu-control.zip](https://github.com/Anomo1/Absolute-GPU-Control/releases/latest/download/absolute-gpu-control.zip)** and unpack it.
2. Open `chrome://extensions` (in Opera: `opera://extensions`) and switch on **Developer mode**.
3. Choose **Load unpacked** and pick the unpacked folder. Keep the folder: the browser runs it from there.

<details>
<summary><b>Coming from version 4.0?</b></summary>

Replace the files in the folder you loaded before with the new ones, then press the reload arrow on the
extensions page. Your blocked sites come along. If you load a different folder, the browser treats it as a
new extension and starts with an empty list.

</details>

## Compared with other ways

| | One site only | Keeps the site usable | No restart |
| :-- | :-: | :-: | :-: |
| **Absolute GPU Control** | Yes | Yes, with Limit | Yes |
| Turning off hardware acceleration in the browser | No | Often slower | No |
| Starting Chrome with `--disable-3d-apis` | No | 3D is gone everywhere | No |
| Closing or suspending the tab | Yes | No | Yes |

## Questions

### How do I disable WebGL on one website only?

Install Absolute GPU Control, open the website and choose Block. WebGL and WebGPU are then refused on that site and its subdomains, and keep working everywhere else. Chrome itself only has switches for the whole browser.

### How do I limit the frame rate (FPS) of a website?

Choose Limit and pick 60, 30, 15 or 5 frames a second. The site keeps working and draws less often. It works on pages that animate with requestAnimationFrame, as most do.

### A website uses too much GPU or makes my fans loud. What can I do?

Start with Limit at 30. If the 3D is only decoration, choose Block. Both work at once, without reloading the page.

### How do I block 3D everywhere except on a few sites?

Set All other sites to Block, then open each site you trust and choose Allow.

### Is this the same as turning off hardware acceleration?

No. Turning off hardware acceleration affects every site and moves the work to your processor. This extension stops or slows the 3D work itself, for the sites you choose. Video and page scrolling still use the GPU.

### Which browsers does it work in?

Chromium browsers from version 119: Chrome, Edge, Brave, Opera and Opera GX. It is tested in Chromium. Firefox and Safari are not supported.

### Is it free, and does it collect data?

It is free, the source is public, and it makes no network requests. Your settings stay in your browser.

## What it cannot do

- It controls WebGL, WebGPU and animation frames. Video, CSS effects and scrolling still use the GPU.
- A frame from another site (an embedded game, for example) can draw for a moment before Block or Limit
  reaches it.
- Code in a worker that the site loads from its own address cannot be limited. Under Block it cannot
  draw on the page, but it can still use the GPU for calculations.
- A page that was open before you changed its setting can hold on to parts the extension never saw, such
  as a worker that was already running. The popup then offers a reload.
- It saves heat and battery. It is not a privacy or security tool: a page that wants to get around it can.

## How it works

Chrome runs [`engine.js`](extension/page/engine.js) in the page before the page's own scripts, but only
on sites with a setting. Under Block, `getContext("webgl")` returns `null` and `requestAdapter()` finds
nothing, as on a computer with no usable GPU, so sites can show the fallback they already have. 3D that was
running loses its context at the next draw.

[`rules.js`](extension/lib/rules.js) decides which setting applies where, and
[`background.js`](extension/background.js) saves it and passes it to open pages. The
[design notes](docs/DESIGN.md) explain the choices.

`npm run compare` opens a blocked page that tries ten ways to reach the GPU: WebGL 1 and 2, WebGPU,
workers, blank frames and so on.

| Ways still open | 4.0 | 4.1 |
| :-- | :-: | :-: |
| On a blocked page | 6 of 10 | 0 of 10 |
| In an embedded frame from another site, once loaded | 10 of 10 | 0 of 10 |

## Help out

Found a site that breaks or slips through? [Report it](https://github.com/Anomo1/Absolute-GPU-Control/issues/new/choose).
To change the code, read [CONTRIBUTING.md](CONTRIBUTING.md). Changes are listed in the
[changelog](CHANGELOG.md).

The popup is set in [Barlow Semi Condensed](https://github.com/jpt/barlow) by The Barlow Project Authors,
under the [SIL Open Font License](extension/popup/fonts/OFL.txt).
