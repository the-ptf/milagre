const hasMessages = (state, session) => (session.summary?.count ?? 0) > 0 || (state.messages ?? []).some((message) => message.session_id === session.id);

/**
 * Removes the Worktree `worktreeId` of the Project at `projectPath` that a Run made, when nothing in it is worth keeping:
 * no uncommitted changes, no commits on neither its base nor its upstream (worktree-cleanup.cjs `removable`), and no open
 * pull request from its branch. Repositories with a remote are checked even without a tracking upstream. A lookup that
 * fails keeps the Worktree.
 *
 * It is kept too when it isn't a Worktree Milagre made for the Run (no base, the Project folder, a Link's), when a Chat
 * there is running (`busy`), when the Run's Chat was kept by the user (its `routine.hidden` is false), or when another
 * Chat with messages that isn't archived uses it.
 *
 * Otherwise every Chat with messages there (the Run's, a retry's) or already archived lets go of the Worktree (`closeChat`), is archived and
 * moved to the Project folder's Worktree with `formerWorktree` naming where it ran (`moveChats`), since a Chat leaves the
 * Project with its Worktree; then `remove(worktreePath)` removes the Worktree the way worktree_remove does, and each moved
 * Chat is retired (`retireChat`). From the first release until the Worktree is gone, sends to its Chats wait (`hold`), and a
 * waiting send counts as `busy`, so it keeps the Worktree instead of being stopped by the release. The move happens only if no Chat there was reopened, moved or archived since it was
 * read (`expect`); otherwise everything is kept. Only a never-used Chat (not archived, no messages) stays with the Worktree
 * and goes with it. A removal that fails moves back, not retired, the Chats still where the move put them (`restorable`). Resolves with
 * `{ removed: true }` or `{ removed: false, reason }`; never throws.
 */
async function retireRunWorktree({
  projectPath,
  worktreeId,
  chatIds,
  state: readState,
  busy,
  hold = () => () => {},
  status,
  hasRemote,
  openPullRequest,
  closeChat,
  retireChat,
  moveChats,
  remove,
}) {
  const keep = (reason) => ({ removed: false, reason });
  let release = () => {};
  try {
    const state = await readState(projectPath);
    const worktree = state?.worktrees?.[worktreeId];
    if (!worktree) return keep("the Worktree is gone");
    if (!worktree.base || worktree.path === projectPath || worktree.sharedChat) return keep("Milagre didn't make this Worktree for the Run");
    const home = Object.values(state.worktrees).find((item) => item.path === projectPath);
    if (!home) return keep("the Project folder isn't in the Project");
    const runChats = new Set(chatIds.map(String));
    const sessions = Object.values(state.sessions ?? {}).filter((session) => session.worktree_id === worktree.id);
    const keyOf = (session) => `${projectPath}#${session.id}`;
    for (const session of sessions) {
      if (busy(keyOf(session))) return keep("a Chat there is running");
      if (runChats.has(keyOf(session))) {
        if (session.routine?.hidden === false) return keep("the Run's Chat was kept");
      } else if (!session.archived && hasMessages(state, session)) {
        return keep("another Chat uses the Worktree");
      }
    }
    const checked = await status(worktree);
    if (!checked?.removable) return keep(checked?.uncommitted ? "it has uncommitted changes" : "it has commits on neither its base nor its upstream");
    if (await hasRemote(worktree)) {
      const pr = await openPullRequest(worktree);
      if (!pr.known) return keep("its pull requests couldn't be checked");
      if (pr.open) return keep("its branch has an open pull request");
    }
    const moved = sessions.filter((session) => session.archived || hasMessages(state, session));
    const expect = Object.fromEntries(sessions.map((session) => [session.id, { worktree_id: session.worktree_id, archived: Boolean(session.archived) }]));
    const empty = sessions.filter((session) => !session.archived && !hasMessages(state, session)).map((session) => session.id);
    const running = (id) => busy(`${projectPath}#${id}`);
    const changed = async () => {
      const current = await readState(projectPath);
      return !current || moveRefused(current, Object.keys(expect).map(Number), expect, running, empty);
    };
    release = hold(sessions.map(keyOf));
    for (const session of moved) {
      if (await changed()) return keep("a Chat there changed while it was checked");
      await closeChat(keyOf(session));
    }
    const formerWorktree = { path: worktree.path, name: worktree.name, ...(checked.branch ? { branch: checked.branch } : {}) };
    if ([...moved, ...sessions].some((session) => busy(keyOf(session)))) return keep("a Chat there is running");
    const before = await moveChats(
      projectPath,
      moved.map((session) => session.id),
      { worktreeId: home.id, formerWorktree, archive: empty, expect, busy: running },
    );
    if (!before) return keep("a Chat there changed while it was checked");
    try {
      await remove(worktree);
    } catch (error) {
      await moveChats(projectPath, Object.keys(before).map(Number), { restore: before }).catch(() => {});
      return keep(error?.message ?? String(error));
    }
    release();
    for (const session of moved) await retireChat(keyOf(session));
    return { removed: true };
  } catch (error) {
    return keep(error?.message ?? String(error));
  } finally {
    release();
  }
}

/**
 * Whether the move `retireRunWorktree` checked must be refused, read inside the same state update that makes it: a
 * Chat left or reopened, a Chat started running, a new Chat joined the Worktree, or a Chat to archive in place (`empty`)
 * got messages since the check.
 */
function moveRefused(state, ids, expect, busy = () => false, empty = []) {
  const worktrees = new Set(Object.values(expect).map((entry) => entry.worktree_id));
  const changed = (id) =>
    state.sessions[id]?.worktree_id !== expect[id]?.worktree_id || Boolean(state.sessions[id]?.archived) !== Boolean(expect[id]?.archived);
  const joined = Object.values(state.sessions).some((session) => worktrees.has(session.worktree_id) && !(session.id in expect));
  const used = empty.some((id) => state.sessions[id] && hasMessages(state, state.sessions[id]));
  return joined || used || [...new Set([...ids, ...Object.keys(expect).map(Number)])].some((id) => changed(id) || busy(id));
}

/** Whether a failed removal may move `session` back to `previous`: only while it still sits where the move wrote it. */
const restorable = (session, previous) => Boolean(session && previous && session.archived && session.worktree_id === previous.written);

module.exports = { retireRunWorktree, moveRefused, restorable };
