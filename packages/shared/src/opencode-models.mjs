const PREFIX = "opencode:";

const LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"];

/** The two OpenCode providers Milagre lists: the Go subscription and Zen, OpenCode's own gateway (its free models among them). */
export const OPENCODE_GROUPS = Object.freeze({ "opencode-go": "OpenCode Go", opencode: "OpenCode Zen" });

// Zen's free models as OpenCode 2.4.3 lists them, for a computer where `opencode` hasn't answered yet.
export const OPENCODE_AGENT_OPTIONS = Object.freeze([
  { value: "opencode/big-pickle", name: "Big Pickle", efforts: [], contextWindow: 200_000 },
  { value: "opencode/deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash Free", efforts: ["low", "high", "max"], contextWindow: 200_000 },
]);

// The Go model the picker recommends while OpenCode lists it; otherwise the first Go model, else Big Pickle.
const RECOMMENDED = "opencode-go/glm-5.3";
const FALLBACK = "opencode/big-pickle";

export const openCodeModelId = (value) => `${PREFIX}${value}`;

/** OpenCode's own `<provider>/<model>` id for Milagre's `opencode:` id; an id without the prefix is passed on as it is. */
export function resolveOpenCodeModel(model) {
  if (typeof model !== "string" || !model) return undefined;
  return model.startsWith(PREFIX) ? model.slice(PREFIX.length) : model;
}

/** OpenCode's variants as Milagre's efforts, lightest first. `none` and OpenCode-only names aren't efforts. */
export const openCodeEfforts = (variants) => LEVELS.filter((level) => (Array.isArray(variants) ? variants : []).includes(level));

const providerOf = (value) => value.slice(0, value.indexOf("/"));

/**
 * The model a helper turn (a title, a commit message) runs on, from the ids OpenCode offers: a Go Flash model when the
 * Go subscription is there, else Big Pickle, so a Go user's text stays on Go rather than on a free model.
 */
export function openCodeHelperModel(values) {
  const offered = (Array.isArray(values) ? values : []).filter((value) => typeof value === "string" && Object.hasOwn(OPENCODE_GROUPS, providerOf(value)));
  return (
    offered.find((value) => value.startsWith("opencode-go/") && /flash/i.test(value)) ??
    (offered.includes(FALLBACK) ? FALLBACK : (offered.find((value) => value.startsWith("opencode-go/")) ?? offered[0]))
  );
}

/** OpenCode's Go and Zen models as Milagre's models: Go first, each under its provider's heading. */
export function openCodeModels(options) {
  const valid = (Array.isArray(options) ? options : []).filter(
    (option) => typeof option?.value === "string" && Object.hasOwn(OPENCODE_GROUPS, providerOf(option.value)),
  );
  const listed = valid.length ? valid : OPENCODE_AGENT_OPTIONS;
  const order = Object.keys(OPENCODE_GROUPS);
  const sorted = [...listed].sort((a, b) => order.indexOf(providerOf(a.value)) - order.indexOf(providerOf(b.value)));
  const recommended = sorted.find((option) => option.value === RECOMMENDED) ?? sorted.find((option) => option.value.startsWith("opencode-go/")) ?? sorted[0];
  return sorted.map((option) => ({
    id: openCodeModelId(option.value),
    name: option.name?.trim() || option.value,
    description: option.description?.trim() ?? "",
    recommended: option === recommended,
    efforts: openCodeEfforts(option.efforts),
    ...(option.contextWindow > 0 ? { contextWindow: option.contextWindow } : {}),
    group: OPENCODE_GROUPS[providerOf(option.value)],
    ultracode: false,
    fastMode: false,
  }));
}
