import { EMPTY_STATE, SETTINGS, findRule, hostOf, settingFor, siteOf, toSite } from "../lib/rules.js";
import { withTimeout } from "../lib/timeout.js";

const $ = (id) => document.getElementById(id);
const DEFAULT_LIMIT = "limit-30";
const BARS = 60;

const rateOf = (setting) => (setting.startsWith("limit-") ? Number(setting.slice(6)) : null);
const nameOf = (setting) =>
  ({ allow: "Allow", block: "Block" })[setting] ?? `Limit to ${rateOf(setting)}`;

let tab;
let host;
let reachable = true;
let state = EMPTY_STATE;
let lastSample;
let problem = "";

// ---- Talking to the extension and the page ---------------------------------

async function send(message) {
  const answer = await chrome.runtime.sendMessage(message);
  if (!answer?.ok) throw new Error(answer?.error ?? "The extension did not answer.");
}

/** Saves a change. If that fails, the controls go back and the reason stays on screen. */
async function change(message) {
  problem = "";
  try {
    await send(message);
  } catch (error) {
    problem = `Not saved. ${error.message}`;
    draw();
  }
  return !problem;
}

/** Adds up what the engine counted in every frame of the page. */
async function readPage() {
  const results = await withTimeout(chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    world: "MAIN",
    injectImmediately: true,
    func: () => globalThis[Symbol.for("absolute-gpu-control")]?.report() ?? null,
  }));
  const reports = results.map(({ result }) => result).filter(Boolean);
  return {
    stopped: reports.reduce((sum, { stopped }) => sum + stopped, 0),
    frames: Math.max(0, ...reports.map(({ frames }) => frames)),
    stale: reports.some(({ changedWhileOpen }) => changedWhileOpen),
    time: performance.now(),
  };
}

// ---- Drawing the popup -----------------------------------------------------

function fillSelect(select, setting) {
  select.replaceChildren(...SETTINGS.map((value) => new Option(nameOf(value), value)));
  select.value = setting;
}

function drawStrip(setting) {
  const rate = { allow: BARS, block: 0 }[setting] ?? rateOf(setting);
  [...$("strip").children].forEach((bar, index) => {
    bar.classList.toggle("on", reachable && (index * rate) % BARS < rate);
  });
}

function drawSite() {
  const setting = host ? settingFor(state, host) : "allow";
  const mode = rateOf(setting) ? "limit" : setting;
  $("site").textContent = host ?? "This page";
  $("site").title = host ?? "";
  $("mode").disabled = !host || !reachable;
  $("mode").style.setProperty("--position", ["allow", "limit", "block"].indexOf(mode));
  document.querySelector(`[name="mode"][value="${mode}"]`).checked = true;
  $("rates").hidden = mode !== "limit" || !reachable;
  if (mode === "limit") document.querySelector(`[name="rate"][value="${rateOf(setting)}"]`).checked = true;
  drawStrip(setting);

  const rule = host && findRule(state.rules, host);
  const source = !rule && setting !== "allow" ? "Set by “All other sites”."
    : rule && rule.site !== siteOf(host) ? `Set by your rule for ${rule.site}.` : "";
  $("source").textContent = source;
  $("source").hidden = !source || !reachable;
}

function drawRules() {
  const sites = Object.keys(state.rules).sort();
  $("rules").replaceChildren(
    ...sites.map((site) => {
      const row = $("rule").content.cloneNode(true).firstElementChild;
      const select = row.querySelector("select");
      const remove = row.querySelector("button");
      row.querySelector(".name").textContent = site;
      row.querySelector(".name").title = site;
      fillSelect(select, state.rules[site]);
      select.ariaLabel = `Setting for ${site}`;
      select.addEventListener("change", () =>
        change({ action: "setRule", site, setting: select.value }));
      remove.ariaLabel = remove.title = `Remove ${site}`;
      remove.addEventListener("click", () => removeSite(site));
      return row;
    }),
  );
  $("empty").hidden = sites.length > 0;
  $("everywhere").value = state.everywhere;
}

async function drawStatus() {
  if (!host || !reachable) {
    $("status").textContent = "Your browser does not let extensions change this page.";
    return;
  }
  const setting = settingFor(state, host);
  let sample;
  try {
    sample = await readPage();
  } catch {
    if (!problem) $("status").textContent = "Saved settings apply. This page is busy right now.";
    return;
  }
  if (setting !== settingFor(state, host)) return; // changed while the page was answering
  $("stale").hidden = !sample.stale;
  if (problem) {
    $("status").textContent = problem;
    return;
  }
  if (setting === "allow") {
    $("status").textContent = "3D runs at full speed.";
    return;
  }
  if (setting === "block") {
    $("status").textContent = sample.stopped
      ? `3D is off. Stopped ${sample.stopped} ${sample.stopped === 1 ? "attempt" : "attempts"} on this page.`
      : "3D is off. This page has not asked for it yet.";
    return;
  }
  const seconds = lastSample && (sample.time - lastSample.time) / 1000;
  const rate = seconds > 0.5 ? Math.round((sample.frames - lastSample.frames) / seconds) : null;
  if (rate !== null || !lastSample) lastSample = sample;
  if (rate === null) {
    $("status").textContent = `Held to ${rateOf(setting)} frames a second.`;
  } else {
    $("status").textContent = rate > 0
      ? `Held to ${rateOf(setting)} frames a second. Running at ${rate} now.`
      : `Held to ${rateOf(setting)} frames a second. Nothing is moving now.`;
  }
}

function draw() {
  drawSite();
  drawRules();
  drawStatus();
}

async function drawFooter() {
  const gl = document.createElement("canvas").getContext("webgl");
  const info = gl?.getExtension("WEBGL_debug_renderer_info");
  const renderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "";
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  const model = renderer.match(/^ANGLE \([^,]+, (?:ANGLE Metal Renderer: )?(.+?)(?: \(0x| Direct3D| OpenGL|,|\)$)/)?.[1];
  $("gpu").textContent =
    !gl || /swiftshader|llvmpipe|basic render/i.test(renderer)
      ? "Hardware acceleration is off in your browser"
      : (model ?? "GPU in use");

  const command = (await chrome.commands.getAll()).find(({ name }) => name === "toggle-site");
  if (command?.shortcut) $("shortcut").textContent = `${command.shortcut} to block or allow`;
}

// ---- Reacting --------------------------------------------------------------

async function removeSite(site) {
  const setting = state.rules[site];
  if (!(await change({ action: "removeRule", site }))) return;
  const undo = $("undo");
  undo.querySelector("span").textContent = `Removed ${site}.`;
  undo.hidden = false;
  const button = undo.querySelector("button");
  button.onclick = async () => {
    if (await change({ action: "setRule", site, setting })) undo.hidden = true;
    $("add-site").focus();
  };
  button.focus();
}

$("mode").addEventListener("change", ({ target }) => {
  const setting = target.value === "limit" ? DEFAULT_LIMIT : target.value;
  change({ action: "switchSite", site: siteOf(host), setting });
});

$("rates").addEventListener("change", ({ target }) =>
  change({ action: "switchSite", site: siteOf(host), setting: `limit-${target.value}` }));

$("stale").querySelector("button").addEventListener("click", () => {
  $("stale").hidden = true;
  lastSample = null;
  chrome.tabs.reload(tab.id);
});

$("everywhere").addEventListener("change", ({ target }) =>
  change({ action: "setEverywhere", setting: target.value }));

function showAddError(text) {
  $("add-error").textContent = text;
  $("add-error").hidden = !text;
  $("add-site").ariaInvalid = text ? "true" : "false";
}

$("add-site").addEventListener("input", () => showAddError(""));
$("add").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("add-site");
  const site = toSite(input.value);
  if (!site) {
    showAddError("That is not a site. Type it like example.com.");
    input.focus();
    return;
  }
  if (await change({ action: "setRule", site, setting: "block" })) input.value = "";
});

chrome.storage.local.onChanged.addListener((changes) => {
  state = {
    everywhere: changes.everywhere?.newValue ?? state.everywhere,
    rules: changes.rules?.newValue ?? state.rules,
  };
  lastSample = null;
  draw();
});

// ---- Start -----------------------------------------------------------------

$("strip").replaceChildren(
  ...Array.from({ length: BARS }, (_, index) => {
    const bar = document.createElement("i");
    bar.style.setProperty("--i", index);
    return bar;
  }),
);
fillSelect($("everywhere"), state.everywhere);

// ?tab=ID opens the popup as a normal page for that tab (the tests use this).
const wanted = Number(new URLSearchParams(location.search).get("tab"));
[tab] = wanted
  ? [await chrome.tabs.get(wanted)]
  : await chrome.tabs.query({ active: true, currentWindow: true });
host = hostOf(tab?.url);
state = { ...EMPTY_STATE, ...(await chrome.storage.local.get(["everywhere", "rules"])) };
if (host) {
  // Fails at once on pages the browser protects, such as its extension store.
  const [answer] = await Promise.allSettled([withTimeout(
    chrome.scripting.executeScript({ target: { tabId: tab.id }, injectImmediately: true, func: () => {} }), 200)]);
  reachable = answer.status === "fulfilled" || answer.reason.message === "The page did not answer.";
}
draw();
drawFooter();
requestAnimationFrame(() => $("mode").classList.add("ready"));
setInterval(drawStatus, 1000);
