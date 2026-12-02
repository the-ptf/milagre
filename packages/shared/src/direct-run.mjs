const PROVIDERS = new Set(["claude", "codex", "antigravity", "kiro", "grok", "opencode", "pi"]);
const OPTION_NAMES = { model: "model", effort: "effort", fast: "fastMode", ultracode: "ultracode", project: "project" };

function parseOptions(text) {
  const options = {};
  let rest = text.trim();
  while (rest) {
    const match = /^(\w+)=(?:"([^"\n]+)"|'([^'\n]+)'|([^\s]+))(?:\s+|$)/.exec(rest);
    if (!match || !Object.hasOwn(OPTION_NAMES, match[1].toLowerCase()))
      throw new Error('Use model=, effort=, fast=true|false, ultracode=true|false or project="Project name" before the colon.');
    const name = OPTION_NAMES[match[1].toLowerCase()];
    if (Object.hasOwn(options, name)) throw new Error(`Specify ${match[1]} only once.`);
    const value = match[2] ?? match[3] ?? match[4];
    if (["fastMode", "ultracode"].includes(name)) {
      if (!["true", "false"].includes(value)) throw new Error(`${match[1]} must be true or false.`);
      options[name] = value === "true";
    } else options[name] = value;
    rest = rest.slice(match[0].length);
  }
  return options;
}

function promptDivider(text) {
  let quote = null;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ":" && (!text[index + 1] || /\s/.test(text[index + 1]))) return { index };
  }
  return null;
}

export function parseDirectRun(text) {
  if (typeof text !== "string") return null;
  const input = text.trim();
  const prefix = /^(?:please\s+)?run\s+(?:this\s+)?(?:on|with|using)\s+(?:tool\s+)?([\w-]+)\b/i.exec(input);
  if (prefix) {
    const provider = prefix[1].toLowerCase();
    if (!PROVIDERS.has(provider)) throw new Error(`Unknown provider "${prefix[1]}". Choose Claude, Codex, Antigravity, Kiro, Grok, OpenCode or Pi.`);
    const tail = input.slice(prefix[0].length);
    const divider = promptDivider(tail);
    if (!divider && /run\s+this\s/i.test(prefix[0]))
      return { provider, ...parseOptions(tail), prompt: "Continue the work requested in this Chat.", context: true };
    if (!divider) throw new Error("Add the work after a colon, for example: run on Codex effort=high: review this code.");
    const prompt = tail.slice(divider.index + 1).trim();
    if (!prompt) throw new Error("Type the work to run after the colon.");
    return { provider, ...parseOptions(tail.slice(0, divider.index)), prompt };
  }
  const suffix = /^(?:please\s+)?run\s+([^\n]+?)\s+(?:on|with|using)\s+(?:tool\s+)?(claude|codex|antigravity|kiro|grok|opencode|pi)(\s+\w+=.*)?[.!]?$/i.exec(
    input,
  );
  const unknown = !suffix && /^run\s+.+\s+(?:on|with|using)\s+tool\s+([\w-]+)(?:\s|[.!]|$)/i.exec(input);
  if (unknown) throw new Error(`Unknown provider "${unknown[1]}". Choose Claude, Codex, Antigravity, Kiro, Grok, OpenCode or Pi.`);
  return suffix ? { provider: suffix[2].toLowerCase(), ...parseOptions(suffix[3] ?? ""), prompt: suffix[1] } : null;
}

export function resolveDirectModel(request, catalog) {
  const provider = request.provider;
  if (!PROVIDERS.has(provider)) throw new Error("Choose Claude, Codex, Antigravity, Kiro, Grok, OpenCode or Pi.");
  const models = catalog?.[provider];
  if (!models?.length) throw new Error(`No models are available for ${provider}. Check its installation and sign-in in Settings.`);
  const wanted = request.model?.toLowerCase();
  const names = wanted ? [wanted, `${provider}:${wanted}`] : [];
  const matches = models.filter((entry) => names.includes(entry.id.toLowerCase()) || entry.name?.toLowerCase() === wanted);
  const model = wanted ? (matches.length === 1 ? matches[0] : null) : (models.find((entry) => entry.recommended) ?? models[0]);
  if (!model) throw new Error(`Model "${request.model}" is not available on ${provider}. Use an id or full name from agent:models.`);
  if (request.effort !== undefined && !model.efforts?.includes(request.effort))
    throw new Error(`Model ${model.id} does not support effort=${request.effort}. Available: ${model.efforts?.join(", ") || "none"}.`);
  for (const option of ["fastMode", "ultracode"]) {
    if (request[option] !== undefined && typeof request[option] !== "boolean") throw new Error(`${option} must be true or false.`);
    if (request[option] === true && !model[option]) throw new Error(`Model ${model.id} does not support ${option}.`);
  }
  return {
    provider,
    model: model.id,
    effort: request.effort ?? model.defaultEffort,
    fastMode: request.fastMode ?? false,
    ultracode: request.ultracode ?? false,
  };
}

export function isDirectRun(text) {
  try {
    return parseDirectRun(text) !== null;
  } catch {
    return true;
  }
}
