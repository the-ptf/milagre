const { resolveDirectModel } = require("../direct-run.cjs");
const { checkedImages } = require("../orchestrator/images.cjs");
const { titleFromPrompt } = require("@milagre/shared/orchestrator");

function createDirectRunner({ projects, models, createWorktree, send }) {
  return async function run(request = {}) {
    if (typeof request.prompt !== "string" || !request.prompt.trim() || request.prompt.length > 20000)
      throw new Error("Type the work to run (up to 20,000 characters).");
    if (request.permissionMode !== undefined && !["ask", "auto", "full"].includes(request.permissionMode))
      throw new Error("Choose Ask, Auto or Full permission mode.");
    const listed = await projects();
    const target = request.projectPath ?? request.project;
    const matching = target ? listed.filter((entry) => entry.path === target || entry.name.toLowerCase() === String(target).toLowerCase()) : listed;
    if (matching.length !== 1) throw new Error('Choose one Project with project="Project name", or pass projectPath to chat run.');
    const projectPath = matching[0].path;
    const options = resolveDirectModel(request, await models(projectPath));
    const images = checkedImages(request.images);
    const worktreeId = await createWorktree(projectPath, titleFromPrompt(request.prompt));
    const { sessionId } = await send({
      projectPath,
      worktreeId,
      sessionId: null,
      ...options,
      permissionMode: request.permissionMode ?? "auto",
      body: request.prompt,
      prompt: request.prompt,
      images,
      files: [],
    });
    return { kind: "direct", projectPath, sessionId, ...options };
  };
}

module.exports = { createDirectRunner };
