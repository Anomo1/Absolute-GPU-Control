# Changelog

Versions follow [SemVer](https://semver.org).

## 4.1.0 (2026-12-16)

### Added
- Limit: hold a site to 60, 30, 15 or 5 frames a second.
- A setting for all other sites, with your own rules as exceptions.
- Settings apply to open pages at once, without a reload.
- The popup shows the measured frame rate, or how many attempts were stopped.
- Keyboard shortcut Alt+Shift+G.
- Undo after removing a site.
- Light and dark popup, new icon.
- Tests in a real browser.

### Fixed
- WebGPU was never blocked.
- WebGL stayed open in workers, in blank frames and in frames from other sites.
- The badge and the popup called a subdomain allowed while its parent domain was blocked.
- The page could reload before a new rule was ready, so the first load was not blocked.
- The add field accepted text that is not a site.

### Changed
- `www.example.com` and `example.com` are now one rule. The 4.0 list is converted automatically.
- Block no longer deletes `WebGLRenderingContext`. Pages see what a computer without a usable GPU shows.
- Nothing is printed in the page console any more.
- The source is in the repository as files instead of a zip.
- Needs Chromium 119 or newer.
