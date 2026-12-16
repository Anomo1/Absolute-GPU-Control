# Design notes

## The job
One click makes a heavy site quiet, without losing the page. Everything else serves that.

## Parts

| File | Job |
| :-- | :-- |
| `extension/lib/rules.js` | Pure logic: site names, which rule wins, which scripts to register |
| `extension/background.js` | The only writer of settings. Registers scripts, updates open tabs, badge |
| `extension/page/engine.js` | Runs in the page. Blocks, limits and counts |
| `extension/page/settings/*.js` | One line each: starts the engine with one setting |
| `extension/page/own-frames.js` | Makes "all other sites" skip frames that only the background can judge |
| `extension/popup/` | Reads the settings and the page's counters. Sends changes to the background |

## Choices

**A setting is one string** (`allow`, `limit-30`, `block`). It is the stored value, the file name, the
menu value and, by its place in the list, the strictness.

**One small file per setting.** A script that runs before the page cannot wait for storage, and Chrome
registers files, not arguments. The file name carries the setting.

**The address bar decides.** A frame follows the site it is shown in. If the frame's own site also has a
rule, the stricter one wins. Registered scripts match a frame by its own address, so frames from
other sites are handled by the background worker a moment after they open. A context that got through in
that moment is ended at its next draw.

**Copy a computer without a usable GPU.** Returning `null` and "no adapter" is a case sites are tested for.
Removing the WebGL classes is not, and crashes pages that mention them.

**Workers.** A worker made from a blob gets the engine in front of its code, and a private channel carries
setting changes in and counts out. A worker loaded from a URL
keeps no link to the extension and cannot be wrapped safely: the page's security policy may forbid the wrapper, and the failure only shows
later. So under Block a canvas cannot be handed to a worker at all.

**Reload only when needed.** A page that was told "no 3D" does not ask twice, so lifting a block reloads it
if, and only if, something was stopped. Back and Forward follow the same rule.

**Never wait for a page without a limit.** Changes are saved one at a time, so a tab with an open `alert()`
would otherwise hold up every other site.

## Look
Solder mask `#0d2226`, aluminium `#e3e7e6`, high-voltage yellow `#ffe23d`. Yellow marks what is switched,
and nothing else. The strip under the site name is one second of animation: 60 bars, one per frame,
and the lit ones are the frames the site may draw. The icon is a chip, cut clean through.
