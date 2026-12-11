import assert from "node:assert/strict";
import test from "node:test";
import { cameraProblem, dataUrlBase64, recordingType, videoName } from "./angelo-videos.ts";

test("a recording is MP4 where Chromium can make one, WebM otherwise, and named for when it was taken", () => {
  assert.equal(
    recordingType(() => true),
    "video/mp4;codecs=avc1,mp4a.40.2",
  );
  assert.equal(
    recordingType((type) => type.startsWith("video/webm")),
    "video/webm;codecs=vp9,opus",
  );
  assert.equal(
    recordingType(() => false),
    "",
  );
  const at = new Date(2026, 11, 11, 9, 5, 7);
  assert.equal(videoName("video/mp4", at), "Video 2026-12-11 09.05.07.mp4");
  assert.equal(videoName("video/webm;codecs=vp9,opus", at), "Video 2026-12-11 09.05.07.webm");
});

test("a refused camera points at the system settings; a missing or busy one says what to do instead", () => {
  assert.deepEqual(cameraProblem(new DOMException("denied", "NotAllowedError")).settings, true);
  assert.match(cameraProblem(new DOMException("none", "NotFoundError")).message, /No camera/);
  assert.equal(cameraProblem(new DOMException("busy", "NotReadableError")).settings, false);
  assert.match(cameraProblem(new DOMException("busy", "NotReadableError")).message, /Another app/);
});

test("a recording's bytes come out whole even when its type names two codecs", () => {
  assert.equal(dataUrlBase64("data:video/mp4;codecs=avc1,mp4a.40.2;base64,AAAAIGZ0eXA="), "AAAAIGZ0eXA=");
  assert.equal(dataUrlBase64("data:video/webm;base64,GkXfow=="), "GkXfow==");
});
