const fs = require("node:fs");
const path = require("node:path");
const { createComputerResources, run } = require("../computer-resources.cjs");
const { createComputerManager } = require("../computer-manager.cjs");
const { createComputerActions } = require("../computer-actions.cjs");
const { createComputerSettings } = require("../computer-settings.cjs");
const { createComputerPolicy } = require("../computer-policy.cjs");
const { createComputerPriority } = require("../computer-priority.cjs");
const { createComputerPauser } = require("../computer-pauser.cjs");
const { createComputerDisk, createBackgroundCheck } = require("../computer-disk.cjs");
const { memoryPercent } = require("@milagre/shared/computer-settings");
const { projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { chatTitle } = require("@milagre/shared/chats");

const LOOP_MS = 5000;
const NOTICE_EVERY_MS = 24 * 3_600_000;
/** Using disk shows the last check when it is under 30 minutes old. */
const DISK_STALE_MS = 30 * 60_000;
/** The host checks the disk by itself, a minute after it starts and every 6 hours, so nobody has to open the page to know what can go. */
const DISK_FIRST_CHECK_MS = 60_000;
const DISK_CHECK_EVERY_MS = 6 * 3_600_000;
const GB = 1e9;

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
  const describe = (chatId) => {
    const session = host.states.states.get(projectOfKey(chatId))?.sessions?.[sessionIdFromKey(chatId)];
    return session && !session.archived ? { chatTitle: chatTitle(session), project: path.basename(projectOfKey(chatId)) } : null;
  };
  const manager = createComputerManager({
    resources: computerResources,
    roots: () => host.ports.roots(),
    ports: () => host.ports.snapshot(),
    browsers: host.browsers,
    terminals: host.terminals,
    busy: () => chats.busyChats(),
    idleMinutes: () => settings.read().idleMinutes,
    describe,
    activity: host.agents.activeAt,
  });
  const settings = createComputerSettings({ file: path.join(dataDir, "computer-settings.json"), emit });
  commands.handle("computer:settings:read", () => settings.read());
  commands.handle("computer:settings:save", (_event, patch) => settings.save(patch));
  commands.handle("computer:resources:read", (context, options) =>
    options?.items ? manager.read({ ...options, client: context?.clientId ?? "local" }) : computerResources.read(options),
  );
  commands.handle("computer:focus", (context, request) => {
    const inView = Array.isArray(request?.focused) ? request.focused.filter((chat) => typeof chat === "string").slice(0, 50) : [];
    manager.focus(context?.clientId ?? "local", inView);
    return null;
  });
  const actions = createComputerActions({
    items: (options) => manager.items(options),
    isBusy: (chatId) => chats.busyChats().has(chatId),
    closeAgent: (chatId) => host.agents.closeChat(chatId),
    memoryPercent: percent,
    progress: (event) => emit("computer:progress", event),
    cwdOf: (pid) => run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { allowFailure: true }).then((text) => /^n(.+)$/m.exec(text)?.[1] ?? null),
    startServer: async ({ chatId, cwd, command }) => {
      const { id } = await host.terminals.open({ chatId });
      const quoted = cwd ? `cd '${cwd.replaceAll("'", "'\\''")}' && ` : "";
      await host.terminals.input({ chatId, terminalId: id, data: `${quoted}${command}\r` });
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
  const withDisk = async (result) => ({ ...result, canGo: disk.canGo(), history: await disk.history() });
  commands.handle("computer:disk:check", async (_event, options) => withDisk(options?.fresh === true ? await disk.check() : await disk.current(DISK_STALE_MS)));
  commands.handle("computer:disk:clean", async (_event, request) => withDisk(await disk.clean(request?.ids)));
  commands.handle("computer:disk:undo", async (_event, request) => withDisk(await disk.undo(request?.ids)));
  commands.handle("computer:disk:reveal", (_event, request) => disk.reveal(request?.id));

  const OFF = { autoClean: false, diskAuto: false, autoPause: false, backgroundPriority: false, notifyDisk: false };
  let current = settings.read();
  const live = () => (!current.enabled ? { ...current, ...OFF } : process.platform === "darwin" ? current : { ...current, autoPause: false });
  const policy = createComputerPolicy({
    settings: live,
    percent,
    free: () => actions.free({}),
    diskFreeGb: () =>
      computerResources.read().then(
        (snapshot) => (snapshot.disk ? snapshot.disk.available / GB : null),
        () => null,
      ),
    cleanCaches: async () => (await disk.check(), disk.clean(disk.safeIds())),
  });
  const priority = createComputerPriority({
    items: () => manager.items(),
    enabled: () => live().backgroundPriority,
    focused: () => manager.focused(),
  });
  const loopCpu = computerResources.cpuMeter();
  const pausedFile = path.join(dataDir, "computer-paused.json");
  const pauser = createComputerPauser({
    settings: live,
    cpu: async () => {
      const value = loopCpu();
      return typeof value === "number" ? value * 100 : null;
    },
    items: () => manager.items(),
    pause: (request) => actions.pause(request),
    remember: (entries) => {
      try {
        const temp = `${pausedFile}.${process.pid}.tmp`;
        fs.writeFileSync(temp, JSON.stringify(entries));
        fs.renameSync(temp, pausedFile);
      } catch {}
    },
    stop: (request) => actions.free({ ...request, eligible: (item) => !manager.focused().includes(item.chatId) && !chats.busyChats().has(item.chatId) }),
    focused: () => manager.focused(),
  });
  async function adoptPaused() {
    let saved;
    try {
      saved = JSON.parse(fs.readFileSync(pausedFile, "utf8"));
    } catch {
      return;
    }
    if (!Array.isArray(saved) || !saved.length) return;
    const list = await manager.items().catch(() => []);
    if (!list.length) return;
    const same = (pids, saved) => Array.isArray(saved) && pids.length === saved.length && pids.every((pid) => saved.includes(pid));
    pauser.adopt(saved.filter((entry) => list.some((item) => item.id === entry?.id && item.paused && same(item.pids, entry.pids))));
  }
  const announce = (result) => {
    for (const action of ["paused", "stopped"])
      for (const id of result?.[action] ?? []) {
        const chatId = id.slice(id.indexOf(":") + 1, id.lastIndexOf(":"));
        emit("computer:notice", { kind: "busy", action, what: id.split(":", 1)[0], chat: describe(chatId)?.chatTitle ?? null });
      }
  };
  let noticedAt = -Infinity;
  const backgroundCheck = createBackgroundCheck({ check: () => disk.check(), firstAfterMs: DISK_FIRST_CHECK_MS, everyMs: DISK_CHECK_EVERY_MS });
  const diskInBackground = async () => {
    if (!current.enabled || !(await backgroundCheck.tick()) || !live().notifyDisk || disk.canGo() < 20 * GB || Date.now() - noticedAt < NOTICE_EVERY_MS) return;
    noticedAt = Date.now();
    emit("computer:notice", { kind: "disk", bytes: disk.canGo() });
  };
  let adopting = null;
  const loop = setInterval(() => {
    current = settings.read();
    adopting ??= adoptPaused().catch(() => {});
    void adopting.then(() => Promise.allSettled([policy.tick(), priority.apply(), pauser.tick().then(announce), diskInBackground()]));
  }, LOOP_MS);
  loop.unref();
  const stopResources = computerResources.close;
  computerResources.close = () => (clearInterval(loop), stopResources());
  return { computerResources };
}

module.exports = { registerComputerCommands };
