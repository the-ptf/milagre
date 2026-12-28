const { isTurnEnd, projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { withDiffStats } = require("@milagre/shared/project-edits");
const { isLinkScopeKey } = require("@milagre/shared/chat-scopes");

const EDIT_DEBOUNCE = 1200;
const FOCUS_THROTTLE = 5000;
const FILE_STEP_KINDS = new Set(["edit", "shell", "other"]);

class DiffRefresher {
  constructor({ states, scopeStates = states, readDiffStat, update, debounceMs = EDIT_DEBOUNCE, throttleMs = FOCUS_THROTTLE, now = Date.now }) {
    Object.assign(this, { states, scopeStates, readDiffStat, update, debounceMs, throttleMs, now });
    this.timers = new Map();
    this.lastFocus = new Map();
    this.stepKinds = new Map();
    this.pending = [];
    this.swept = [];
    this.active = 0;
    this.reads = 0;
    this.lastRead = new Map();
  }

  observe(chatId, event) {
    if (this.closed) return;
    if (event.type === "step-started" && event.step) {
      if (!this.stepKinds.has(chatId)) this.stepKinds.set(chatId, new Map());
      this.stepKinds.get(chatId).set(event.step.id, event.step.kind);
    }
    if (event.type === "step-completed") {
      const kinds = this.stepKinds.get(chatId);
      const kind = kinds?.get(event.id);
      kinds?.delete(event.id);
      if (kind !== undefined && !FILE_STEP_KINDS.has(kind)) return;
    }
    if (isTurnEnd(event)) this.stepKinds.delete(chatId);
    if (event.type !== "step-completed" && !isTurnEnd(event)) return;
    clearTimeout(this.timers.get(chatId));
    const timer = setTimeout(() => {
      this.timers.delete(chatId);
      void this.refreshChat(chatId).catch(() => {});
    }, this.debounceMs);
    timer.unref?.();
    this.timers.set(chatId, timer);
  }

  close() {
    this.closed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.stepKinds.clear();
    for (const job of [...this.pending.splice(0), ...this.swept.splice(0)]) job.resolve(null);
  }

  focused(projectPath) {
    if (this.closed || !projectPath || !this.states.has(projectPath)) return;
    if (this.now() - (this.lastFocus.get(projectPath) ?? -Infinity) < this.throttleMs) return;
    this.lastFocus.set(projectPath, this.now());
    void this.refresh(projectPath).catch(() => {});
  }

  focusedChat(chatId) {
    const projectPath = typeof chatId === "string" ? projectOfKey(chatId) : null;
    if (this.closed || !projectPath || !this.states.has(projectPath)) return;
    void this.refreshOpened(projectPath, sessionIdFromKey(chatId)).catch(() => {});
  }

  async refreshOpened(projectPath, sessionId) {
    const worktreeId = (await this.states.get(projectPath)).sessions[sessionId]?.worktree_id;
    if (worktreeId === undefined || this.closed) return;
    const key = `${projectPath}\0${worktreeId}`;
    const now = this.now();
    const recent = (read) => now - (this.lastFocus.get(read) ?? -Infinity) < this.throttleMs;
    if (recent(key)) return;
    this.lastFocus.set(key, now);
    await this.refresh(projectPath, [worktreeId]);
  }

  read(worktree, { sweep = false } = {}) {
    if (this.closed || !worktree) return Promise.resolve(null);
    return new Promise((resolve) => {
      if (sweep) this.swept.push({ worktree, resolve, after: this.reads });
      else this.pending.push({ worktree, resolve });
      this.drain();
    });
  }

  /** Reads run four at a time; a sweep's one at a time when nothing else reads, skipping a Worktree read since it was asked for. */
  drain() {
    while (!this.closed) {
      let job;
      if (this.active < 4 && this.pending.length) job = this.pending.shift();
      else if (this.active === 0 && this.swept.length) job = this.swept.shift();
      else return;
      const { worktree, resolve, after } = job;
      if (after !== undefined && (this.lastRead.get(worktree.path) ?? -1) >= after) {
        resolve(null);
        continue;
      }
      this.lastRead.set(worktree.path, this.reads++);
      this.active++;
      Promise.resolve()
        .then(() => this.readDiffStat(worktree.path, worktree.base))
        .catch(() => null)
        .then(resolve)
        .finally(() => {
          this.active--;
          this.drain();
        });
    }
  }

  async refreshChat(chatId) {
    const projectPath = projectOfKey(chatId);
    if (isLinkScopeKey(projectPath)) return this.refreshMembers(await this.linkWorktrees(chatId));
    if (!this.states.has(projectPath)) return;
    const worktreeId = (await this.states.get(projectPath)).sessions[sessionIdFromKey(chatId)]?.worktree_id;
    if (worktreeId !== undefined) await this.refresh(projectPath, [worktreeId]);
  }

  async linkWorktrees(chatId) {
    return (await this.scopeStates.get(projectOfKey(chatId)))?.sessions[sessionIdFromKey(chatId)]?.worktrees ?? [];
  }

  /** The Worktree folders a Chat works in: its own, or each member Worktree a Link Chat owns. */
  async chatWorktreePaths(chatId) {
    const projectPath = projectOfKey(chatId);
    if (isLinkScopeKey(projectPath)) return (await this.linkWorktrees(chatId)).map((member) => member.worktreePath);
    const folder = this.states.chatWorktreePath(projectPath, sessionIdFromKey(chatId));
    return folder ? [folder] : [];
  }

  /** Calls `visit` with each Worktree folder the Chat works in, once they are known. */
  eachWorktree(chatId, visit) {
    void this.chatWorktreePaths(chatId).then(
      (paths) => paths.forEach((folder) => visit(folder)),
      () => {},
    );
  }

  async refreshMembers(members) {
    const byProject = new Map();
    for (const { projectPath, worktreePath } of members) {
      const state = await this.states.get(projectPath).catch(() => null);
      const id = Object.values(state?.worktrees ?? {}).find((worktree) => worktree.path === worktreePath)?.id;
      if (id !== undefined) byProject.set(projectPath, [...(byProject.get(projectPath) ?? []), id]);
    }
    await Promise.all([...byProject].map(([projectPath, ids]) => this.refresh(projectPath, ids)));
  }

  /** Re-reads a Project's Worktrees behind every other read, so a first read of many Projects doesn't hold up the ones in use. */
  sweep(projectPath) {
    return this.refresh(projectPath, undefined, { sweep: true });
  }

  async refresh(projectPath, worktreeIds, { sweep = false } = {}) {
    if (this.closed) return;
    const state = await this.states.get(projectPath);
    const ids = worktreeIds ?? worktreesWithChats(state);
    if (!worktreeIds && !sweep) for (const id of ids) this.lastFocus.set(`${projectPath}\0${id}`, this.now());
    const stats = await Promise.all(
      ids.map(async (id) => {
        const worktree = state.worktrees[id];
        return [id, await this.read(worktree, { sweep })];
      }),
    );
    if (this.closed) return;
    await this.update(projectPath, (latest) => withDiffStats(latest, Object.fromEntries(stats)), { chats: [] });
  }
}

function worktreesWithChats(state) {
  const sessions = Object.values(state.sessions ?? {}).filter((session) => !session.archived && session.routine?.hidden !== true);
  if (sessions.every((session) => session.summary))
    return [
      ...new Set(
        sessions
          .filter((session) => session.summary.count > 0)
          .map((session) => session.worktree_id)
          .filter((id) => id !== undefined),
      ),
    ];
  const open = new Set(sessions.map((session) => String(session.id)));
  return [
    ...new Set(
      state.messages
        .filter((message) => open.has(String(message.session_id)))
        .map((message) => state.sessions[message.session_id]?.worktree_id)
        .filter((id) => id !== undefined),
    ),
  ];
}
module.exports = { DiffRefresher };
