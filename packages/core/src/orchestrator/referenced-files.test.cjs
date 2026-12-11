const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathMentions, resolvePath, referencedFiles, heldFiles } = require("./referenced-files.cjs");

function folder(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "milagre-files-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a path with spaces resolves to the longest start that exists, without the sentence after it", (t) => {
  const dir = folder(t);
  const capture = path.join(dir, "Application Support", "scrawl", "captures", "scrawl-1-2-6.scrawl");
  fs.mkdirSync(path.join(capture, "frames"), { recursive: true });
  const prompt = `Before changing anything, open contact-sheet.png and inspect frames/ in ${capture}. Use the marks, words, and visual context.`;
  const [mention] = pathMentions(prompt);
  assert.equal(resolvePath(mention), capture);
});

test("home paths, quoted paths and several paths on a line are each found; slash commands and missing files are not resolved", (t) => {
  const home = folder(t);
  fs.writeFileSync(path.join(home, "notes.md"), "");
  fs.mkdirSync(path.join(home, "shots"));
  fs.writeFileSync(path.join(home, "shots", "a.png"), "");
  const prompt = `/tldr read \`~/notes.md\`, then compare (${home}/shots/a.png) with ~/gone/b.png.`;
  const mentions = pathMentions(prompt);
  assert.equal(mentions.length, 3, "/tldr is a skill, not a path");
  assert.deepEqual(
    mentions.map((mention) => resolvePath(mention, { home })),
    [path.join(home, "notes.md"), path.join(home, "shots", "a.png"), null],
  );
});

test("files inside the task's Project don't count, since Git carries them to any computer", (t) => {
  const dir = folder(t);
  const project = path.join(dir, "app");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, "README.md"), "");
  fs.writeFileSync(path.join(dir, "brief.pdf"), "");
  const files = referencedFiles([`Follow ${dir}/brief.pdf and update ${project}/README.md`], project);
  assert.deepEqual(files, [{ mention: `${dir}/brief.pdf and update ${project}/README.md`, here: true }]);
});

test("another computer answers which of the sent paths it holds, in order, and refuses anything that isn't a list of paths", (t) => {
  const home = folder(t);
  fs.writeFileSync(path.join(home, "one.png"), "");
  assert.deepEqual(heldFiles({ paths: ["~/one.png and more", "~/two.png", "not a path"] }, { home }), { held: [true, false, false] });
  assert.throws(() => heldFiles({ paths: "~/one.png" }), /at most 20 paths/);
  assert.throws(() => heldFiles({ paths: Array.from({ length: 21 }, () => "~/x") }), /at most 20 paths/);
});
