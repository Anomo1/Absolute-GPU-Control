// Pure logic: which setting applies where. No browser APIs in this file.

/** Every setting, from lightest to strictest. Each one except "allow" has a file in page/settings/. */
export const SETTINGS = ["allow", "limit-60", "limit-30", "limit-15", "limit-5", "block"];
export const EMPTY_STATE = { everywhere: "allow", rules: {} };

export const isSetting = (value) => SETTINGS.includes(value);
const strictest = (a, b) => (SETTINGS.indexOf(a) > SETTINGS.indexOf(b) ? a : b);

const isIp = (host) => /^[\d.]+$/.test(host) || host.startsWith("[");
const HOST_NAME = /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/;

/** Host of an http(s) address, or null for pages an extension cannot touch. */
export function hostOf(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? hostname : null;
  } catch {
    return null;
  }
}

/** The name a host's rule is saved under: "www.example.com" and "example.com" share one. */
export const siteOf = (host) => host.replace(/\.$/, "").replace(/^www\.(?=.+\.)/, "");

export const isSite = (text) =>
  typeof text === "string" && hostOf(`http://${text}`) === text && siteOf(text) === text;

/** Turns anything a person might type or paste into a site name, or null. */
export function toSite(input) {
  const text = input.trim().replace(/^\*\./, "");
  const hasScheme = text.includes("://");
  const host = hostOf(hasScheme ? text : `http://${text}`);
  if (!host) return null;
  const site = siteOf(host);
  if (isIp(site)) return site;
  // A single word is more often a slip ("youtube") than a machine on the local network.
  if (!hasScheme && !site.includes(".") && site !== "localhost") return null;
  return HOST_NAME.test(site) ? site : null;
}

/** The closest rule for a host: its own, or the one of a parent domain. */
export function findRule(rules, host) {
  for (let site = host; site; site = site.includes(".") ? site.slice(site.indexOf(".") + 1) : "") {
    if (Object.hasOwn(rules, site)) return { site, setting: rules[site] };
    if (isIp(host)) break;
  }
  return null;
}

export const settingFor = (state, host) => findRule(state.rules, host)?.setting ?? state.everywhere;

/**
 * A frame follows the site in the address bar. If the frame's own site also has
 * a rule, the stricter of the two wins.
 */
export function frameSetting(state, topHost, frameHost) {
  const top = findRule(state.rules, topHost)?.setting;
  const own = findRule(state.rules, frameHost)?.setting;
  return top && own ? strictest(top, own) : (top ?? own ?? state.everywhere);
}

export function withRule(state, site, setting) {
  const { [site]: _old, ...rules } = state.rules;
  if (setting) rules[site] = setting;
  return { ...state, rules };
}

/** Like withRule, but drops the rule when the site would behave the same without it. */
export function withSiteSwitched(state, site, setting) {
  const without = withRule(state, site, null);
  return settingFor(without, site) === setting ? without : withRule(state, site, setting);
}

/** Version 4.0 stored a plain list of blocked hosts. */
export function fromLegacy(blockedDomains) {
  const sites = blockedDomains.map((entry) => toSite(String(entry))).filter(Boolean);
  return { ...EMPTY_STATE, rules: Object.fromEntries(sites.map((site) => [site, "block"])) };
}

const patterns = (site) =>
  isIp(site) ? [`*://${site}/*`] : [`*://${site}/*`, `*://*.${site}/*`];

/** The content scripts Chrome should run, one per rule so that each stands alone. */
export function toContentScripts({ everywhere, rules }) {
  const sites = Object.keys(rules);
  const script = (id, matches, excluded, setting, scope = []) => ({
    id,
    matches,
    excludeMatches: excluded.flatMap(patterns),
    js: ["page/engine.js", ...scope, `page/settings/${setting}.js`],
    allFrames: true,
    matchOriginAsFallback: true,
    runAt: "document_start",
    world: "MAIN",
  });
  const scripts = sites
    .filter((site) => rules[site] !== "allow")
    .map((site) => {
      const ownRules = sites.filter((other) => other.endsWith(`.${site}`));
      return script(`site:${site}`, patterns(site), ownRules, rules[site]);
    });
  if (everywhere !== "allow") {
    scripts.push(script("everywhere", ["*://*/*"], sites, everywhere, ["page/own-frames.js"]));
  }
  return scripts;
}
