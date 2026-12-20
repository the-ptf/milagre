const { projectOfKey } = require("@milagre/shared/agent-runs");
const { renderRoutinePrompt } = require("@milagre/shared/routine-prompt");
const { invokedSkills } = require("../skills.cjs");

function skillPrompt(template, { name, text }) {
  return renderRoutinePrompt(template, { "skill.name": name, "skill.text": text }, { "skill.text": `message that used /${name}` });
}

/** An event for each Routine whose skill a sent message uses. `text` is what was typed, without what Milagre adds to it. */
function skillUses(store, { chatId, messageId, text }) {
  const projectPath = projectOfKey(chatId);
  const listening = store
    .list()
    .filter(
      ({ trigger, target, enabled, completedAt }) =>
        trigger.kind === "skill" && enabled && !completedAt && (target.kind === "orchestrator" || target.projectPath === projectPath),
    );
  const used = invokedSkills(
    text,
    listening.map((routine) => routine.trigger.name),
  );
  return listening
    .filter((routine) => used.has(routine.trigger.name.toLowerCase()))
    .map(({ id, trigger: { name } }) => ({
      routineId: id,
      event: { kind: "skill", key: `skill:${name.toLowerCase()}:${chatId}:${messageId}`, name, text },
    }));
}

/** Queues those Runs. A failure never stops the message that used the skill. */
function noteSkillUses(store, scheduler, use) {
  try {
    const items = skillUses(store, use);
    return items.length ? scheduler.enqueueEvents(items) : [];
  } catch (error) {
    console.warn("[routines] couldn't start a skill's Routines", error);
    return [];
  }
}

module.exports = { noteSkillUses, skillPrompt };
