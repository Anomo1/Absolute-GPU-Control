// Draws the PNG icons from the two SVG files. Run: npm run icons
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const root = new URL("../", import.meta.url);
const browser = await chromium.launch();
const page = await browser.newPage();
for (const size of [16, 32, 48, 128]) {
  const file = size > 32 ? "icon.svg" : "icon-small.svg";
  const svg = await readFile(new URL(`design/${file}`, root), "utf8");
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px}</style>${svg}`);
  await page.screenshot({
    path: new URL(`extension/icons/${size}.png`, root).pathname.replace(/^\/(?=\w:)/, "").replaceAll("%20", " "),
    omitBackground: true,
  });
}
await browser.close();
