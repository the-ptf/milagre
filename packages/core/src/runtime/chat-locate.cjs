const path = require("node:path");
const { realpath } = require("node:fs/promises");

function createChatLocator({ knownProjects, loadedWorktreeProject, commonDir, sessions }) {
  async function ownerOf(folder) {
    const known = await knownProjects();
    if (known.includes(folder)) return folder;
    const loaded = loadedWorktreeProject(folder);
    if (loaded) return loaded;
    const main = await commonDir(folder).then(
      (dir) => path.dirname(dir),
      () => null,
    );
    if (!main) return null;
    for (const projectPath of known) if (projectPath === main || (await realpath(projectPath).catch(() => null)) === main) return projectPath;
    return null;
  }
  return async function locate(request) {
    const requested = typeof request?.path === "string" ? request.path : "";
    const sessionId = request?.sessionId;
    if (!path.isAbsolute(requested) || !Number.isSafeInteger(sessionId) || sessionId < 1) throw new Error("Give a Project path and a Chat number.");
    const projectPath = await ownerOf(path.resolve(requested));
    if (!projectPath) return { missing: "project" };
    return (await sessions(projectPath))?.[sessionId] ? { projectPath, sessionId } : { missing: "chat", projectPath };
  };
}

module.exports = { createChatLocator };
