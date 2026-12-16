// Makes every picture in docs/. Run: npm run screenshots (the GIF needs ffmpeg on the PATH)
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, sleep } from "../test/browser.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const docs = (name) => join(root, "docs", name);
const SHOP = "http://nova-bikes.test/";
await mkdir(docs(""), { recursive: true });

const b = await launch(join(root, "extension"));
const demo = await readFile(join(root, "design/demo.html"), "utf8");
await b.context.route(`${SHOP}**`, (route) => route.fulfill({ contentType: "text/html", body: demo }));
const control = await b.open(`chrome-extension://${b.id}/popup/popup.html`);
const send = (message) => control.evaluate((m) => chrome.runtime.sendMessage(m), message);

const shop = await b.context.newPage();
await shop.setViewportSize({ width: 900, height: 600 });
await shop.goto(SHOP);
const id = await control.evaluate(async (url) =>
  (await chrome.tabs.query({})).find((tab) => tab.url === url).id, SHOP);
async function openPopup(height, colorScheme = "light") {
  const popup = await b.context.newPage();
  await popup.setViewportSize({ width: 360, height });
  await popup.emulateMedia({ colorScheme });
  await popup.goto(`chrome-extension://${b.id}/popup/popup.html?tab=${id}`);
  await shop.bringToFront();
  return popup;
}

// ---- The demo: the page and its popup, recorded together ----
const frames = await mkdtemp(join(tmpdir(), "agc-frames-"));
const popup = await openPopup(500);
await sleep(800);
let count = 0;
let recording = true;
const started = Date.now();
const recorder = (async () => {
  while (recording) {
    const name = String(count).padStart(4, "0");
    await Promise.all([
      shop.screenshot({ path: join(frames, `page-${name}.png`) }),
      popup.screenshot({ path: join(frames, `popup-${name}.png`) }),
    ]);
    count++;
  }
})();
await sleep(2200);
await popup.locator("#mode").getByText("Limit").click();
await sleep(700);
await popup.locator("#rates").getByText("5", { exact: true }).click();
await sleep(3600);
await popup.locator("#mode").getByText("Block").click();
await sleep(2600);
recording = false;
await recorder;
const rate = count / ((Date.now() - started) / 1000);
console.log(`recorded ${count} frames at ${rate.toFixed(1)} a second`);
execFileSync("ffmpeg", ["-y", "-loglevel", "error",
  "-framerate", `${rate}`, "-i", join(frames, "page-%04d.png"),
  "-framerate", `${rate}`, "-i", join(frames, "popup-%04d.png"),
  "-filter_complex", "[0][1]overlay=524:20,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=none",
  docs("demo.gif")]);
await rm(frames, { recursive: true });
await popup.close();

// ---- Still pictures ----
await send({ action: "setRule", site: "sketchfab.com", setting: "block" });
await send({ action: "setRule", site: "shadertoy.com", setting: "limit-15" });
for (const [name, setting, colorScheme] of [
  ["popup-limit", "limit-30", "light"], ["popup-block", "block", "light"], ["popup-dark", "limit-30", "dark"],
]) {
  await send({ action: "switchSite", site: "nova-bikes.test", setting });
  await shop.reload();
  const still = await openPopup(400, colorScheme);
  await sleep(2600);
  await still.screenshot({ path: docs(`${name}.png`), fullPage: true });
  await still.close();
}

const banner = await b.context.newPage();
await banner.setViewportSize({ width: 1280, height: 640 });
await banner.goto(new URL("banner.html", import.meta.url).href);
await banner.evaluate(() => document.fonts.ready);
await banner.screenshot({ path: docs("banner.png") });
await b.close();
