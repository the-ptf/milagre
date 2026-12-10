import assert from "node:assert/strict";
import test from "node:test";
import { designFeedbackMessage } from "@milagre/shared/artifact";
import {
  artifactPageSections,
  artifactRouteParams,
  artifactShortcuts,
  lastArtifactPage,
  pageEntries,
  readPageChoice,
  rememberCanvas,
  rememberChoice,
  rememberedChoice,
  rememberPage,
  rememberedTab,
  transcriptChoice,
  versionSections,
} from "./artifact-pages.ts";

test("the page menu offers Paradise when the Chat has designs, then the page's tabs or its title", () => {
  const tabs = [
    { id: "overview", title: "Overview" },
    { id: "headers", title: "Headers" },
  ];
  const both = artifactPageSections({ canvas: true, page: { title: "HTTP", tabs }, current: { kind: "page", tab: "headers" } });
  assert.deepEqual(
    both.flatMap((section) => section.items.map((item) => [item.id, item.title, !!item.checked])),
    [
      ["canvas", "Paradise", false],
      ["page:overview", "Overview", false],
      ["page:headers", "Headers", true],
    ],
  );
  assert.equal(both[1]!.title, "HTTP");
  const plain = artifactPageSections({ canvas: true, page: { title: "HTTP", tabs: [] }, current: { kind: "canvas" } });
  assert.deepEqual(
    plain.flatMap((section) => section.items.map((item) => [item.id, item.title, !!item.checked])),
    [
      ["canvas", "Paradise", true],
      ["page:", "HTTP", false],
    ],
  );
  assert.equal(pageEntries(artifactPageSections({ canvas: false, page: { title: "HTTP", tabs: [] }, current: { kind: "page", tab: "" } })), 1);
  assert.equal(pageEntries(artifactPageSections({ canvas: true, page: null, current: { kind: "canvas" } })), 1);
  assert.deepEqual(readPageChoice("page:headers"), { kind: "page", tab: "headers" });
  assert.deepEqual(readPageChoice("canvas"), { kind: "canvas" });
  assert.equal(readPageChoice("share"), null);
});

test("each Chat remembers the page last viewed, the design and choice on its canvas and the tab of its page", () => {
  rememberCanvas("mac", "/p#1", "login", "login:2");
  rememberPage("mac", "/p#1", "page", "headers");
  assert.deepEqual(lastArtifactPage("mac", "/p#1"), { last: "page", design: "login", page: { id: "page", tab: "headers" } });
  assert.equal(rememberedChoice("mac", "/p#1"), "login:2");
  rememberChoice("mac", "/p#1", undefined);
  assert.equal(rememberedChoice("mac", "/p#1"), undefined, "a take-back sent in the Chat clears it");
  rememberChoice("mac", "/p#1", "login:2");
  assert.equal(rememberedTab("mac", "/p#1", "page"), "headers");
  assert.equal(rememberedTab("mac", "/p#1", "another"), undefined, "a replaced page starts on its first tab");
  assert.equal(rememberedTab("mac", "/p#2", "page"), undefined);
  rememberCanvas("mac", "/p#1", "signup", undefined);
  assert.equal(lastArtifactPage("mac", "/p#1")?.last, "canvas");
  assert.equal(rememberedChoice("mac", "/p#1"), undefined, "a choice taken back on the canvas is forgotten");
});

test("switching pages on the phone replaces every param, clearing a comment the sheet was opened on", () => {
  assert.deepEqual(artifactRouteParams({ hostId: "mac", chatId: "/p#1", id: "login" }), {
    hostId: "mac",
    chatId: "/p#1",
    id: "login",
    kind: undefined,
    library: undefined,
    version: undefined,
    chosen: undefined,
    tab: undefined,
    comment: undefined,
    requestId: undefined,
  });
  assert.equal(artifactRouteParams({ hostId: "mac", chatId: "/p#1", id: "page", html: true, tab: "headers" }).kind, "html");
  assert.equal(artifactRouteParams({ hostId: "mac", chatId: "/p#1", id: "library:home", library: "iphone" }).library, "iphone");
});

test("the Project library's pages come after the Chat's own, and a design's versions list newest first", () => {
  const sections = artifactPageSections({
    canvas: true,
    page: null,
    library: [
      { id: "iphone", name: "iPhone" },
      { id: "kit", name: "Kit" },
    ],
    current: { kind: "library", page: "kit" },
    openLibrary: true,
  });
  assert.deepEqual(
    sections.map((section) => [section.title ?? "", section.items.map((item) => [item.id, !!item.checked])]),
    [
      ["", [["canvas", false]]],
      [
        "Project library",
        [
          ["library:iphone", false],
          ["library:kit", true],
          ["open-library", false],
        ],
      ],
    ],
  );
  assert.deepEqual(readPageChoice("library:kit"), { kind: "library", page: "kit" });
  assert.deepEqual(versionSections(1, 1), []);
  assert.deepEqual(
    versionSections(3, 2)[0]!.items.map((item) => [item.title, !!item.checked]),
    [
      ["Version 3 (latest)", false],
      ["Version 2", true],
      ["Version 1", false],
    ],
  );
});

test("the Chat menu offers Paradise once the Chat has designs and the Artifact once it has an HTML page", () => {
  assert.deepEqual(artifactShortcuts(0, null), []);
  assert.deepEqual(
    artifactShortcuts(1, null).map((item) => [item.title, item.subtitle]),
    [["Paradise", "1 design"]],
  );
  assert.deepEqual(
    artifactShortcuts(3, { title: "Release notes" }).map((item) => [item.id, item.title, item.subtitle]),
    [
      ["open-paradise", "Paradise", "3 designs"],
      ["open-artifact", "Artifact", "Release notes"],
    ],
  );
  assert.deepEqual(
    artifactShortcuts(0, { title: "Report" }).map((item) => item.title),
    ["Artifact"],
  );
});

test("the loaded messages give the Chat's choice and the choices they take back", () => {
  const a = { id: "login", version: 2, title: "Login" };
  const b = { id: "signup", version: 1, title: "Sign up" };
  const chose = (ref: typeof a) => designFeedbackMessage({ choice: ref, comments: [] });
  const took = (ref: typeof a) => designFeedbackMessage({ unchoice: ref, comments: [] });
  assert.deepEqual(transcriptChoice(["hi"]), { chosen: undefined, taken: "" }, "an older choice may sit before the loaded page");
  assert.deepEqual(transcriptChoice([chose(a), chose(b)]), { chosen: "signup:1", taken: "" });
  assert.deepEqual(transcriptChoice([took(a), "thanks"]), { chosen: undefined, taken: "login:2" });
  assert.deepEqual(transcriptChoice([chose(a), took(a), chose(b), took(b)]), { chosen: null, taken: "login:2 signup:1" });
  assert.deepEqual(transcriptChoice([chose(a), took(a)]), { chosen: null, taken: "login:2" }, "a choice taken back replaces any older one too");
});
