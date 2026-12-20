const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { removeRoutineSkill, saveWithSkill } = require("./routine-skill.cjs");

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "routine-skill-"));
  const project = path.join(base, "project");
  const home = path.join(base, "home");
  fs.mkdirSync(project);
  fs.mkdirSync(home);
  const routine = (skill, extra = {}) => ({
    name: "Ship",
    trigger: { kind: "skill", name: skill },
    target: { kind: "new-chat", projectPath: project, workspace: "worktree" },
    ...extra,
  });
  const file = (skill, root = project) => path.join(root, ".agents", "skills", skill, "SKILL.md");
  return { base, project, home, routine, file, save: (next, previous, write = () => "saved") => saveWithSkill(next, write, { previous, home }) };
}

test("saving a skill Routine writes its skill, and a name another skill has is refused", async () => {
  const { routine, file, save } = setup();
  assert.equal(await save(routine("ship-flow", { flow: { steps: [] } })), "saved");
  assert.match(fs.readFileSync(file("ship-flow"), "utf8"), /Starts the Ship flow/);
  await assert.rejects(save(routine("Ship-Flow")), /already exists/);
});

test("an Angelo Routine's skill goes in the home folder", async () => {
  const { home, routine, file, save } = setup();
  await save(routine("tidy", { target: { kind: "orchestrator" } }));
  assert.ok(fs.existsSync(file("tidy", home)));
});

test("a name that leaves the skills folder writes nothing", async () => {
  const { base, routine, save } = setup();
  for (const name of ["../../../out", "/out", "..", "a/b", "a:b"]) await assert.rejects(save(routine(name)), /skill name/, name);
  assert.deepEqual(fs.readdirSync(base).sort(), ["home", "project"]);
  assert.deepEqual(fs.readdirSync(path.join(base, "project")), []);
});

test("a Routine that couldn't be saved takes back only the file it wrote", async () => {
  const { routine, file, save } = setup();
  const helper = path.join(path.dirname(file("review")), "helper.js");
  fs.mkdirSync(path.dirname(helper), { recursive: true });
  fs.writeFileSync(helper, "kept");
  const fail = () => {
    throw new Error("prompt must be a non-empty string");
  };
  await assert.rejects(save(routine("review"), null, fail), /prompt/);
  assert.equal(fs.existsSync(file("review")), false);
  assert.equal(fs.readFileSync(helper, "utf8"), "kept");
  await assert.rejects(save(routine("fresh"), null, fail), /prompt/);
  assert.equal(fs.existsSync(path.dirname(file("fresh"))), false);
});

test("the skill follows the Routine's new name and title, and goes away with the Routine", async () => {
  const { routine, file, save, home } = setup();
  const first = routine("ship");
  await save(first);
  const retitled = routine("ship", { name: "Release" });
  await save(retitled, first);
  assert.match(fs.readFileSync(file("ship"), "utf8"), /Starts the Release Routine/);
  const renamed = routine("release", { name: "Release" });
  await save(renamed, retitled);
  assert.equal(fs.existsSync(file("ship")), false);
  assert.ok(fs.existsSync(file("release")));
  await removeRoutineSkill(renamed, { home });
  assert.equal(fs.existsSync(path.dirname(file("release"))), false);
});

test("a skill someone edited is never rewritten or deleted", async () => {
  const { routine, file, save, home } = setup();
  const first = routine("ship");
  await save(first);
  fs.writeFileSync(file("ship"), "---\nname: ship\ndescription: mine\n---\nMine\n");
  const retitled = routine("ship", { name: "Release" });
  await save(retitled, first);
  await removeRoutineSkill(retitled, { home });
  assert.match(fs.readFileSync(file("ship"), "utf8"), /Mine/);
});
