import { test } from "node:test";
import assert from "node:assert/strict";
import { nextRevival } from "./webview-revival.ts";

test("a WebView iOS reclaimed while the app was away starts again, but one that keeps dying stops", () => {
  let recent = nextRevival([], 0);
  assert.deepEqual(recent, [0]);
  recent = nextRevival(recent!, 1_000);
  recent = nextRevival(recent!, 2_000);
  assert.deepEqual(recent, [0, 1_000, 2_000]);
  assert.equal(nextRevival(recent!, 3_000), null);
  assert.deepEqual(nextRevival(recent!, 3 * 60 * 60 * 1000), [3 * 60 * 60 * 1000], "hours later it starts again");
});
