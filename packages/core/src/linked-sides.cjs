const path = require("node:path");
const { computerOfKey, isLinkScopeKey, qualifyKey } = require("@milagre/shared/chat-scopes");
const { projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { linkedWorktrees } = require("./project-links.cjs");

const isLocalEnd = (end, projectId) => end.host === undefined && end.project_id === projectId;

/** A Link end on another paired computer as a linked side of this Chat, or null while no paired computer has its hostId. */
function remoteSide(item, remote, sourceWorktree) {
  const computer = remote?.list().find((entry) => entry.hostId === item.host);
  return computer ? { ...item, computerId: computer.id, computerName: computer.name, sourceWorktree } : null;
}

/** The qualified Worktree key `delegate` takes for a remote side, or null for a whole Project there. */
const remoteKey = (side) => (side.worktree_path === undefined ? null : qualifyKey(side.computerId, side.worktree_path));

const remoteName = (side) => (side.worktree_path === undefined ? "a Project" : path.basename(side.worktree_path));

function remoteRefusal(side) {
  const key = remoteKey(side);
  return key
    ? `That Worktree is on ${side.computerName}. Ask its agent with delegate (worktree: "${key}").`
    : `That Project is on ${side.computerName}. Ask its agent with delegate (computer: "${side.computerName}").`;
}

/** Whether a Worktree the agent named, bare or qualified, is this remote side. */
function remoteCovers(side, worktree) {
  if (!side.remote || typeof worktree !== "string") return false;
  if (side.worktree_path === undefined) return computerOfKey(worktree) === side.computerId;
  return worktree === remoteKey(side) || worktree === side.worktree_path;
}

/** The Links that join a Chat to a Worktree on the paired computer `computerId`, for its Delegation grants. */
const remoteLinkIds = (sides, computerId, worktree) =>
  sides.filter((side) => side.remote && side.computerId === computerId && side.worktree_path === worktree).flatMap((side) => side.link_ids);

/**
 * What the "Linked to" note names for an end on another computer: its Project and branch there when that computer
 * answers, and the computer. Null while no paired computer has its hostId.
 */
async function remoteLinkNote(item, remote) {
  const side = remoteSide(item, remote);
  if (!side) return null;
  const ask = (method) =>
    Promise.resolve(remote.invoke(side.computerId, method, [])).then(
      (list) => (Array.isArray(list) ? list : []),
      () => [],
    );
  const [registered, targets] = await Promise.all([ask("project:registry"), ask("delegation:targets")]);
  const entry = registered.find((candidate) => candidate?.id === side.project_id);
  const project =
    targets.find((candidate) => candidate?.worktrees?.some((worktree) => worktree.path === side.worktree_path)) ??
    targets.find((candidate) => entry && candidate?.path === entry.path);
  const branch = project?.worktrees?.find((worktree) => worktree.path === side.worktree_path)?.branch;
  const projectPath = project?.path ?? entry?.path;
  return {
    name: project?.name ?? entry?.name ?? remoteName(side),
    path: typeof projectPath === "string" ? qualifyKey(side.computerId, projectPath) : (remoteKey(side) ?? ""),
    branches: [branch ? `${branch} on ${side.computerName}` : `on ${side.computerName}`],
  };
}

/** Each Worktree linked to a Chat: on this computer with its Project, or on a paired computer (`remote: true`). */
function createLinkedSides({ registry, project, active, remote }) {
  return async function sides(chatId) {
    const projectPath = projectOfKey(chatId);
    const { projects, links } = await registry().snapshot();
    const state = await project(projectPath);
    const session = state.sessions[sessionIdFromKey(chatId)];
    const ownBindings = isLinkScopeKey(projectPath)
      ? (session?.worktrees ?? [])
      : [{ projectId: projects.find((entry) => entry.path === projectPath)?.id, worktreePath: state.worktrees[session?.worktree_id]?.path }];
    const owned = new Set(ownBindings.map((member) => member.worktreePath));
    const found = new Map();
    for (const member of ownBindings) {
      const source = projects.find((entry) => entry.id === member.projectId);
      if (!source || !member.worktreePath) continue;
      const relevant = links.filter((link) => isLocalEnd(link.a, source.id) || isLocalEnd(link.b, source.id));
      if (!relevant.length) continue;
      const ids = new Set([source.id, ...relevant.flatMap((link) => [link.a, link.b].filter((end) => end.host === undefined).map((end) => end.project_id))]);
      const reach = Object.fromEntries(
        await Promise.all(
          [...ids].map(async (id) => {
            const entry = projects.find((item) => item.id === id);
            return [id, entry ? await active(entry.path) : []];
          }),
        ),
      );
      for (const item of linkedWorktrees({ project_id: source.id, worktree_path: member.worktreePath }, relevant, reach)) {
        const key = item.remote ? `${item.host}\0${item.project_id}\0${item.worktree_path ?? ""}` : `${item.project_id}\0${item.worktree_path}`;
        if (found.has(key) || (!item.remote && owned.has(item.worktree_path))) continue;
        if (item.remote) {
          const side = remoteSide(item, remote, member.worktreePath);
          if (side) found.set(key, side);
          continue;
        }
        const entry = projects.find((candidate) => candidate.id === item.project_id);
        found.set(key, { ...item, projectPath: entry.path, projectName: entry.name, sourceWorktree: member.worktreePath });
      }
    }
    return [...found.values()];
  };
}

module.exports = { createLinkedSides, remoteCovers, remoteKey, remoteLinkIds, remoteLinkNote, remoteName, remoteRefusal };
