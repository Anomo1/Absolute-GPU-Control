import test from "node:test";
import assert from "node:assert/strict";
import * as r from "../extension/lib/rules.js";

test("toSite accepts what people paste and refuses the rest", () => {
  const cases = {
    "example.com": "example.com",
    "  HTTPS://www.Example.com/a?b#c ": "example.com",
    "*.example.com": "example.com",
    "http://localhost:3000/x": "localhost",
    "127.0.0.1:8080": "127.0.0.1",
    "sub.example.co.uk": "sub.example.co.uk",
    "www.com": "www.com",
    "example.com.": "example.com",
    "münchen.de": "xn--mnchen-3ya.de",
    "foo bar": null, "": null, youtube: null, "http://router/admin": "router", "chrome://extensions": null, "a..com": null, "*": null,
  };
  for (const [input, site] of Object.entries(cases)) assert.equal(r.toSite(input), site, input);
});

test("isSite accepts only the saved form", () => {
  for (const site of ["example.com", "router", "127.0.0.1", "[::1]"]) assert.ok(r.isSite(site), site);
  for (const site of ["www.example.com", "Example.com", "a b", "a.com/x", "", undefined, null, 5]) {
    assert.ok(!r.isSite(site), String(site));
  }
});

test("the closest rule wins", () => {
  const rules = { "google.com": "block", "maps.google.com": "allow" };
  assert.equal(r.findRule(rules, "www.google.com").setting, "block");
  assert.equal(r.findRule(rules, "eu.maps.google.com").setting, "allow");
  assert.equal(r.findRule(rules, "notgoogle.com"), null);
  assert.equal(r.findRule({}, "constructor"), null);
});

test("frames follow the address bar, the stricter rule wins", () => {
  const state = { everywhere: "limit-30", rules: { "a.com": "allow", "ads.com": "block", "b.com": "block" } };
  assert.equal(r.frameSetting(state, "a.com", "other.com"), "allow");
  assert.equal(r.frameSetting(state, "a.com", "ads.com"), "block");
  assert.equal(r.frameSetting(state, "b.com", "other.com"), "block");
  assert.equal(r.frameSetting(state, "c.com", "d.com"), "limit-30");
});

test("switching a site back to what it would be anyway removes the rule", () => {
  const blocked = r.withSiteSwitched(r.EMPTY_STATE, "a.com", "block");
  assert.deepEqual(blocked.rules, { "a.com": "block" });
  assert.deepEqual(r.withSiteSwitched(blocked, "a.com", "allow").rules, {});
  assert.deepEqual(r.withSiteSwitched(blocked, "x.a.com", "allow").rules, { "a.com": "block", "x.a.com": "allow" });
});

test("scripts: one per rule, subdomain rules are cut out, allow needs none", () => {
  const scripts = r.toContentScripts({
    everywhere: "limit-15",
    rules: { "g.com": "block", "m.g.com": "allow", "x.m.g.com": "block", "127.0.0.1": "block" },
  });
  const byId = Object.fromEntries(scripts.map((script) => [script.id, script]));
  assert.deepEqual(Object.keys(byId).sort(), ["everywhere", "site:127.0.0.1", "site:g.com", "site:x.m.g.com"]);
  assert.ok(byId["site:g.com"].excludeMatches.includes("*://m.g.com/*"));
  assert.deepEqual(byId["site:x.m.g.com"].excludeMatches, []);
  assert.deepEqual(byId["site:127.0.0.1"].matches, ["*://127.0.0.1/*"]);
  assert.equal(byId.everywhere.excludeMatches.length, 7);
});

test("the 4.0 block list is carried over", () => {
  assert.deepEqual(r.fromLegacy(["www.a.com", "b.com", "foo bar"]).rules, { "a.com": "block", "b.com": "block" });
});
