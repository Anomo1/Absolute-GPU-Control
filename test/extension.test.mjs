import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { launch, openRoads, sleep } from "./browser.mjs";

const extension = fileURLToPath(new URL("../extension", import.meta.url));
let b;
let control;

const send = async (message) => {
  const answer = await control.evaluate((m) => chrome.runtime.sendMessage(m), message);
  assert.deepEqual(answer, { ok: true });
};
const rule = (site, setting) => send({ action: "setRule", site, setting });
const everywhere = (setting) => send({ action: "setEverywhere", setting });
const tabId = (page) =>
  control.evaluate(async (url) => (await chrome.tabs.query({}))
      .findLast((tab) => tab.url === url || (!tab.url && url.startsWith("chrome:"))).id, page.url());
const badge = async (page) =>
  control.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), await tabId(page));
const stored = () => control.evaluate(() => chrome.storage.local.get());
const rate = async (page) => {
  const count = () => page.evaluate(() => [window.drawn, performance.now()]);
  const [f1, t1] = await count();
  await sleep(2000);
  const [f2, t2] = await count();
  return ((f2 - f1) / (t2 - t1)) * 1000;
};
async function reset() {
  const { rules } = await stored();
  for (const site of Object.keys(rules ?? {})) await send({ action: "removeRule", site });
  await everywhere("allow");
  for (const page of b.context.pages()) if (page !== control) await page.close();
}
async function openPopup(page) {
  const popup = await b.context.newPage();
  await popup.setViewportSize({ width: 375, height: 640 });
  await popup.goto(`chrome-extension://${b.id}/popup/popup.html?tab=${await tabId(page)}`);
  await popup.waitForSelector(".switch.ready");
  return popup;
}

before(async () => {
  b = await launch(extension);
  control = await b.context.newPage();
  await control.goto(`chrome-extension://${b.id}/popup/popup.html`);
});
after(() => b?.close());

test("a site without a rule is untouched", async () => {
  const page = await b.open(b.site("a.test"));
  assert.equal(openRoads(await b.probe(page)).length, 10);
  assert.equal(await page.evaluate(() => Symbol.for("absolute-gpu-control") in window), false);
});

test("Block closes every road, 2D keeps working", async () => {
  await reset();
  await rule("a.test", "block");
  for (const host of ["a.test", "www.a.test", "sub.a.test"]) {
    const page = await b.open(b.site(host));
    assert.deepEqual(openRoads(await b.probe(page)), [], host);
    assert.equal(await badge(page), "OFF");
    const ok = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      return !!canvas.getContext("2d") && canvas.getContext.name === "getContext"
        && String(canvas.getContext).includes("[native code]") && typeof WebGLRenderingContext === "function";
    });
    assert.ok(ok);
  }
  const other = await b.open(b.site("b.test"));
  assert.equal(openRoads(await b.probe(other)).length, 10);
  assert.equal(await badge(other), "");
});

test("a blocked site is blocked inside its frames from other sites", async () => {
  await reset();
  await rule("a.test", "block");
  for (let i = 0; i < 5; i++) {
    const page = await b.open(b.site("a.test", `/?embed=${encodeURIComponent(b.site("b.test"))}`));
    await sleep(300);
    assert.deepEqual(openRoads(await b.probe(page.frames()[1])), []);
  }
});

test("a canvas already running in a frame from another site is ended", async () => {
  await reset();
  await rule("a.test", "block");
  const page = await b.open(b.site("a.test", `/?embed=${encodeURIComponent(b.site("b.test", "/scene"))}`));
  await sleep(500);
  assert.ok(await page.frames()[1].evaluate(() => !window.gl || window.gl.isContextLost()));
});

test("Block everywhere, with one site and its frames allowed", async () => {
  await reset();
  await rule("game.test", "allow");
  await everywhere("block");
  const blocked = await b.open(b.site("b.test"));
  assert.deepEqual(openRoads(await b.probe(blocked)), []);
  const game = await b.open(b.site("game.test", `/?embed=${encodeURIComponent(b.site("b.test", "/game"))}`));
  await sleep(300);
  assert.equal(await game.frames()[1].evaluate(() => window.firstTry), true);
  assert.equal(openRoads(await b.probe(game)).length, 10);
  assert.equal(await badge(game), "");
});

test("Block works on a running page without a reload, Allow brings it back", async () => {
  await reset();
  const page = await b.open(b.site("a.test", "/scene"));
  await page.fill("#typed", "half a message");
  assert.equal(await page.evaluate(() => gl.isContextLost()), false);
  await rule("a.test", "block");
  await sleep(200);
  assert.equal(await page.evaluate(() => gl.isContextLost()), true);
  assert.equal(await page.inputValue("#typed"), "half a message");
  assert.equal(await badge(page), "OFF");
  await Promise.all([page.waitForEvent("load"), rule("a.test", "allow")]);
  assert.equal(await page.evaluate(() => !!gl && !gl.isContextLost()), true);
});

test("lifting Block from a page that never used 3D does not reload it", async () => {
  await reset();
  await rule("a.test", "block");
  const page = await b.open(b.site("a.test"));
  await page.evaluate(() => { window.same = true; });
  await send({ action: "removeRule", site: "a.test" });
  await sleep(300);
  assert.equal(await page.evaluate(() => window.same), true);
  assert.equal(openRoads(await b.probe(page)).length, 10);
});

test("Limit holds the frame rate and changes live", async () => {
  await reset();
  const page = await b.open(b.site("a.test", "/scene"));
  await page.bringToFront();
  const full = await rate(page);
  assert.ok(full > 50, `full ${full}`);
  for (const target of [30, 15, 5]) {
    await rule("a.test", `limit-${target}`);
    const measured = await rate(page);
    assert.ok(Math.abs(measured - target) <= target * 0.1 + 0.5, `${target}: ${measured}`);
    assert.equal(await badge(page), String(target));
  }
  await rule("a.test", "allow");
  assert.ok((await rate(page)) > 50);
  await rule("a.test", "limit-30");
  await page.reload();
  const fresh = await rate(page);
  assert.ok(Math.abs(fresh - 30) < 3, `fresh ${fresh}`);
});

test("the limiter keeps the rules of requestAnimationFrame", async () => {
  await reset();
  await rule("a.test", "limit-30");
  const page = await b.open(b.site("a.test"));
  await page.bringToFront();
  const result = await page.evaluate(() => new Promise((resolve) => {
    const log = [];
    window.addEventListener("error", (event) => { log.push("reported"); event.preventDefault(); });
    const cancelled = requestAnimationFrame(() => log.push("wrong"));
    cancelAnimationFrame(cancelled);
    let second;
    requestAnimationFrame((time) => { log.push(typeof time); cancelAnimationFrame(second); throw new Error("x"); });
    second = requestAnimationFrame(() => log.push("wrong"));
    requestAnimationFrame(() => log.push("after"));
    let threw = false;
    try { requestAnimationFrame(1); } catch (error) { threw = error instanceof TypeError; }
    setTimeout(() => resolve({ log, threw }), 300);
  }));
  assert.deepEqual(result, { log: ["number", "reported", "after"], threw: true });
});

test("a worker made from a blob is limited too", async () => {
  await reset();
  await rule("a.test", "limit-15");
  const page = await b.open(b.site("a.test"));
  await page.bringToFront();
  const frames = await page.evaluate(() => new Promise((resolve) => {
    const code = `let n = 0; (function f() { n++; requestAnimationFrame(f); })(); setTimeout(() => postMessage(n), 2000)`;
    new Worker(URL.createObjectURL(new Blob([code]))).onmessage = ({ data }) => resolve(data);
  }));
  assert.ok(frames > 24 && frames < 36, `${frames}`);
});

test("pages restored with Back follow the newest setting", async () => {
  await reset();
  const page = await b.open(b.site("a.test", "/scene"));
  await page.goto(b.site("b.test"));
  await rule("a.test", "block");
  await page.goBack({ waitUntil: "commit" });
  await sleep(400);
  assert.equal(await page.evaluate(() => !window.gl || gl.isContextLost()), true);
});

test("a page kept in memory starts over when its block was lifted meanwhile", async () => {
  await reset();
  await rule("a.test", "block");
  const page = await b.open(b.site("a.test", "/scene"));
  await page.evaluate(() => { window.kept = true; addEventListener("pageshow", (e) => { window.restored = e.persisted; }); });
  await page.goto(b.site("b.test"));
  await rule("a.test", "allow");
  await page.goBack({ waitUntil: "commit" });
  await sleep(1200);
  assert.deepEqual(await page.evaluate(() => [window.kept, !!gl && !gl.isContextLost()]), [undefined, true]);
});

test("a running blob worker follows every change", async () => {
  await reset();
  await rule("a.test", "limit-5");
  const page = await b.open(b.site("a.test"));
  await page.bringToFront();
  await page.evaluate(() => {
    const code = `const gl = new OffscreenCanvas(8, 8).getContext("webgl"); let n = 0;
      (function f() { n++; gl.clear(gl.COLOR_BUFFER_BIT); requestAnimationFrame(f); })();
      setInterval(() => postMessage([n, gl.isContextLost()]), 50)`;
    new Worker(URL.createObjectURL(new Blob([code]))).onmessage = ({ data }) => { window.last = data; };
  });
  const workerRate = async () => {
    await sleep(400);
    const before = await page.evaluate(() => window.last[0]);
    await sleep(1000);
    return (await page.evaluate(() => window.last[0])) - before;
  };
  assert.ok((await workerRate()) <= 7);
  await rule("a.test", "limit-30");
  const faster = await workerRate();
  assert.ok(faster > 24 && faster < 36, `${faster}`);
  await rule("a.test", "block");
  await sleep(600);
  assert.equal(await page.evaluate(() => window.last[1]), true);
  await Promise.all([page.waitForEvent("load"), rule("a.test", "allow")]);
});

test("several workers do not echo a change to each other", async () => {
  await reset();
  await rule("a.test", "limit-30");
  const page = await b.open(b.site("a.test"));
  const messages = await page.evaluate(() => new Promise((resolve) => {
    let count = 0;
    const code = `let n = 0; const post = BroadcastChannel.prototype.postMessage;
      BroadcastChannel.prototype.postMessage = function (data) { n++; return post.call(this, data); };
      setTimeout(() => postMessage(n), 1500)`;
    const workers = Array.from({ length: 4 }, () => new Worker(URL.createObjectURL(new Blob([code]))));
    let left = workers.length;
    for (const worker of workers) worker.onmessage = ({ data }) => { count += data; if (!--left) resolve(count); };
    setTimeout(() => window[Symbol.for("absolute-gpu-control")].set("limit-15"), 300);
  }));
  assert.ok(messages < 40, `${messages} messages`);
});

test("frames from other sites can still be talked to", async () => {
  await reset();
  await rule("a.test", "limit-30");
  const page = await b.open(b.site("a.test", `/?embed=${encodeURIComponent(b.site("b.test"))}`));
  assert.equal(await page.evaluate(() => {
    const frame = document.querySelector("iframe");
    frame.contentWindow.postMessage("hi", "*");
    return frame.contentDocument;
  }), null);
});

test("a tab that does not answer cannot hold up other changes", async () => {
  await reset();
  const page = await b.open(b.site("a.test"));
  page.on("dialog", () => {}); // leave it open
  page.evaluate(() => alert("stuck")).catch(() => {});
  const hostile = await b.open(b.site("b.test"));
  await hostile.evaluate(() => {
    window[Symbol.for("absolute-gpu-control")] = { set: () => new Promise(() => {}), report: () => new Promise(() => {}) };
  });
  const start = Date.now();
  await everywhere("limit-30");
  await rule("sub.a.test", "block");
  assert.ok(Date.now() - start < 5000, `${Date.now() - start} ms`);
  assert.deepEqual((await stored()).rules, { "sub.a.test": "block" });
});

test("a bad message changes nothing, and other rules keep working", async () => {
  await reset();
  await rule("a.test", "block");
  for (const message of [
    { action: "setRule", site: "foo bar", setting: "block" },
    { action: "setRule", site: "b.test", setting: "nope" },
    { action: "constructor" },
  ]) {
    const answer = await control.evaluate((m) => chrome.runtime.sendMessage(m), message);
    assert.equal(answer.ok, false);
  }
  assert.deepEqual((await stored()).rules, { "a.test": "block" });
  assert.deepEqual(openRoads(await b.probe(await b.open(b.site("a.test")))), []);
});

test("many changes at once are all kept", async () => {
  await reset();
  const answers = await control.evaluate(() => Promise.all(Array.from({ length: 60 }, (_, i) =>
    chrome.runtime.sendMessage({ action: "setRule", site: `s${i}.test`, setting: "block" }))));
  assert.ok(answers.every(({ ok }) => ok));
  assert.equal(Object.keys((await stored()).rules).length, 60);
  assert.equal(await control.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length), 60);
  await reset();
  assert.equal(await control.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length), 0);
});

test("popup: every control, by mouse and keyboard", async () => {
  await reset();
  const page = await b.open(b.site("a.test", "/scene"));
  const popup = await openPopup(page);
  const rules = async () => (await stored()).rules;
  const status = (pattern) => popup.waitForFunction(
    (source) => new RegExp(source).test(document.getElementById("status").textContent), pattern);

  assert.equal(await popup.textContent("#site"), "a.test");
  assert.equal(await popup.isVisible("#empty"), true);
  await popup.locator("#mode").getByText("Block").click();
  await status("Stopped 1 attempt on");
  assert.deepEqual(await rules(), { "a.test": "block" });
  assert.equal(await popup.locator(".strip .on").count(), 0);

  await popup.locator("#mode").getByText("Limit").click();
  await popup.waitForSelector("#rates:not([hidden])");
  await popup.locator(".rates").getByText("15").click();
  await popup.waitForFunction(() => document.querySelectorAll(".strip .on").length === 15);
  assert.deepEqual(await rules(), { "a.test": "limit-15" });

  await popup.locator('[name="rate"]:checked').press("ArrowRight");
  await popup.waitForFunction(() => document.querySelectorAll(".strip .on").length === 5);
  await popup.locator('[name="mode"]:checked').press("ArrowLeft");
  await status("full speed");
  assert.deepEqual(await rules(), {});

  await popup.fill("#add-site", "foo bar");
  await popup.press("#add-site", "Enter");
  assert.match(await popup.textContent("#add-error"), /not a site/);
  await popup.fill("#add-site", "https://www.b.test/some/page");
  await popup.press("#add-site", "Enter");
  await popup.waitForSelector("#rules li");
  assert.deepEqual(await rules(), { "b.test": "block" });
  assert.equal(await popup.isVisible("#add-error"), false);

  await popup.selectOption("#rules select", "limit-60");
  await popup.waitForFunction(() => document.querySelector("#rules select").value === "limit-60");
  await popup.click('[aria-label="Remove b.test"]');
  await popup.waitForSelector("#undo:not([hidden])");
  assert.deepEqual(await rules(), {});
  await popup.keyboard.press("Enter");
  await popup.waitForSelector("#rules li");
  assert.deepEqual(await rules(), { "b.test": "limit-60" });

  await popup.selectOption("#everywhere", "block");
  await status("3D is off");
  assert.match(await popup.textContent("#source"), /All other sites/);
  assert.equal(await popup.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test("popup: a machine on the local network", async () => {
  await reset();
  const popup = await openPopup(await b.open(b.site("router")));
  await popup.locator("#mode").getByText("Block").click();
  await popup.waitForSelector("#rules li");
  assert.deepEqual((await stored()).rules, { router: "block" });
  await popup.waitForSelector("#stale:not([hidden])");
  assert.deepEqual(openRoads(await b.probe(await b.open(b.site("router")))), []);
});

test("popup: filled in while the page is still loading", async () => {
  await reset();
  const page = await b.context.newPage();
  await page.goto(b.site("a.test", "/slow"), { waitUntil: "commit" });
  const start = Date.now();
  const popup = await openPopup(page);
  await popup.waitForFunction(() => /full speed/.test(document.getElementById("status").textContent));
  assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
});

test("popup: a change that cannot be saved goes back and says why", async () => {
  await reset();
  const popup = await openPopup(await b.open(b.site("a.test")));
  await popup.evaluate(() => { chrome.runtime.sendMessage = async () => ({ ok: false, error: "Disk full." }); });
  await popup.locator("#mode").getByText("Block").click();
  await popup.waitForFunction(() => /Not saved\. Disk full/.test(document.getElementById("status").textContent));
  await sleep(1500);
  assert.match(await popup.textContent("#status"), /Not saved/);
  assert.equal(await popup.isChecked('[value="allow"]'), true);
});

test("popup: a page extensions cannot touch", async () => {
  await reset();
  const page = await b.open("chrome://version");
  const popup = await openPopup(page);
  assert.match(await popup.textContent("#status"), /does not let extensions/);
  assert.equal(await popup.evaluate(() => document.getElementById("mode").disabled), true);
});

test("nothing printed an error", () => {
  assert.deepEqual(b.errors.filter((text) => !/Error: x$/.test(text)), []);
});

test("the 4.0 list is converted when the browser starts", async () => {
  await control.evaluate(async () => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({ blockedDomains: ["www.a.test", "foo bar"] });
  });
  await b.close({ keepProfile: true });
  b = await launch(extension, b.profile);
  await sleep(500);
  assert.deepEqual(await b.worker.evaluate(() => chrome.storage.local.get()), { everywhere: "allow", rules: { "a.test": "block" } });
  assert.deepEqual(openRoads(await b.probe(await b.open(b.site("a.test")))), []);
});
