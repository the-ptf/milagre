const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { discoverSkills } = require("../skills.cjs");

function skillMarkdown(name, title, flow) {
  const kind = flow ? "flow" : "Routine";
  const description = `Starts the ${title} ${kind}.`;
  return `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n\n# ${name}\n\nUsing \`/${name}\` starts the ${kind} "${title}". Milagre runs it in its own Chat. Acknowledge the request and do not repeat that work here.\n`;
}

/**
 * Writes `<project>/.agents/skills/<name>/SKILL.md` (the home folder, when the Routine is Angelo's) so `/name` is a real
 * skill. Refuses a name already discovered for that Project. A missing Project path is a test fixture: nothing is written.
 * `previousName` is this Routine's current skill, which may already be on disk.
 */
async function createRoutineSkill({ projectPath, name, title, flow, previousName }) {
  if (projectPath && !fs.existsSync(projectPath)) return { created: false };
  const root = projectPath || os.homedir();
  const { skills } = await discoverSkills(projectPath || null);
  const taken = skills.find((skill) => skill.name.toLowerCase() === String(name).toLowerCase());
  const same = previousName && previousName.toLowerCase() === String(name).toLowerCase();
  if (taken && !same) throw new Error(`A skill named ${taken.name} already exists.`);
  const file = path.join(root, ".agents", "skills", name, "SKILL.md");
  if (fs.existsSync(file)) return { created: false, file };
  await fsp.mkdir(path.dirname(file), { recursive: true });
  try {
    await fsp.writeFile(file, skillMarkdown(name, title, flow), { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST") throw new Error(`A skill named ${name} already exists.`, { cause: error });
    throw error;
  }
  return { created: true, file };
}

function saveRoutineCreate(store, webhooks, input, target) {
  return withRoutineSkill({ ...input, target }, () =>
    input.trigger?.kind === "webhook" ? webhooks.create({ ...input, target }) : store.create({ ...input, target, createdBy: { kind: "user" } }),
  );
}

function saveRoutineUpdate(store, webhooks, id, checked) {
  const current = store.get(id);
  const webhook = current?.trigger.kind === "webhook";
  return withRoutineSkill(
    { ...current, ...checked, target: checked.target ?? current?.target, trigger: checked.trigger ?? current?.trigger },
    () => (webhook ? webhooks.update(id, checked) : store.update(id, checked)),
    current?.trigger?.kind === "skill" ? current.trigger.name : undefined,
  ).then((routine) => ({ routine, webhook }));
}

async function withRoutineSkill(routine, write, previousName) {
  if (routine?.trigger?.kind !== "skill") return write();
  const projectPath = routine.target?.kind === "new-chat" ? routine.target.projectPath : undefined;
  const made = await createRoutineSkill({
    projectPath,
    name: routine.trigger.name,
    title: routine.name,
    flow: Boolean(routine.flow),
    previousName,
  });
  try {
    return await write();
  } catch (error) {
    if (made.created) await fsp.rm(path.dirname(made.file), { recursive: true, force: true });
    throw error;
  }
}

module.exports = { createRoutineSkill, saveRoutineCreate, saveRoutineUpdate, withRoutineSkill };
