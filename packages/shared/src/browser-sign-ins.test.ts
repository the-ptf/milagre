import assert from "node:assert/strict";
import { test } from "node:test";
import { importedLine, importedProfiles } from "./browser-sign-ins.ts";

test("a phone paired with an older host groups its one-row-per-site list by profile", () => {
  const rows = importedProfiles([
    { site: "github.com", from: "Google Chrome · Work", at: 2 },
    { site: "linear.app", from: "Google Chrome · Work", at: 1 },
    { site: "vercel.com", from: "Safari · Safari", at: 1 },
  ]);
  assert.deepEqual(rows, [
    { from: "Google Chrome · Work", at: 2, sites: ["github.com", "linear.app"] },
    { from: "Safari · Safari", at: 1, sites: ["vercel.com"] },
  ]);
  assert.equal(importedLine(rows[0]!, 2), "2 sites · just now");
});

test("a current host's rows pass through, and nothing usable becomes an empty list", () => {
  const current = [{ from: "Firefox · work", at: 5, sites: ["github.com"], site: "1 site" }];
  assert.deepEqual(importedProfiles(current), [{ from: "Firefox · work", at: 5, sites: ["github.com"] }]);
  assert.deepEqual(importedProfiles(undefined), []);
  assert.deepEqual(importedProfiles([{ site: "x.com" }]), []);
});
