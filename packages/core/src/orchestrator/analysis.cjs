const PROVIDERS = new Set(["claude", "codex", "antigravity", "kiro", "grok", "opencode", "pi"]);

const FINDINGS_HANDOFF = [
  'When analysis, an audit or an analyzer run finds concrete, actionable code changes within the requested scope, dispatch small execution tasks directly with orchestrator_send({ prompt: "...", execution: true }). Do not wait for the developer to request implementation again.',
  "Each execution prompt names the Project, exact files and findings, the change to make, how to verify it and the small PR to open. Omit analysis and replyTo so execution gets its own task Chat and the owner's normal outcome. Check orchestrator_tasks first and do not dispatch work already covered by an execution task; the current analysis task does not count as execution coverage.",
  'Pure questions ("how does X work?", "what is missing?") are answer-only, even if the answer mentions possible improvements. Explicit report-only or no-follow-up requests are also answer-only. Do not dispatch tasks for them or for speculative findings.',
  "Follow the Project's rules and the owner's scope. Merging, deploying and publishing still require approval. Report which tasks were dispatched only after the tool succeeds; if dispatch fails, report the blocker.",
].join("\n");

function checkedAnalysis(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !PROVIDERS.has(value.provider))
    throw new Error("Choose an analysis provider: Claude, Codex, Antigravity, Kiro, Grok, OpenCode or Pi.");
  if (value.model !== undefined && (typeof value.model !== "string" || !value.model.trim() || value.model.length > 120))
    throw new Error("Choose a model for this analysis.");
  return { provider: value.provider, ...(value.model ? { model: value.model.trim() } : {}) };
}

function parseAnalysis(text, selection) {
  const command = text.match(/^\/analy[sz]e\s+([^:]+):\s*([\s\S]+)$/i);
  const speech = text.replace(/^(?:(?:can|could|would) you\s+)?(?:please\s+)?/i, "").replace(/[, ]+please[.!?]*$/i, "");
  const spoken = speech.match(/^analy[sz]e with\s+((?:claude|codex|antigravity|kiro|grok|opencode|pi)\b[^:,]*)[:,]\s*([\s\S]+)$/i);
  const suffix = speech.match(/^analy[sz]e\s+([\s\S]+?)\s+(?:with|using)\s+((?:claude|codex|antigravity|kiro|grok|opencode|pi)\s+[^\n]+?)[.!?]?$/i);
  const use = speech.match(/^use\s+((?:claude|codex|antigravity|kiro|grok|opencode|pi)\b.*?)\s+to analy[sz]e\s+([\s\S]+)$/i);
  const match = command ?? spoken ?? use;
  const choice = match?.[1] ?? suffix?.[2];
  if (/^\/analy[sz]e\b/i.test(text) && !command)
    throw new Error("Use /analyze provider/model: your question. For example, /analyze codex/gpt-6.2-astra: review authentication in milagre.");
  if (!choice) return selection === undefined ? null : { prompt: text, selection: checkedAnalysis(selection) };
  const parts = choice.trim().match(/^(\w+)(?:[ /]+(.+))?$/);
  const parsed = checkedAnalysis({ provider: parts?.[1]?.toLowerCase(), model: parts?.[2] });
  if (selection !== undefined) throw new Error("Choose the analysis model in the command or the request options, not both.");
  const prompt = (match?.[2] ?? suffix[1]).trim();
  if (!prompt) throw new Error("Include what you want analyzed after the model choice.");
  return { prompt, selection: parsed };
}

const DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

const modelWords = (text) =>
  text
    .toLowerCase()
    .replace(/^(?:gpt|claude)[- ]?/, "")
    .replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine)\b/g, (digit) => String(DIGITS.indexOf(digit)))
    .replace(/\b(?:point|dot)\b/g, ".")
    .replace(/[^a-z0-9]/g, "");

async function resolveAnalysis(selection, models, projectPath, exactOnly = false) {
  const checked = checkedAnalysis(selection);
  const available = (await models(projectPath))?.[checked.provider] ?? [];
  const exact = available.find((model) => model.id === checked.model);
  const matches = checked.model
    ? available.filter((model) => [model.id, model.name].filter(Boolean).some((name) => modelWords(name) === modelWords(checked.model)))
    : available.filter((model) => model.recommended);
  const picked = exact ?? (!exactOnly && matches.length === 1 ? matches[0] : null);
  if (!picked)
    throw new Error(`${checked.model ?? "The default model"} is unavailable or ambiguous for ${checked.provider}. Choose a model offered by that provider.`);
  return { provider: checked.provider, model: picked.id };
}

function analysisPrompt(prompt) {
  return `${prompt}\n\n<analysis_request>\nAnalyze this request and report your findings. Read code and use research tools as needed. Do not edit files, implement changes or create a pull request in this analysis Chat.\n${FINDINGS_HANDOFF}\n</analysis_request>`;
}

module.exports = { parseAnalysis, resolveAnalysis, analysisPrompt, FINDINGS_HANDOFF };
