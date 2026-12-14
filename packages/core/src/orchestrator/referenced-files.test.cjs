const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { fileMentions, referencedFiles, heldFiles } = require("./referenced-files.cjs");

function folder(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "milagre-files-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a path with spaces is found where it exists, and only path words travel, never the sentence after it", (t) => {
  const home = folder(t);
  const capture = "Library/Application Support/scrawl/captures/scrawl-1-2-6.scrawl";
  fs.mkdirSync(path.join(home, capture, "frames"), { recursive: true });
  const prompt = `Before changing anything, open contact-sheet.png and inspect frames/ in ~/${capture}. Use the marks, words, and visual context.`;
  assert.deepEqual(fileMentions(prompt), [[`~/${capture}`, "~/Library/Application"]]);
  assert.deepEqual(referencedFiles([prompt], { home }), [{ paths: [`~/${capture}`, "~/Library/Application"], here: true }]);
});

test("each file counts once across the message and its brief, and a path ends where the next one starts", () => {
  const files = fileMentions(["Use ~/a.png", "Read ~/a.png first, then ~/b.png and ~/c.png."].join("\n"));
  assert.deepEqual(
    files.map((paths) => paths.at(-1)),
    ["~/a.png", "~/b.png", "~/c.png"],
  );
});

test("a last segment with a space is found unquoted, and two files in one spaced folder stay two", (t) => {
  const home = folder(t);
  fs.mkdirSync(path.join(home, "Downloads", "New Folder"), { recursive: true });
  fs.writeFileSync(path.join(home, "Downloads", "New Folder.pdf"), "");
  fs.writeFileSync(path.join(home, "Downloads", "New Folder", "a.png"), "");
  const files = referencedFiles(["Read ~/Downloads/New Folder.pdf now, then compare ~/Downloads/New Folder/a.png with ~/Downloads/New Folder/b.png"], { home });
  assert.deepEqual(
    files.map((file) => file.here),
    [true, true, false],
  );
});

test("a quoted path is taken whole, so a folder named like its first word doesn't count as the file", (t) => {
  const home = folder(t);
  fs.mkdirSync(path.join(home, "Downloads", "New"), { recursive: true });
  const [file] = referencedFiles(['Open "~/Downloads/New Folder/a.png" please'], { home });
  assert.deepEqual(file, { paths: ["~/Downloads/New Folder/a.png"], here: false });
});

test("Windows paths count, and skills, one-segment words and plain words don't", () => {
  assert.deepEqual(
    fileMentions("/tldr crop C:\\Users\\v\\shot.png then /fix it").map((paths) => paths.at(-1)),
    ["C:\\Users\\v\\shot.png"],
  );
});

test("another computer answers which of the sent paths it holds, in order, and refuses anything that isn't a list of paths", (t) => {
  const home = folder(t);
  fs.writeFileSync(path.join(home, "one.png"), "");
  assert.deepEqual(heldFiles({ paths: ["~/one.png", "~/two.png", "not a path"] }, { home }), { held: [true, false, false] });
  assert.throws(() => heldFiles({ paths: "~/one.png" }), /at most 100 paths/);
  assert.throws(() => heldFiles({ paths: Array.from({ length: 101 }, () => "~/x") }), /at most 100 paths/);
});
