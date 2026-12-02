const { parseDirectRun, resolveDirectModel } = require("@milagre/shared/direct-run");

async function directChatRequest(request, models) {
  if (request?.compact || request?.prAction || request?.linearIssue || request?.githubIssue) return request;
  const direct = parseDirectRun(request?.body);
  if (!direct) return request;
  if (direct.project) throw new Error("This Chat already belongs to a Project. Open the requested Project or use chat run.");
  const options = resolveDirectModel(direct, await models(request.projectPath));
  const suffix = request.prompt?.startsWith(request.body) ? request.prompt.slice(request.body.length) : "";
  return { ...request, ...options, prompt: direct.prompt + suffix };
}

module.exports = { parseDirectRun, resolveDirectModel, directChatRequest };
