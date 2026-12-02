const path = require("node:path");
const { createAutoUpdate, hostActivity } = require("../app-auto-update.cjs");
const { createComputerResources } = require("../computer-resources.cjs");
const { createComputerManager } = require("../computer-manager.cjs");
const { run } = require("../computer-resources.cjs");
const { createComputerActions } = require("../computer-actions.cjs");
const { createComputerSettings } = require("../computer-settings.cjs");
const { createComputerPolicy } = require("../computer-policy.cjs");
const { createComputerPriority } = require("../computer-priority.cjs");
const { memoryPercent } = require("@milagre/shared/computer-settings");
const { projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { chatTitle } = require("@milagre/shared/chats");
const { createKeybindings } = require("../keybindings.cjs");
const { createBabysitSettings } = require("../babysit-settings.cjs");
const { createDoneSettings } = require("../done-settings.cjs");

function registerSettingsCommands({ commands, dataDir, emit, worktreeRoot, chatsHome, projectRegistry, chats, scopeStates, heldState, routines, host }) {
  const autoUpdate = createAutoUpdate({ file: path.join(dataDir, "app-update.json"), emit });
  commands.handle("app-update:auto:read", () => autoUpdate.read());
  commands.handle("app-update:auto:save", (_event, value) => autoUpdate.save(value === true));
  const computerResources = createComputerResources({
    dataDir,
    worktreeRoot: worktreeRoot(),
    chatsHome: chatsHome.path,
    chatFolders: async () => (await projectRegistry().list()).map((project) => path.join(project.path, ".milagre")),
  });
  const computerManager = createComputerManager({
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
  const computerSettings = createComputerSettings({ file: path.join(dataDir, "computer-settings.json"), emit });
  commands.handle("computer:settings:read", () => computerSettings.read());
  commands.handle("computer:settings:save", (_event, patch) => computerSettings.save(patch));
  commands.handle("computer:resources:read", (_event, options) =>
    options?.items ? computerManager.read({ idleMinutes: computerSettings.read().idleMinutes, ...options }) : computerResources.read(options),
  );
  const computerActions = createComputerActions({
    items: (options) => computerManager.items({ idleMinutes: computerSettings.read().idleMinutes, ...options }),
    isBusy: (chatId) => chats.isBusy(chatId),
    closeAgent: (chatId) => host.agents.closeChat(chatId),
    memoryPercent: () =>
      computerResources.read().then(
        (snapshot) => memoryPercent(snapshot.memory),
        () => null,
      ),
    progress: (event) => emit("computer:progress", event),
    cwdOf: (pid) => run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { allowFailure: true }).then((text) => /^n(.+)$/m.exec(text)?.[1] ?? null),
    startServer: async ({ chatId, cwd, command }) => {
      const { id } = await host.terminals.open({ chatId });
      const quoted = cwd ? `cd '${cwd.replaceAll("'", "'\\''")}' && ` : "";
      await host.terminals.input({ chatId, id, data: `${quoted}${command}\r` });
    },
  });
  const computerPolicy = createComputerPolicy({
    settings: () => computerSettings.read(),
    percent: () =>
      computerResources.read().then(
        (snapshot) => memoryPercent(snapshot.memory),
        () => null,
      ),
    free: () => computerActions.free({ focused: computerManager.focused() }),
  });
  const computerPriority = createComputerPriority({
    items: () => computerManager.items(),
    enabled: () => computerSettings.read().backgroundPriority,
    focused: () => computerManager.focused(),
  });
  const loop = setInterval(() => void Promise.allSettled([computerPolicy.tick(), computerPriority.apply()]), 5000);
  loop.unref();
  const stopResources = computerResources.close;
  computerResources.close = () => (clearInterval(loop), stopResources());
  commands.handle("computer:free", (_event, request) => computerActions.free(request));
  commands.handle("computer:restart", (_event, request) => computerActions.restart(request));
  commands.handle("computer:pause", (_event, request) => computerActions.pause(request));
  const keybindings = createKeybindings({ file: path.join(dataDir, "keybindings.json"), emit });
  commands.handle("keybindings:read", () => keybindings.read());
  commands.handle("keybindings:set-command", (_event, command, rules) => keybindings.setCommand(command, rules));
  commands.handle("keybindings:reset-command", (_event, command) => keybindings.resetCommand(command));
  commands.handle("keybindings:reset", () => keybindings.resetAll());
  const contextSettings = require("../context-settings.cjs").createContextSettings({ file: path.join(dataDir, "context-settings.json"), emit });
  commands.handle("context:settings:read", () => contextSettings.read());
  commands.handle("context:settings:save", (_event, patch) => contextSettings.save(patch));

  const babysitSettings = createBabysitSettings({ file: path.join(dataDir, "babysit.json"), emit });
  commands.handle("babysit:settings:read", () => babysitSettings.read());
  commands.handle("babysit:settings:save", (_event, patch) => babysitSettings.save(patch));
  const doneSettings = createDoneSettings({ file: path.join(dataDir, "done.json"), emit });
  commands.handle("done:settings:read", () => doneSettings.read());
  commands.handle("done:settings:save", (_event, patch) => doneSettings.save(patch));
  commands.handle("app-update:activity", () =>
    hostActivity({
      busy: chats.busyChats(),
      scopes: scopeStates.projects().map((key) => ({ key, state: heldState(key) })),
      routines: routines().runningCount(),
    }),
  );
  return { keybindings, computerResources, computerManager, computerSettings, computerActions, contextSettings, babysitSettings, doneSettings };
}

module.exports = { registerSettingsCommands };
