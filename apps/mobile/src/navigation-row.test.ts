import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

// Exercise the production cell cache without loading the screen's native controls in Node.
const source = readFileSync(new URL("./navigation-row.tsx", import.meta.url), "utf8");
const comparison = `import { sameRenderValues } from "${new URL("./render-values.ts", import.meta.url).href}";\n`;
const helper = comparison + source.slice(source.indexOf("export function createNavigationRowCache"), source.indexOf("export const NavigationRow"));
const { createNavigationRowCache } = (await import("data:text/javascript," + encodeURIComponent(stripTypeScriptTypes(helper)))) as {
  createNavigationRowCache: typeof import("./navigation-row").createNavigationRowCache;
};

type Inputs = { busy: boolean; loaded: boolean };
const rowCache = () =>
  createNavigationRowCache<{ key: string; title: string }, Inputs>((left, right) => left.busy === right.busy && left.loaded === right.loaded);

test("a row keeps all its props until its item or something it draws changes", () => {
  const cache = rowCache();
  const inputs = { busy: false, loaded: true };
  const a = cache.pick({ key: "a", title: "A" }, inputs);
  const b = cache.pick({ key: "b", title: "B" }, inputs);
  assert.equal(cache.pick({ key: "a", title: "A" }, { ...inputs }), a, "equal inputs from another read keep the row");
  assert.notEqual(cache.pick({ key: "b", title: "New B" }, inputs), b);
  assert.equal(cache.pick({ key: "a", title: "A" }, inputs), a, "another row's change leaves it");
  const changed = cache.pick({ key: "a", title: "A" }, { ...inputs, busy: true });
  assert.notEqual(changed, a);
  assert.equal(changed.item, a.item);
});

test("removed rows are pruned", () => {
  const cache = rowCache();
  const inputs = { busy: false, loaded: true };
  const first = cache.pick({ key: "a", title: "A" }, inputs);
  cache.prune(new Set());
  assert.notEqual(cache.pick({ key: "a", title: "A" }, inputs).item, first.item);
});
