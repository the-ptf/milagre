const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { discoverSkills } = require("../skills.cjs");
const { checkTrigger } = require("./trigger.cjs");

function skillText({ name: title, flow, trigger: { name } }) {
  const kind = flow ? "flow" : "Routine";
  const description = `Starts the ${title} ${kind}.`;
  return `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n\n# ${name}\n\nUsing \`/${name}\` starts the ${kind} "${title}". Milagre runs it in its own Chat. Acknowledge the request and do not repeat that work here.\n`;
}

const skillRoot = ({ target }, home) => (target?.kind === "new-chat" ? target.projectPath : home);
const skillFile = (routine, home) => path.join(skillRoot(routine, home), ".agents", "skills", routine.trigger.name, "SKILL.md");
const startsFromSkill = (routine) => routine?.trigger?.kind === "skill";

async function removeFile(file) {
  await fsp.rm(file, { force: true });
  await fsp.rmdir(path.dirname(file)).catch(() => {});
}

const isUntouched = async (file, routine) => (await fsp.readFile(file, "utf8").catch(() => null)) === skillText(routine);

/** Deletes a Routine's own SKILL.md, unless someone has edited it since Milagre wrote it. */
async function removeRoutineSkill(routine, { home = os.homedir() } = {}) {
  if (!startsFromSkill(routine)) return;
  const file = skillFile(routine, home);
  if (await isUntouched(file, routine)) await removeFile(file);
}

async function createSkillFile(routine, file, previousFile, home) {
  const root = skillRoot(routine, home);
  if (!(await fsp.stat(root).catch(() => null))?.isDirectory()) throw new Error("The Project folder is no longer there.");
  const { name } = routine.trigger;
  const { skills, shadowed } = await discoverSkills(root === home ? null : root, { home });
  const taken = [...skills, ...shadowed].find((skill) => skill.name.toLowerCase() === name.toLowerCase() && skill.path !== previousFile);
  if (taken) throw new Error(`A skill named ${taken.name} already exists.`);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const handle = await fsp.open(file, "wx").catch((error) => {
    if (error.code === "EEXIST") throw new Error(`A skill named ${name} already exists.`, { cause: error });
    throw error;
  });
  try {
    await handle.writeFile(skillText(routine), "utf8");
  } catch (error) {
    await handle.close();
    await removeFile(file);
    throw error;
  }
  await handle.close();
}

async function isSameFile(left, right) {
  if (left === right) return true;
  const [a, b] = await Promise.all([left, right].map((file) => fsp.stat(file).catch(() => null)));
  return !!a && !!b && a.dev === b.dev && a.ino === b.ino;
}

async function rewriteSkill(file, previous, next, write) {
  if (skillText(next) === skillText(previous) || !(await isUntouched(file, previous))) return write();
  const staged = `${file}.next`;
  let saved;
  try {
    await fsp.writeFile(staged, skillText(next), "utf8");
    saved = await write();
  } catch (error) {
    await fsp.rm(staged, { force: true }).catch(() => {});
    throw error;
  }
  await fsp.rename(staged, file).catch((error) => console.warn("[routines] couldn't update a Routine's skill file", error));
  return saved;
}

/**
 * Saves a Routine through `write`. One that starts from a skill also gets `.agents/skills/<name>/SKILL.md`, in its Project
 * or, for an Angelo Routine, in the home folder, so `/name` is a skill everywhere. `previous` is the Routine being changed:
 * its skill follows a new name, folder or title.
 */
async function saveWithSkill(routine, write, { previous = null, home = os.homedir() } = {}) {
  if (!startsFromSkill(routine)) return write();
  const next = { ...routine, trigger: checkTrigger(routine.trigger, previous ?? undefined) };
  const file = skillFile(next, home);
  const previousFile = previous ? skillFile(previous, home) : null;
  if (previousFile && (await isSameFile(previousFile, file))) return rewriteSkill(previousFile, previous, next, write);
  await createSkillFile(next, file, previousFile, home);
  let saved;
  try {
    saved = await write();
  } catch (error) {
    await removeFile(file);
    throw error;
  }
  await removeRoutineSkill(previous, { home }).catch((error) => console.warn("[routines] couldn't delete a renamed skill's old file", error));
  return saved;
}

module.exports = { removeRoutineSkill, saveWithSkill };
