import {
  EMPTY_STATE, frameSetting, fromLegacy, hostOf, isSetting, isSite, settingFor,
  siteOf, toContentScripts, withRule, withSiteSwitched,
} from "./lib/rules.js";
import { withTimeout } from "./lib/timeout.js";

const MENU_ID = "toggle-site";

// ---- Saved state -----------------------------------------------------------

let cached;

async function loadState() {
  if (cached) return cached;
  const saved = await chrome.storage.local.get(["everywhere", "rules", "blockedDomains"]);
  if (saved.blockedDomains && !saved.rules) {
    cached = fromLegacy(saved.blockedDomains);
    await chrome.storage.local.set(cached);
    await chrome.storage.local.remove("blockedDomains");
  } else {
    cached = {
      everywhere: saved.everywhere ?? EMPTY_STATE.everywhere,
      rules: saved.rules ?? EMPTY_STATE.rules,
    };
  }
  return cached;
}

// Every change goes through this line, one at a time, so two can never overwrite each other.
let line = Promise.resolve();
function inLine(job) {
  const result = line.then(job);
  line = result.catch(() => {});
  return result;
}

const changeState = (edit) =>
  inLine(async () => {
    const before = await loadState();
    const after = edit(before);
    await registerScripts(after, before);
    await chrome.storage.local.set(after);
    cached = after;
    await updateOpenTabs(before, after);
  });

// ---- New pages: scripts Chrome runs by itself ------------------------------

/** Pass the previous state to skip the scripts that stay the same. */
async function registerScripts(state, previous) {
  const same = new Set(previous && toContentScripts(previous).map((script) => JSON.stringify(script)));
  const wanted = toContentScripts(state);
  const current = new Set((await chrome.scripting.getRegisteredContentScripts()).map(({ id }) => id));
  const stale = [...current].filter((id) => !wanted.some((script) => script.id === id));
  const known = wanted.filter((script) => current.has(script.id) && !same.has(JSON.stringify(script)));
  const added = wanted.filter(({ id }) => !current.has(id));
  if (added.length) await chrome.scripting.registerContentScripts(added);
  if (known.length) await chrome.scripting.updateContentScripts(known);
  if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale });
}

// ---- Pages that are already open -------------------------------------------

/** Puts a setting into one document. Returns its report, or null if the page is off limits. */
async function applyTo(tabId, documentId, setting) {
  const target = { tabId, documentIds: [documentId] };
  const run = (script) =>
    withTimeout(chrome.scripting.executeScript({ target, world: "MAIN", injectImmediately: true, ...script }));
  try {
    if (setting !== "allow") await run({ files: ["page/engine.js"] });
    const [{ result }] = await run({
      func: (next) => globalThis[Symbol.for("absolute-gpu-control")]?.set(next) ?? null,
      args: [setting],
    });
    return result;
  } catch {
    // The document is gone, does not answer, or is protected by the browser (its own store).
    return null;
  }
}

/** A page that was already told "no 3D" will not ask again, so it has to start over. */
async function reloadIfStuck(tabId, reports) {
  if (reports.some((report) => report?.stopped && report.setting !== "block")) {
    await chrome.tabs.reload(tabId);
  }
}

/** Host of a frame. Blank and inline frames belong to the page that made them. */
function hostOfFrame(frame, frames) {
  while (frame) {
    const host = hostOf(frame.url);
    if (host) return host;
    const { parentFrameId } = frame;
    frame = frames.find(({ frameId }) => frameId === parentFrameId);
  }
  return null;
}

async function updateTab(tab, before, after) {
  const topHost = hostOf(tab.url);
  if (!topHost) return;
  showBadge(tab);
  if (tab.discarded) return;
  const frames = (await chrome.webNavigation.getAllFrames({ tabId: tab.id })) ?? [];
  const reports = await Promise.all(
    frames.map((frame) => {
      const host = hostOfFrame(frame, frames) ?? topHost;
      const next = frameSetting(after, topHost, host);
      if (next === frameSetting(before, topHost, host)) return null;
      return applyTo(tab.id, frame.documentId, next);
    }),
  );
  await reloadIfStuck(tab.id, reports);
}

async function updateOpenTabs(before, after) {
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(tabs.map((tab) => updateTab(tab, before, after)));
}

// Frames from other sites are not covered by the registered scripts of the site in the
// address bar. Pages restored by Back or Forward may still hold an older setting.
chrome.webNavigation.onCommitted.addListener(async (details) => {
  const { tabId, frameId, transitionQualifiers } = details;
  const restored = transitionQualifiers.includes("forward_back");
  if (frameId === 0 && !restored) return;

  const state = await loadState();
  const nothingSet = state.everywhere === "allow" && !Object.keys(state.rules).length;
  if (nothingSet && !restored) return;

  const frames = (await chrome.webNavigation.getAllFrames({ tabId })) ?? [];
  const topHost = hostOf(frames.find((frame) => frame.frameId === 0)?.url);
  if (!topHost) return;
  const affected = frameId === 0 ? frames : [details];
  const reports = await Promise.all(affected.map((frame) => {
    const setting = frameSetting(state, topHost, hostOfFrame(frame, frames) ?? topHost);
    return setting !== "allow" || restored ? applyTo(tabId, frame.documentId, setting) : null;
  }));
  if (restored) await reloadIfStuck(tabId, reports);
});

// ---- Badge -----------------------------------------------------------------

async function showBadge({ id: tabId, url }) {
  const host = hostOf(url);
  const setting = host ? settingFor(await loadState(), host) : "allow";
  const text = { allow: "", block: "OFF" }[setting] ?? setting.slice(6);
  await Promise.all([
    chrome.action.setBadgeText({ tabId, text }),
    chrome.action.setBadgeBackgroundColor({ tabId, color: "#ffe23d" }),
    chrome.action.setBadgeTextColor({ tabId, color: "#0d2226" }),
  ]).catch(() => {}); // the tab closed in the meantime
}

chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
  if (change.status || change.url) showBadge(tab);
});

// ---- Ways to change a setting ----------------------------------------------

const toggleSite = (tab) => {
  const host = hostOf(tab?.url);
  if (!host) return;
  const site = siteOf(host);
  return changeState((state) =>
    withSiteSwitched(state, site, settingFor(state, site) === "allow" ? "block" : "allow"),
  );
};

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "toggle-site") toggleSite(tab);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID) toggleSite(tab);
});

const ACTIONS = {
  switchSite: ({ site, setting }) => (state) => withSiteSwitched(state, site, setting),
  setRule: ({ site, setting }) => (state) => withRule(state, site, setting),
  removeRule: ({ site }) => (state) => withRule(state, site, null),
  setEverywhere: ({ setting }) => (state) => ({ ...state, everywhere: setting }),
};

async function handle(message) {
  const { action, site, setting } = message;
  if (!Object.hasOwn(ACTIONS, action)) throw new Error(`Unknown action: ${action}`);
  if (action !== "setEverywhere" && !isSite(site)) throw new Error(`Not a site: ${site}`);
  if (action !== "removeRule" && !isSetting(setting)) throw new Error(`Not a setting: ${setting}`);
  await changeState(ACTIONS[action](message));
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  handle(message).then(
    () => reply({ ok: true }),
    (error) => reply({ ok: false, error: error.message }),
  );
  return true; // the reply comes later
});

// ---- Start -----------------------------------------------------------------

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "Block or allow 3D on this site",
      contexts: ["page", "selection", "image", "link", "video"],
      documentUrlPatterns: ["http://*/*", "https://*/*"],
    });
  });
  // Pages that were open before the install or update get their setting too.
  inLine(async () => {
    const state = await loadState();
    await registerScripts(state);
    await updateOpenTabs(EMPTY_STATE, state);
  });
});

// Every time this worker wakes up: convert the 4.0 list and repair missing scripts, if any.
inLine(async () => {
  const state = await loadState();
  await registerScripts(state, state);
});
