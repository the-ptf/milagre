export const CHOICE = /^I chose the design ".*?" \(([a-z0-9-]+), version (\d+)\)\. Continue from this one\.(?:\n|$)/;
export const UNCHOICE = /^I took back my choice of the design "(.*)" \(([a-z0-9-]+), version (\d+)\)\. Don't continue from it\.$/;

export function chosenDesign(bodies) {
  let chosen = null;
  for (const body of bodies) {
    const [, id, version] = CHOICE.exec(body) ?? [];
    if (id && version) chosen = { id, version: Number(version) };
    const [, , takenId, takenVersion] = UNCHOICE.exec(body) ?? [];
    if (chosen && takenId === chosen.id && Number(takenVersion) === chosen.version) chosen = null;
  }
  return chosen;
}

const DESIGN_TOOLS = new Set(["design_show", "design_apply"]);
const MAX_OPTIONS = 6;

/**
 * The designs a Chat offered as options and the user hasn't picked from: two or more designs in one group, shown
 * since the last choice. Empty while a choice stands or the Chat showed fewer than two in any group. Only a choice
 * from the designs shown since the last one starts a new round; taking a choice back brings back the current round.
 */
export function designsToPick(messages) {
  let since = new Map();
  let cleared = new Map();
  let chosen = null;
  for (const message of messages) {
    if (message.role === "user") {
      const body = message.body ?? "";
      const [, id] = CHOICE.exec(body) ?? [];
      if (id) {
        chosen = id;
        if (since.has(id)) cleared = since;
        since = new Map();
      }
      const [, , taken] = UNCHOICE.exec(body) ?? [];
      if (taken && taken === chosen) {
        chosen = null;
        since = new Map([...cleared, ...since]);
        cleared = new Map();
      }
      continue;
    }
    for (const step of message.steps ?? []) {
      const ref = step.artifact;
      if (!ref || !DESIGN_TOOLS.has(step.tool) || ref.format === "html" || ref.inline || ref.id === chosen) continue;
      since.delete(ref.id);
      since.set(ref.id, { id: ref.id, title: ref.title, group: ref.group ?? "" });
    }
  }
  const groups = new Map();
  for (const { id, title, group } of since.values()) groups.set(group, [...(groups.get(group) ?? []), { id, title }]);
  const options = [...groups.values()].findLast((designs) => designs.length >= 2) ?? [];
  return options.slice(0, MAX_OPTIONS);
}
