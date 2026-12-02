const path = require("node:path");
const { createComputerResources, run } = require("../computer-resources.cjs");
const { createComputerManager } = require("../computer-manager.cjs");
const { createComputerActions } = require("../computer-actions.cjs");
const { createComputerSettings } = require("../computer-settings.cjs");
const { createComputerPolicy } = require("../computer-policy.cjs");
const { createComputerPriority } = require("../computer-priority.cjs");
const { createComputerDisk } = require("../computer-disk.cjs");
const { memoryPercent } = require("@milagre/shared/computer-settings");
const { projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { chatTitle } = require("@milagre/shared/chats");

const LOOP_MS = 5000;
const NOTICE_EVERY_MS = 24 * 3_600_000;
const GB = 1024 ** 3;

/** Memory, processes and disk on this computer: what runs, what is idle, stop and pause, the automatic part, and Milagre Clean. */
function registerComputerCommands({ commands, dataDir, emit, worktreeRoot, chatsHome, projectRegistry, chats, host }) {
  const computerResources = createComputerResources({
    dataDir,
    worktreeRoot: worktreeRoot(),
    chatsHome: chatsHome.path,
    chatFolders: async () => (await projectRegistry().list()).map((project) => path.join(project.path, ".milagre")),
  });
  const percent = () =>
    computerResources.read().then(
      (snapshot) => memoryPercent(snapshot.memory),
      () => null,
    );
  const manager = createComputerManager({
    resources: computerResources,
    roots: () => host.ports.processRoots(),
    ports: () => host.ports.snapshot(),
    browsers: host.browsers,
    terminals: host.terminals,
    busy: () => chats.busyChats(),
    describe: (chatId) => {
      const session = host.states.states.get(projectOfKey(chatId))?.sessions?.[sessionIdFromKey(chatId)];
      return session && !session.archived ? { chatTitle: chatTitle(session), project: path.basename(projectOfKey(chatId)) } : null;
    },
    activity: host.agents.activeAt,
  });
  const settings = createComputerSettings({ file: path.join(dataDir, "computer-settings.json"), emit });
  commands.handle("computer:settings:read", () => settings.read());
  commands.handle("computer:settings:save", (_event, patch) => settings.save(patch));
  commands.handle("computer:resources:read", (context, options) =>
    options?.items
      ? manager.read({ idleMinutes: settings.read().idleMinutes, ...options, client: context?.clientId ?? "local" })
      : computerResources.read(options),
  );
  const actions = createComputerActions({
    items: (options) => manager.items({ idleMinutes: settings.read().idleMinutes, ...options }),
    isBusy: (chatId) => chats.isBusy(chatId),
    closeAgent: (chatId) => host.agents.closeChat(chatId),
    memoryPercent: percent,
    progress: (event) => emit("computer:progress", event),
    cwdOf: (pid) => run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { allowFailure: true }).then((text) => /^n(.+)$/m.exec(text)?.[1] ?? null),
    startServer: async ({ chatId, cwd, command }) => {
      const { id } = await host.terminals.open({ chatId });
      const quoted = cwd ? `cd '${cwd.replaceAll("'", "'\\''")}' && ` : "";
      await host.terminals.input({ chatId, id, data: `${quoted}${command}\r` });
    },
  });
  commands.handle("computer:free", (context, request) => actions.free({ ...request, client: context?.clientId ?? "local" }));
  commands.handle("computer:restart", (_event, request) => actions.restart(request));
  commands.handle("computer:pause", (_event, request) => actions.pause(request));

  const disk = createComputerDisk({
    homeDir: require("node:os").homedir(),
    projects: async () => (await projectRegistry().list()).map((project) => project.path),
    protectedPaths: () => settings.read().protectedPaths,
    historyFile: path.join(dataDir, "computer-disk-history.json"),
  });
  const diskView = async (fresh) => {
    const checked = fresh || !disk.view().checkedAt ? await disk.check() : disk.view();
    return { ...checked, canGo: disk.canGo(), history: await disk.history() };
  };
  commands.handle("computer:disk:check", (_event, options) => diskView(options?.fresh === true));
  commands.handle("computer:disk:clean", async (_event, request) => ({
    ...(await disk.clean(request?.ids)),
    canGo: disk.canGo(),
    history: await disk.history(),
  }));
  commands.handle("computer:disk:undo", async (_event, request) => ({
    ...(await disk.undo(request?.ids)),
    canGo: disk.canGo(),
    history: await disk.history(),
  }));
  commands.handle("computer:disk:reveal", (_event, request) => disk.reveal(request?.id));

  const policy = createComputerPolicy({
    settings: () => settings.read(),
    percent,
    free: () => actions.free({ focused: manager.focused() }),
    diskFreeGb: () =>
      computerResources.read().then(
        (snapshot) => (snapshot.disk ? snapshot.disk.available / GB : null),
        () => null,
      ),
    cleanCaches: async () => (await disk.check(), disk.clean(disk.safeIds())),
  });
  const priority = createComputerPriority({
    items: () => manager.items(),
    enabled: () => settings.read().backgroundPriority,
    focused: () => manager.focused(),
  });
  let noticedAt = -Infinity;
  const dailyNotice = async () => {
    if (!settings.read().notifyDisk || Date.now() - noticedAt < NOTICE_EVERY_MS) return;
    noticedAt = Date.now();
    await disk.check();
    if (disk.canGo() >= 20 * GB) emit("computer:notice", { kind: "disk", bytes: disk.canGo() });
  };
  const loop = setInterval(() => void Promise.allSettled([policy.tick(), priority.apply(), dailyNotice()]), LOOP_MS);
  loop.unref();
  const stopResources = computerResources.close;
  computerResources.close = () => (clearInterval(loop), stopResources());
  return { computerResources };
}

module.exports = { registerComputerCommands };
