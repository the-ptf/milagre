const { computerMentionTokens, projectMentionLabel, projectMentionTokens } = require("@milagre/shared/prompt-parts");
const { leadingSkill } = require("@milagre/shared/orchestrator-thread");

/** The computer a message names with `@computer:`, the first one when it names several. */
function mentionedComputer(prompt) {
  return computerMentionTokens(prompt ?? "")[0]?.name ?? null;
}

/**
 * The task Chat's prompt: `@project:` and `@computer:` already decided where the work runs, so they read as plain names
 * there. Left as mentions, the task Chat would try to send its own work to that computer again.
 */
function withoutRoutingMentions(prompt) {
  const tokens = [...projectMentionTokens(prompt).map((token) => ({ ...token, name: projectMentionLabel(token.name) })), ...computerMentionTokens(prompt)].sort(
    (a, b) => b.start - a.start,
  );
  let text = prompt;
  for (const token of tokens) text = text.slice(0, token.start) + token.name + text.slice(token.end);
  return text;
}

/**
 * A lookup or a run in a Project's own Chat happens on this computer. When the request names another computer, it
 * becomes a task that only replies, so placement can send it there.
 */
function placeableRoute(route, request, thisMac) {
  const wanted = mentionedComputer(request);
  if (!wanted || (thisMac && wanted.toLowerCase() === thisMac.toLowerCase())) return route;
  if (route.intent !== "run" && route.intent !== "assist") return route;
  return { ...route, intent: "task", brief: null, question: null, reply: null, replyOnly: true };
}

/** A brief rewrites the request in the router's words; a skill the request opened with still opens the task's prompt. */
function keepLeadingSkill(request, prompt) {
  const name = leadingSkill(request);
  if (!name || prompt.trimStart().startsWith(`/${name}`)) return prompt;
  return `/${name} ${prompt}`;
}

module.exports = { mentionedComputer, withoutRoutingMentions, keepLeadingSkill, placeableRoute };
