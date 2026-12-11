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
 * The titles of the designs a Chat offered as options and the user hasn't picked from: two or more designs in one
 * group, shown since the last choice. Empty while a choice stands or the Chat showed fewer than two in any group.
 */
export function designsToPick(messages) {
  const shown = new Map();
  let since = new Map();
  let chosen = null;
  for (const message of messages) {
    if (message.role === "user") {
      const body = message.body ?? "";
      const [, id] = CHOICE.exec(body) ?? [];
      if (id) {
        chosen = id;
        since = new Map();
      }
      const [, , taken] = UNCHOICE.exec(body) ?? [];
      if (taken && taken === chosen) {
        chosen = null;
        since = new Map(shown);
      }
      continue;
    }
    for (const step of message.steps ?? []) {
      const ref = step.artifact;
      if (!ref || !DESIGN_TOOLS.has(step.tool) || ref.format === "html" || ref.inline) continue;
      const design = { title: ref.title, group: ref.group ?? "" };
      shown.delete(ref.id);
      shown.set(ref.id, design);
      if (ref.id === chosen) continue;
      since.delete(ref.id);
      since.set(ref.id, design);
    }
  }
  const groups = new Map();
  for (const design of since.values()) groups.set(design.group, [...(groups.get(design.group) ?? []), design.title]);
  const options = [...groups.values()].findLast((titles) => titles.length >= 2) ?? [];
  return options.slice(0, MAX_OPTIONS);
}
