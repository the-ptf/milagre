import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

test("the viewer still calls functions it defines once Wrangler's bundler renames them", async () => {
  const bundled = await build({
    stdin: { contents: 'export { VIEWER_HEAD } from "./viewer.mjs";', resolveDir: fileURLToPath(new URL(".", import.meta.url)), loader: "js" },
    bundle: true,
    format: "esm",
    write: false,
    keepNames: false,
  });
  const { VIEWER_HEAD } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
  const script = VIEWER_HEAD.slice(VIEWER_HEAD.indexOf("<script>") + 8, -"</script>".length);
  const defined = new Set([...script.matchAll(/function (mv\w+)\(/g)].map((match) => match[1]));
  const called = new Set([...script.matchAll(/(?<![\w.])(mv[A-Z]\w*)\(/g)].map((match) => match[1]));
  assert.ok(defined.has("mvStart"));
  assert.deepEqual(
    [...called].filter((name) => !defined.has(name)),
    [],
  );
});

test("a held frame loads nothing until mounted and gives its document back when unmounted", async () => {
  const { mvHold, mvMount } = await import("./lazy.mjs");
  const element = (tagName, attributes) => {
    const values = new Map(Object.entries(attributes));
    return {
      tagName,
      hasAttribute: (name) => values.has(name),
      getAttribute: (name) => values.get(name) ?? null,
      setAttribute: (name, value) => values.set(name, value),
      removeAttribute: (name) => values.delete(name),
    };
  };
  const frame = element("IFRAME", { srcdoc: "<p>design</p>", width: "390" });
  mvHold(frame);
  assert.equal(frame.hasAttribute("srcdoc"), false);
  assert.equal(frame.getAttribute("width"), "390");
  mvHold(frame);
  mvMount(frame, true);
  assert.equal(frame.getAttribute("srcdoc"), "<p>design</p>");
  mvMount(frame, false);
  assert.equal(frame.hasAttribute("srcdoc"), false);
  const image = element("IMG", { src: "data:image/svg+xml,<svg/>" });
  mvHold(image);
  assert.equal(image.hasAttribute("src"), false);
  mvMount(image, true);
  assert.equal(image.getAttribute("src"), "data:image/svg+xml,<svg/>");
  const plain = element("IMG", {});
  mvMount(plain, false);
  assert.equal(plain.hasAttribute("src"), false);
});
