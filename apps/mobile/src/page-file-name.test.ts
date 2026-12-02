import assert from "node:assert/strict";
import { test } from "node:test";
import { pageFileName } from "./page-file-name.ts";

test("a page gets a new file name when any of its content changes, scripts included", () => {
  const page = "<html><script>helper(1)</script><p>Hi</p></html>";
  assert.equal(pageFileName("artifact", "r1", page), pageFileName("artifact", "r1", page));
  assert.notEqual(pageFileName("artifact", "r1", page), pageFileName("artifact", "r1", page.replace("helper(1)", "helper(2)")));
  assert.match(pageFileName("designs", "r1", page), /^designs-r1-[a-z0-9]+\.html$/);
});
