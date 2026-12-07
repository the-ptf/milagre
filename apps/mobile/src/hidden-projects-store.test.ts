import { test } from "node:test";
import assert from "node:assert/strict";
import { applyHiddenProjects, createHiddenProjectsStore } from "./hidden-projects-store.ts";
import { memoryStorage as storage } from "./test-storage.ts";

test("applyHiddenProjects ignores the computer's hidden flag and applies the phone's hidden set", () => {
  const result = applyHiddenProjects(new Set(["/code/b", "milagre-link:checkout"]), [
    { path: "/code/a", name: "a", hidden: true },
    { path: "/code/b", name: "b" },
    { path: "milagre-link:checkout", name: "Checkout" },
  ]);
  assert.deepEqual(result, [
    { path: "/code/a", name: "a" },
    { path: "/code/b", name: "b", hidden: true },
    { path: "milagre-link:checkout", name: "Checkout", hidden: true },
  ]);
});

test("hidden projects survive a relaunch, per computer, without affecting other computers", async () => {
  const disk = storage();
  const first = createHiddenProjectsStore(disk);
  await first.setHidden("relay://mac", "/code/a", true);
  await first.setHidden("relay://mac", "/code/b", true);
  await first.setHidden("relay://mac", "/code/b", false);
  await first.setHidden("https://studio", "/code/c", true);
  assert.deepEqual([...first.hidden("relay://mac")], ["/code/a"]);
  const launch = createHiddenProjectsStore(disk);
  assert.deepEqual(
    await launch.apply("relay://mac", [
      { path: "/code/a", name: "a" },
      { path: "/code/b", name: "b", hidden: true },
    ]),
    [
      { path: "/code/a", name: "a", hidden: true },
      { path: "/code/b", name: "b" },
    ],
  );
  assert.deepEqual(await launch.apply("https://studio", [{ path: "/code/c", name: "c" }]), [{ path: "/code/c", name: "c", hidden: true }]);
  assert.deepEqual(await launch.apply("https://other", [{ path: "/code/a", name: "a", hidden: true }]), [{ path: "/code/a", name: "a" }]);
});

test("a long list of hidden Projects survives a cold launch and an edit before the first read", async () => {
  const disk = storage();
  const host = "relay://mac";
  const paths = Array.from({ length: 200 }, (_, index) => `/Users/someone/Code/project-number-${index}`);
  const store = createHiddenProjectsStore(disk);
  await Promise.all(paths.map((path) => store.setHidden(host, path, true)));
  const reopened = createHiddenProjectsStore(disk);
  await reopened.setHidden(host, paths[0]!, false);
  assert.deepEqual([...(await createHiddenProjectsStore(disk).load(host))], paths.slice(1));
});
