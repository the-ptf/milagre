const { retireRunWorktree } = require("../routines/run-worktree.cjs");
const { mergedClean, worktreeStatus } = require("../worktree-cleanup.cjs");
const { mergedHeads } = require("../merged-work.cjs");

/**
 * Removes a Worktree its archived Chats left nothing in (retireRunWorktree), keeping each Chat readable in the Project
 * folder. With `mergedHeads`, work a merged pull request took in counts as saved, though a squash merge leaves its commits
 * on no branch and GitHub deletes the remote one. `done(byUrls)` is the Done sweep's: it reads the Chat's merged PRs first.
 */
function createChatWorktreeRetire({ states, chats, environmentReady, git, readPullRequestState, releaseChat, retireChat, moveRunChats, removeWorktree }) {
  function retire(projectPath, worktreeId, chatIds, { mergedHeads: heads = [] } = {}) {
    let checked = null;
    return retireRunWorktree({
      projectPath,
      worktreeId,
      chatIds,
      state: async (scope) => (states.has(scope) ? states.get(scope) : null),
      busy: (chatKey) => Boolean(chats.runs?.[chatKey] || chats.startingTurns?.has(chatKey) || chats.isBusy?.(chatKey) || chats.turnHolds?.sending(chatKey)),
      hold: (chatKeys) => chats.turnHolds?.hold(chatKeys) ?? (() => {}),
      status: async (worktree) => {
        await environmentReady;
        const status = await worktreeStatus(worktree.path, worktree.base).catch(() => null);
        const merged = Boolean(status) && !status.removable && (await mergedClean(status, worktree.path, heads));
        checked = merged ? { ...status, removable: true, merged } : status;
        return checked;
      },
      hasRemote: async (worktree) => Boolean((await git.text(worktree.path, ["remote"])).trim()),
      openPullRequest: async (worktree) => {
        const lookup = await readPullRequestState(worktree.path).catch(() => ({ known: false, pr: null }));
        return { known: lookup.known, open: lookup.pr?.state === "OPEN" };
      },
      closeChat: (chatKey) => releaseChat(chatKey),
      retireChat: (chatKey) => retireChat(chatKey, { mode: "run-cleanup" }),
      moveChats: (scope, sessionIds, change) => moveRunChats(scope, sessionIds, change),
      remove: async (worktree) => {
        const result = await removeWorktree(worktree.path, { projectPath, ...(checked?.merged ? { mergedHeads: heads } : {}) });
        if (!result?.removed && !result?.alreadyRemoved) throw new Error("The Worktree wasn't removed.");
      },
    });
  }
  retire.done = (byUrls) => async (projectPath, worktreeId, session) =>
    retire(projectPath, worktreeId, [`${projectPath}#${session.id}`], { mergedHeads: await mergedHeads(byUrls, session) });
  return retire;
}

module.exports = { createChatWorktreeRetire };
