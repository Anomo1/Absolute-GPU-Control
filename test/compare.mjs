// Counts the open roads to the GPU on a blocked site. Run: node test/compare.mjs <extension folder>
// Works for version 4.0 (blockedDomains in storage) and for later versions.
import { resolve } from "node:path";
import { launch, openRoads, sleep } from "./browser.mjs";

const b = await launch(resolve(process.argv[2] ?? "extension"));
const block = (sites) => b.worker.evaluate((blockedDomains) =>
  chrome.storage.local.set({ blockedDomains }), sites);
const legacy = (await b.worker.evaluate(() => chrome.runtime.getManifest().version)) === "4.0";
if (legacy) await block(["a.test"]);
else {
  const page = await b.open(`chrome-extension://${b.id}/popup/popup.html`);
  await page.evaluate(() => chrome.runtime.sendMessage({ action: "setRule", site: "a.test", setting: "block" }));
}
await sleep(500);
const page = await b.open(b.site("a.test"));
const top = await b.probe(page);
const host = await b.open(b.site("a.test", `/?embed=${encodeURIComponent(b.site("b.test"))}`));
await sleep(500);
const frame = await b.probe(host.frames()[1]);
console.log(`blocked page:         ${openRoads(top).length} of 10 roads open`, openRoads(top));
console.log(`frame from elsewhere: ${openRoads(frame).length} of 10 roads open`);
if (legacy) {
  await block(["a.test", "foo bar"]);
  await sleep(500);
  const after = await b.probe(await b.open(b.site("a.test")));
  console.log(`after adding "foo bar": ${openRoads(after).length} of 10 roads open on a.test`);
}
await b.close();
