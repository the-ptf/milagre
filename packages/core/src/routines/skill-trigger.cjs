const crypto = require("node:crypto");
const { projectOfKey } = require("@milagre/shared/agent-runs");
const { renderRoutinePrompt } = require("@milagre/shared/routine-prompt");

let bound = null;

function bindSkillRoutines(store) {
  bound = store;
  return store;
}

function skillPrompt(template, event) {
  const name = String(event?.name ?? "");
  const text = String(event?.text ?? "");
  return renderRoutinePrompt(template, { "skill.name": name, "skill.text": text }, { "skill.text": `message that used /${name}` });
}

function enqueueSkillUses(store, request, names) {
  if (!store || request?.routineRun || !Array.isArray(names) || names.length === 0) return [];
  const projectPath = typeof request.chatId === "string" ? projectOfKey(request.chatId) : "";
  const wanted = new Set(names.map((name) => String(name).toLowerCase()));
  const stamp = request.messageId ?? crypto.randomUUID();
  const text = typeof request.prompt === "string" ? request.prompt : "";
  const items = [];
  for (const routine of store.list()) {
    const trigger = routine.trigger;
    if (trigger?.kind !== "skill" || !routine.enabled || routine.completedAt) continue;
    if (!wanted.has(String(trigger.name).toLowerCase())) continue;
    const target = routine.target;
    if (target?.kind === "new-chat") {
      if (target.projectPath !== projectPath) continue;
    } else if (target?.kind !== "orchestrator") continue;
    items.push({
      routineId: routine.id,
      event: { kind: "skill", key: `skill:${String(trigger.name).toLowerCase()}:${stamp}`, name: trigger.name, text },
    });
  }
  return items.length ? store.enqueueMany(items) : [];
}

function noteSkillUses(request, names) {
  return enqueueSkillUses(bound, request, names);
}

module.exports = { bindSkillRoutines, enqueueSkillUses, noteSkillUses, skillPrompt };
