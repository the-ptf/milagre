const { SCOUT_PROMPT } = require("./scout.cjs");

const SCOUT_NAME = "Daily scout";
const SCOUT_CRON = "0 9 * * *";

const isScout = (routine) => routine.name === SCOUT_NAME && routine.target?.kind === "orchestrator" && routine.trigger?.kind === "schedule";

/**
 * Keeps the "Daily scout" Routine in step with the `ideasScout` setting: one Routine while Angelo and the setting are on,
 * none otherwise. A Routine the owner deleted turns the setting off instead of coming back; pausing it changes nothing.
 * `reconcile` is safe to call any time and runs one at a time; it resolves to whether its last pass worked.
 */
function createScoutRoutine({ store, routines, timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone }) {
  let running = null;
  let again = false;

  const rememberId = (id, patch = {}) =>
    store.update((current) => ({
      ...current,
      settings: { ...current.settings, ...patch },
      ideas: { ...current.ideas, scoutRoutineId: id },
    }));

  async function pass() {
    const { settings, ideas } = store.read();
    const wanted = settings.enabled && settings.ideasScout;
    const listed = routines.list().routines;
    const known = ideas.scoutRoutineId ? listed.find((routine) => routine.id === ideas.scoutRoutineId) : null;
    if (!wanted) {
      if (known) await routines.remove(known.id);
      if (ideas.scoutRoutineId) rememberId(null);
      return;
    }
    if (known) return;
    if (ideas.scoutRoutineId) return rememberId(null, { ideasScout: false });
    const adopted = listed.find(isScout);
    if (adopted) return rememberId(adopted.id);
    const created = await routines.create({
      name: SCOUT_NAME,
      prompt: SCOUT_PROMPT,
      trigger: { kind: "schedule", cron: SCOUT_CRON, timezone: timezone() },
      target: { kind: "orchestrator" },
    });
    rememberId(created.id);
  }

  function reconcile() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      let worked;
      do {
        again = false;
        try {
          await pass();
          worked = true;
        } catch (error) {
          console.warn("[orchestrator] couldn't update the Daily scout Routine:", error.message);
          worked = false;
        }
      } while (again);
      return worked;
    })().finally(() => (running = null));
    return running;
  }

  return { reconcile, isScout: (routineId) => routineId === store.read().ideas.scoutRoutineId };
}

module.exports = { createScoutRoutine, SCOUT_NAME, SCOUT_CRON };
