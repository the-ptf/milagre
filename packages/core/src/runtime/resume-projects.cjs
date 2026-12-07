const { resolveProject } = require("../project-identity.cjs");

/** Opens each recent Project, and the Chats home, that has a turn to resume or a queued message to send. */
async function resumeRecentProjects({ chatsHome, recentProjects, states, readRawState, readProject }) {
  const resolved = new Set();
  const homes = (await chatsHome.exists()) ? [chatsHome.path] : [];
  for (const recentPath of [...(await recentProjects().list()).map((entry) => entry.path), ...homes]) {
    let projectPath = recentPath;
    try {
      projectPath = (await resolveProject(recentPath)).path;
      if (resolved.has(projectPath)) continue;
      resolved.add(projectPath);
      const stored = states.has(projectPath) ? null : await readRawState(projectPath);
      if (!Object.values(stored?.sessions ?? {}).some((session) => session.resumeTurn || (session.queued?.length && !session.queueHeld))) continue;
      await readProject(projectPath);
    } catch (error) {
      console.warn(`Milagre couldn't resume the chats of ${projectPath}:`, error.message);
    }
  }
}

module.exports = { resumeRecentProjects };
