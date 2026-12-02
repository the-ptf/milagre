const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { BUNDLED_SKILLS_DIRECTORY } = require("./bundled-skills.cjs");
const { GENUI_COMPONENTS } = require("@milagre/shared/genui");

const skill = fs.readFileSync(path.join(BUNDLED_SKILLS_DIRECTORY, "genui", "SKILL.md"), "utf8");

test("the genui skill lists every component of the contract with its props in positional order, and nothing else", () => {
  const rows = [...skill.matchAll(/^\| `(\w+)\(([^)]*)\)` \|/gm)].map((match) => [
    match[1],
    match[2]
      .split(",")
      .map((arg) => arg.trim().replace(/\?$/, ""))
      .filter(Boolean),
  ]);
  const expected = Object.entries(GENUI_COMPONENTS).map(([name, { props }]) => [name, Object.keys(props.shape)]);
  assert.deepEqual(rows, expected);
});

test("the genui skill marks optional props with a question mark, as the contract does", () => {
  for (const [name, { props }] of Object.entries(GENUI_COMPONENTS)) {
    const row = new RegExp(`^\\| \`${name}\\(([^)]*)\\)\` \\|`, "m").exec(skill);
    assert.ok(row, `${name} is in the skill`);
    const optional = row[1]
      .split(",")
      .map((arg) => arg.trim())
      .filter((arg) => arg.endsWith("?"))
      .map((arg) => arg.slice(0, -1));
    const expected = Object.entries(props.shape)
      .filter(([, schema]) => schema.safeParse(undefined).success)
      .map(([key]) => key);
    assert.deepEqual(optional, expected, `${name} optional props`);
  }
});

test("the design skill lists exactly the bundled catalog fonts", () => {
  const { DESIGN_CATALOG_FAMILIES } = require("@milagre/shared/design");
  const design = fs.readFileSync(path.join(BUNDLED_SKILLS_DIRECTORY, "design", "SKILL.md"), "utf8");
  const list = /^## Fonts\n\n.*\n\n(.+)\.\n/m.exec(design)?.[1];
  assert.ok(list, "the Fonts section has its list of families");
  assert.deepEqual(list.split(", "), DESIGN_CATALOG_FAMILIES);
});

test("the Claude plugin lists bundled skills an agent may load on its own, and none a user or PR action starts", () => {
  const { bundledSkillNames } = require("./bundled-skills.cjs");
  const { skills } = JSON.parse(fs.readFileSync(path.join(BUNDLED_SKILLS_DIRECTORY, ".claude-plugin", "plugin.json"), "utf8"));
  const listed = skills.map((entry) => entry.replace(/^\.\//, ""));
  for (const name of listed) assert.ok(bundledSkillNames().includes(name), `${name} is a bundled skill`);
  for (const name of ["tldr", "milagre-fix-ci", "milagre-address-review", "milagre-resolve-conflicts", "milagre-update-branch"])
    assert.ok(!listed.includes(name), `${name} stays out of the plugin`);
  for (const name of ["artifacts", "design", "browser", "simulator", "genui", "desktop", "qa-fleet"])
    assert.ok(listed.includes(name), `${name} is in the plugin`);
});

test("skill_read returns a skill and the files it links to, and nothing outside its folder", async () => {
  const [tool] = require("./bundled-skills.cjs").skillReadToolDefinitions();
  assert.match(await tool.run({ name: "artifacts" }), /^Skill artifacts\. .*\n\n---\nname: artifacts/s);
  await assert.rejects(tool.run({ name: "nope" }), /no skill named nope/);
  await assert.rejects(tool.run({ name: "design", file: "../artifacts/SKILL.md" }), /inside the skill's folder/);
  await assert.rejects(tool.run({ name: "design", file: "missing.md" }), /has no file missing\.md/);
});

test("a file read or read command of a bundled SKILL.md counts as loading that skill; an edit does not", () => {
  const { bundledSkillRead } = require("./bundled-skills.cjs");
  const file = path.join(BUNDLED_SKILLS_DIRECTORY, "artifacts", "SKILL.md");
  assert.equal(bundledSkillRead({ file }), "artifacts");
  assert.equal(bundledSkillRead({ command: `cat "${file}" | tail -40` }), "artifacts");
  assert.equal(bundledSkillRead({ command: `sed -i '' s/a/b/ "${file}"` }), null);
  assert.equal(bundledSkillRead({ file: "/elsewhere/bundled-skills/artifacts/SKILL.md" }), null);
});
