const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createRoutineSkill } = require("./routine-skill.cjs");

test("createRoutineSkill writes a new skill and refuses a name that already exists", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "routine-skill-"));
  const file = path.join(root, ".agents", "skills", "ship-flow", "SKILL.md");
  const made = await createRoutineSkill({ projectPath: root, name: "ship-flow", title: "Ship", flow: true });
  assert.equal(made.created, true);
  assert.match(fs.readFileSync(file, "utf8"), /Starts the Ship flow/);
  await assert.rejects(createRoutineSkill({ projectPath: root, name: "Ship-Flow", title: "Other", flow: false }), /already exists/);
  const again = await createRoutineSkill({ projectPath: root, name: "ship-flow", title: "Ship", flow: true, previousName: "ship-flow" });
  assert.equal(again.created, false);
  assert.equal(await createRoutineSkill({ projectPath: path.join(root, "missing"), name: "other", title: "T", flow: false }).then((result) => result.created), false);
});
