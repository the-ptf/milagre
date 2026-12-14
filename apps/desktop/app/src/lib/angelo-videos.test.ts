import assert from "node:assert/strict";
import test from "node:test";
import { dataUrlBase64, tooLong } from "./angelo-videos.ts";

test("a video's bytes come out whole even when its type names two codecs", () => {
  assert.equal(dataUrlBase64("data:video/mp4;codecs=avc1,mp4a.40.2;base64,AAAAIGZ0eXA="), "AAAAIGZ0eXA=");
  assert.equal(dataUrlBase64("data:video/webm;base64,GkXfow=="), "GkXfow==");
});

test("a video over the 50 MiB attachment limit is refused before it is read", () => {
  assert.equal(tooLong(50 * 1024 * 1024), false);
  assert.equal(tooLong(50 * 1024 * 1024 + 1), true);
});
