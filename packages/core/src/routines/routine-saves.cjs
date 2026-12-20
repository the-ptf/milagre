const { saveWithSkill } = require("./routine-skill.cjs");

/** Creating and changing a Routine from an app: its target is checked, and a skill Routine's skill is written with it. */
function createRoutineSaves({ store, webhooks, checkTarget, keepTarget, changed }) {
  return {
    async create(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("A Routine needs its settings.");
      const target = await checkTarget(input.target);
      const routine = await saveWithSkill({ ...input, target }, () =>
        input.trigger?.kind === "webhook" ? webhooks.create({ ...input, target }) : store.create({ ...input, target, createdBy: { kind: "user" } }),
      );
      if (input.trigger?.kind !== "webhook") changed();
      await keepTarget(routine);
      return routine;
    },
    async update(id, patch) {
      if (typeof id !== "string" || !id) throw new Error("Choose a Routine.");
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("A Routine change must be an object.");
      const checked = patch.target === undefined ? patch : { ...patch, target: await checkTarget(patch.target) };
      const previous = store.get(id);
      const webhook = previous?.trigger.kind === "webhook";
      const routine = await saveWithSkill({ ...previous, ...checked }, () => (webhook ? webhooks.update(id, checked) : store.update(id, checked)), {
        previous,
      });
      if (!webhook) changed();
      await keepTarget(routine);
      return routine;
    },
  };
}

module.exports = { createRoutineSaves };
