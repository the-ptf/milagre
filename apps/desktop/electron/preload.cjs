// @ts-check
/** @typedef {typeof import("../app/src/electron.d.ts")} BridgeTypes */
const { contextBridge, ipcRenderer: electronIpc, webUtils } = require("electron");

let hostConnected = false;
const hostReady = electronIpc.invoke("app:host-ready").then(() => {
  hostConnected = true;
});
const ipcRenderer = {
  /** @type {typeof electronIpc.on} */
  on: (channel, listener) => electronIpc.on(channel, listener),
  /** @type {typeof electronIpc.removeListener} */
  removeListener: (channel, listener) => electronIpc.removeListener(channel, listener),
  /** @type {typeof electronIpc.sendSync} */
  sendSync: (channel, ...args) => electronIpc.sendSync(channel, ...args),
  /** @type {typeof electronIpc.invoke} */
  invoke: (channel, ...args) => (hostConnected ? electronIpc.invoke(channel, ...args) : hostReady.then(() => electronIpc.invoke(channel, ...args))),
  /** @type {typeof electronIpc.send} */
  send: (channel, ...args) => void (hostConnected ? electronIpc.send(channel, ...args) : hostReady.then(() => electronIpc.send(channel, ...args))),
};

const NOT_REMOTE = "Not available on a remote computer";
const LOCAL_ONLY = new Set([
  "project:open",
  "project:choose-folder",
  "project:reveal",
  "file:reveal",
  "project:set-hidden",
  "skills:open",
  "skills:reveal",
  "runtime:connection",
  "runtime:restart-host",
  "chat:limit-switch",
  "agent:update-cli",
  "linear:connect",
  "linear:cancel",
  "linear:disconnect",
  "mcp:save",
  "mcp:signIn",
  "mcp:cancelSignIn",
  "connectors:add",
  "connectors:update",
  "connectors:sign-in",
  "connectors:cancel-sign-in",
  "connectors:call",
  "connectors:move",
  "email:connect",
]);
const LOCAL_ONLY_PREFIXES = [
  "app:",
  "artifact-preview:",
  "canvas:",
  "computers:",
  "devices:",
  "fleet:",
  "editor:",
  "image:",
  "floating-inbox:",
  "linked:",
  "notification:",
  "phone:",
  "secrets:",
  "settings:",
  "update:",
];
/** @param {string} channel */
const isLocalOnly = (channel) => LOCAL_ONLY.has(channel) || LOCAL_ONLY_PREFIXES.some((prefix) => channel.startsWith(prefix));

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @returns {import("../app/src/electron.d.ts").MilagreBridge["simulators"]}
 */
function simulatorBridge(invoke) {
  return {
    list: (request) => invoke("simulator:list", request),
    attach: (request) => invoke("simulator:attach", request),
    detach: (request) => invoke("simulator:detach", request),
    open: (request) => invoke("simulator:open", request),
    frame: (request) => invoke("simulator:frame", request),
    offer: (request) => invoke("simulator:offer", request),
    status: (request) => invoke("simulator:status", request),
    control: (request) => invoke("simulator:control", request),
    input: (request) => invoke("simulator:input", request),
    repair: (request) => invoke("simulator:repair", request),
    close: (request) => invoke("simulator:close", request),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @param {(channel: string, callback: (payload: any) => void) => () => void} listen
 * @returns {Pick<import("../app/src/electron.d.ts").MilagreBridge, "searchChats" | "searchAllChats" | "askBtw" | "stopBtw" | "readBtw" | "onBtwEvent" | "forkChat" | "deleteChat">}
 */
function chatActionsBridge(invoke, listen) {
  return {
    searchChats: (scope, query, options) => invoke("chat:search", scope, query, options),
    searchAllChats: (query, options) => invoke("chats:search", query, options),
    deleteChat: (projectPath, sessionId) => invoke("chat:delete", projectPath, sessionId),
    forkChat: (projectPath, sessionId, options) => invoke("chat:fork", projectPath, sessionId, options),

    askBtw: (request) => invoke("chat:btw", request),
    stopBtw: (chatId, options) => invoke("chat:btw-stop", chatId, options),
    readBtw: (chatId) => invoke("chat:btw-read", chatId),
    onBtwEvent: (callback) => listen("chat:btw-event", callback),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @returns {Pick<import("../app/src/electron.d.ts").MilagreBridge, "stopSubagent" | "stopAdvisor" | "retryAdvisor" | "createAdvisor" | "createSubchat">}
 */
function backgroundAgentBridge(invoke) {
  return {
    stopSubagent: (chatId, id, stopSession) => invoke("subagent:stop", chatId, id, stopSession),
    stopAdvisor: (chatId, id) => invoke("advisor:stop", chatId, id),
    retryAdvisor: (chatId, id) => invoke("advisor:retry", chatId, id),
    createAdvisor: (chatId, request) => invoke("advisor:create", chatId, request),
    createSubchat: (parentId, request) => invoke("subchat:create", parentId, request),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @param {(channel: string, callback: (payload: any) => void) => () => void} listen
 * @returns {Pick<import("../app/src/electron.d.ts").MilagreBridge, "getProviderUpdates" | "getInstallOutcome" | "installProviderOffer" | "updateCli" | "onCliProgress" | "onProviderUpdatesChanged">}
 */
function cliUpdateBridge(invoke, listen) {
  return {
    getProviderUpdates: () => invoke("agent:provider-updates"),
    installProviderOffer: (provider, version, requestId) => invoke("agent:install-offer", provider, version, requestId),
    getInstallOutcome: (requestId) => invoke("agent:install-outcome", requestId),
    updateCli: (provider, targetVersion) => invoke("agent:update-cli", provider, targetVersion),
    onProviderUpdatesChanged: (callback) => listen("provider-updates:changed", () => callback()),
    onCliProgress: (callback) => listen("agent:cli-progress", callback),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @param {(channel: string, callback: (payload: any) => void) => () => void} listen
 * @returns {Pick<import("../app/src/electron.d.ts").MilagreBridge, "listAccounts" | "accountAction" | "submitAccountCode" | "renameAccount" | "onAccountsChanged" | "connectors" | "secrets">}
 */
function accountsBridge(invoke, listen) {
  return {
    listAccounts: (refresh = false) => invoke("accounts:list", refresh),
    accountAction: (action, provider, value) => invoke(`accounts:${action}`, provider, value),
    submitAccountCode: (provider, accountId, code) => invoke("accounts:code", provider, accountId, code),
    renameAccount: (provider, accountId, label) => invoke("accounts:rename", provider, accountId, label),
    onAccountsChanged: (callback) => listen("accounts:changed", () => callback()),
    connectors: connectorsBridge(invoke, listen),
    secrets: secretsBridge(invoke, listen),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @returns {import("../app/src/electron.d.ts").MilagreBridge["secrets"]}
 */
function secretsBridge(invoke, listen) {
  return {
    status: () => invoke("secrets:status"),
    onChanged: (callback) => listen("secrets:changed", () => callback()),
    list: () => invoke("secrets:list"),
    set: (input) => invoke("secrets:set", input),
    update: (request) => invoke("secrets:update", request),
    remove: (request) => invoke("secrets:delete", request),
    log: (request = {}) => invoke("secrets:log", request),
    importEnv: (request) => invoke("secrets:import", request),
    importLogins: (request) => invoke("secrets:import-logins", request),
    sharing: () => invoke("secrets:sharing"),
    share: (request) => invoke("secrets:share", request),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @param {(channel: string, callback: (payload: any) => void) => () => void} listen
 * @returns {Pick<import("../app/src/electron.d.ts").MilagreBridge, "fleetSetting" | "onFleetSetting" | "fleetCommand" | "fleetConnect" | "readBabysitSettings" | "saveBabysitSettings" | "onBabysitSettings" | "readBabysitStatus" | "babysitAct" | "onBabysitChanged" | "readDoneSettings" | "saveDoneSettings" | "onDoneSettings" | "resolveWorkSuggestion" | "readOrchestrator" | "readOrchestratorProjects" | "readOrchestratorComputers" | "saveOrchestratorSettings" | "sendToOrchestrator" | "voiceStatus" | "prepareVoice" | "speakLine" | "cancelSpeech" | "warmOrchestratorCall" | "startRealtimeCall" | "runRealtimeTool" | "recordRealtimeTurn" | "openOrchestratorAssistant" | "pickOrchestratorProject" | "showOrchestratorTaskInSidebar" | "undoOrchestratorTask" | "moveOrchestratorTask" | "deleteOrchestratorTask" | "rerouteOrchestratorTask" | "dismissOrchestratorTask" | "answerOrchestratorTask" | "startOrchestratorTask" | "cancelOrchestratorTask" | "changeOrchestratorTaskChecks" | "messageOrchestratorTask" | "readOrchestratorMessageImages" | "stopOrchestratorMessage" | "reactToOrchestratorMessage" | "importOrchestratorMemory" | "saveOrchestratorMemory" | "forgetOrchestratorMemory" | "onOrchestrator" | "resolveIdea">}
 */
function hostSettingsBridge(invoke, listen) {
  return {
    fleetSetting: (enabled) => invoke("fleet:setting", enabled),
    onFleetSetting: (callback) => listen("fleet:setting", callback),
    fleetCommand: (action) => invoke("fleet:command", action),
    fleetConnect: (id) => invoke("fleet:connect", id),
    readBabysitSettings: () => invoke("babysit:settings:read"),
    saveBabysitSettings: (patch) => invoke("babysit:settings:save", patch),
    onBabysitSettings: (callback) => listen("babysit:settings", callback),
    readBabysitStatus: (chatId) => invoke("babysit:status", chatId),
    babysitAct: (chatId, action, input) => invoke("babysit:act", chatId, action, input),
    onBabysitChanged: (callback) => listen("babysit:changed", callback),
    readDoneSettings: () => invoke("done:settings:read"),
    saveDoneSettings: (patch) => invoke("done:settings:save", patch),
    onDoneSettings: (callback) => listen("done:settings", callback),
    resolveWorkSuggestion: (id, action) => invoke("orchestrator:suggestion:resolve", id, action),
    resolveIdea: (messageId, action) => invoke("orchestrator:idea:resolve", messageId, action),
    readOrchestrator: () => invoke("orchestrator:read"),
    readOrchestratorProjects: () => invoke("orchestrator:projects"),
    readOrchestratorComputers: () => invoke("orchestrator:computers"),
    saveOrchestratorSettings: (patch) => invoke("orchestrator:settings:save", patch),
    sendToOrchestrator: (prompt, options) => invoke("orchestrator:send", prompt, options),
    voiceStatus: () => invoke("voice:status"),
    prepareVoice: () => invoke("voice:prepare"),
    speakLine: (text, options) => invoke("voice:synthesize", text, options),
    cancelSpeech: () => invoke("voice:cancel"),
    warmOrchestratorCall: (options) => invoke("orchestrator:call:warm", options),
    startRealtimeCall: (options) => invoke("orchestrator:realtime:start", options),
    runRealtimeTool: (call, name, args) => invoke("orchestrator:realtime:tool", call, name, args),
    recordRealtimeTurn: (call, heard, said) => invoke("orchestrator:realtime:turn", call, heard, said),
    openOrchestratorAssistant: () => invoke("orchestrator:assistant:open"),
    pickOrchestratorProject: (taskId, projectPath) => invoke("orchestrator:task:project", taskId, projectPath),
    showOrchestratorTaskInSidebar: (taskId, shown) => invoke("orchestrator:task:sidebar", taskId, shown),
    undoOrchestratorTask: (taskId) => invoke("orchestrator:task:undo", taskId),
    moveOrchestratorTask: (taskId, column) => invoke("orchestrator:task:move", taskId, column),
    deleteOrchestratorTask: (taskId) => invoke("orchestrator:task:delete", taskId),
    rerouteOrchestratorTask: (taskId, change) => invoke("orchestrator:task:reroute", taskId, change),
    dismissOrchestratorTask: (taskId) => invoke("orchestrator:task:dismiss", taskId),
    answerOrchestratorTask: (taskId, answer) => invoke("orchestrator:task:answer", taskId, answer),
    startOrchestratorTask: (taskId) => invoke("orchestrator:task:start", taskId),
    cancelOrchestratorTask: (taskId) => invoke("orchestrator:task:cancel", taskId),
    changeOrchestratorTaskChecks: (taskId, change) => invoke("orchestrator:task:checks", taskId, change),
    messageOrchestratorTask: (taskId, text) => invoke("orchestrator:task:message", taskId, text),
    readOrchestratorMessageImages: (messageId) => invoke("orchestrator:message:images", messageId),
    stopOrchestratorMessage: (messageId) => invoke("orchestrator:message:stop", messageId),
    reactToOrchestratorMessage: (messageId, emoji) => invoke("orchestrator:message:react", messageId, emoji),
    importOrchestratorMemory: () => invoke("orchestrator:memory:import"),
    saveOrchestratorMemory: (notes) => invoke("orchestrator:memory:save", notes),
    forgetOrchestratorMemory: () => invoke("orchestrator:memory:forget"),
    onOrchestrator: (callback) => listen("orchestrator:changed", callback),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @param {(channel: string, callback: (payload: any) => void) => () => void} listen
 * @returns {import("../app/src/electron.d.ts").MilagreBridge["artifacts"]}
 */
function artifactBridge(invoke, listen) {
  return {
    sharingStatus: (request) => invoke("artifact:sharing-status", request),
    allPageShares: () => invoke("artifact:all-page-shares"),
    revokeSavedPageShare: (request) => invoke("artifact:revoke-saved-page-share", request),
    pageShares: (request) => invoke("artifact:page-shares", request),
    sharePage: (request) => invoke("artifact:share-page", request),
    revokePageShare: (request) => invoke("artifact:revoke-page-share", request),
    setPageSharePaused: (request) => invoke("artifact:set-page-share-paused", request),
    get: (request) => invoke("artifact:get", request),
    asset: (request) => invoke("artifact:asset", request),
    list: (request) => invoke("artifact:list", request),
    delete: (request) => invoke("artifact:delete", request),
    addComments: (request) => invoke("artifact:add-comments", request),
    comments: (request) => invoke("artifact:comments", request),
    replyComment: (request) => invoke("artifact:reply-comment", request),
    updateComment: (request) => invoke("artifact:update-comment", request),
    deleteComment: (request) => invoke("artifact:delete-comment", request),
    library: (request) => invoke("design-library:list", request),
    libraryChats: (request) => invoke("design-library:chats", request),
    designSystem: (request) => invoke("design-system:read", request),
    addToLibrary: (request) => invoke("design-library:add", request),
    updateLibraryDesign: (request) => invoke("design-library:update", request),
    renameLibraryPage: (request) => invoke("design-library:rename-page", request),
    onLibraryChanged: (callback) => listen("design-library:changed", callback),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @param {(channel: string, callback: (payload: any) => void) => () => void} listen
 * @returns {import("../app/src/electron.d.ts").MilagreBridge["connectors"]}
 */
function connectorsBridge(invoke, listen) {
  return {
    list: () => invoke("connectors:list"),
    check: (id) => invoke("connectors:check", id),
    add: (input) => invoke("connectors:add", input),
    update: (id, patch) => invoke("connectors:update", id, patch),
    remove: (id) => invoke("connectors:remove", id),
    signIn: (id) => invoke("connectors:sign-in", id),
    cancelSignIn: () => invoke("connectors:cancel-sign-in"),
    signOut: (id) => invoke("connectors:sign-out", id),
    setAccess: (id, provider, accountId, on, workspace = undefined) =>
      workspace === undefined ? invoke("connectors:access", id, provider, accountId, on) : invoke("connectors:access", id, provider, accountId, on, workspace),
    tools: (id) => invoke("connectors:tools", id),
    movable: () => invoke("connectors:movable"),
    move: (name) => invoke("connectors:move", name),
    moved: () => invoke("connectors:moved"),
    dismissMoved: () => invoke("connectors:dismiss-moved"),
    connectEmail: (input) => invoke("email:connect", input),
    disconnectEmail: (mailbox) => invoke("email:disconnect", mailbox),
    onChanged: (callback) => listen("connectors:changed", callback),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @param {(channel: string, callback: (...args: any[]) => void) => () => void} listen
 * @returns {Pick<import("../app/src/electron.d.ts").MilagreBridge, "readPullRequest" | "readPullRequests" | "readPullRequestSnapshot" | "listOpenPullRequests" | "listPullRequests" | "readPullRequestChecks" | "onPullRequestsChanged" | "onPullRequestListChanged" | "readPrReview" | "readPrReviewCounts" | "fixPrReviewFinding" | "setPrReviewStatus" | "readPrReviewSettings" | "savePrReviewSettings" | "onPrReviewsChanged" | "onPrReviewSettings">}
 */
function pullRequestBridges(invoke, listen) {
  return {
    readPullRequest: (worktreePath) => invoke("worktree:pull-request", worktreePath),
    readPullRequests: (worktreePath, refs) => invoke("worktree:pull-requests", worktreePath, refs),
    readPullRequestSnapshot: (projectPath) => invoke("pull-requests:snapshot", projectPath),
    listOpenPullRequests: (projectPath) => invoke("pull-requests:open", projectPath),
    listPullRequests: (request) => invoke("pull-requests:list", request),
    readPullRequestChecks: (request) => invoke("pull-requests:checks", request),
    onPullRequestsChanged: (callback) => listen("pull-requests:changed", callback),
    onPullRequestListChanged: (callback) => listen("pull-requests:list-changed", callback),
    readPrReview: (url) => invoke("pr-reviews:read", url),
    readPrReviewCounts: () => invoke("pr-reviews:counts"),
    fixPrReviewFinding: (request) => invoke("pr-reviews:fix", request),
    setPrReviewStatus: (request) => invoke("pr-reviews:set-status", request),
    readPrReviewSettings: () => invoke("pr-reviews:settings:read"),
    savePrReviewSettings: (patch) => invoke("pr-reviews:settings:save", patch),
    onPrReviewsChanged: (callback) => listen("pr-reviews:changed", callback),
    onPrReviewSettings: (callback) => listen("pr-reviews:settings", callback),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @returns {Pick<import("../app/src/electron.d.ts").MilagreBridge, "listLinearIssues" | "readWorktreeLinearIssues" | "listGithubIssues">}
 */
function issueBridges(invoke) {
  return {
    listLinearIssues: (query, opts) => invoke("linear:issues", { query, today: opts?.today, fresh: opts?.fresh === true, workspace: opts?.workspace }),
    readWorktreeLinearIssues: (projectPath) => invoke("linear:worktree-issues", projectPath),
    listGithubIssues: (projectPath, query, options) => invoke("github:issues", { projectPath, query, fresh: options?.fresh === true }),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @returns {import("../app/src/electron.d.ts").MilagreBridge["checkpoints"]}
 */
function checkpointBridge(invoke) {
  return {
    list: (request) => invoke("checkpoint:list", request),
    preview: (request) => invoke("checkpoint:preview", request),
    restore: (request) => invoke("checkpoint:restore", request),
    rewind: (request) => invoke("checkpoint:rewind", request),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @returns {import("../app/src/electron.d.ts").MilagreBridge["validation"]}
 */
function validationBridge(invoke) {
  return {
    read: (projectPath) => invoke("project-validation:read", projectPath),
    save: (projectPath, value) => invoke("project-validation:save", projectPath, value),
    run: (request) => invoke("validation:run", request),
    stop: (request) => invoke("validation:stop", request),
    log: (request) => invoke("validation:log", request),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @returns {import("../app/src/electron.d.ts").MilagreBridge["chatDocuments"]}
 */
function chatDocumentsBridge(invoke, listen) {
  return {
    list: (request) => invoke("chat-documents:list", request),
    attach: (request) => invoke("chat-documents:attach", request),
    detach: (request) => invoke("chat-documents:detach", request),
    setNote: (request) => invoke("chat-documents:set-note", request),
    onChanged: (callback) => listen("chat-documents:changed", callback),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @param {(channel: string, callback: (payload: any) => void) => () => void} listen
 * @returns {import("../app/src/electron.d.ts").MilagreBridge["computerUse"]}
 */
function computerUseBridge(invoke, listen) {
  return {
    readSettings: () => invoke("computer-use:settings:read"),
    saveSettings: (patch) => invoke("computer-use:settings:save", patch),
    onSettings: (callback) => listen("computer-use:settings", callback),
    status: () => invoke("computer-use:status"),
    guide: () => invoke("computer-use:guide"),
    frame: (request) => invoke("computer-use:frame", request),
  };
}

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @param {(channel: string, callback: (payload: any) => void) => () => void} listen
 * @param {(channel: string, ...args: any[]) => void} send
 * @returns {import("../app/src/electron.d.ts").MilagreBridge}
 */
function makeBridge(invoke, listen, send) {
  return {
    chatDocuments: chatDocumentsBridge(invoke, listen),
    computerUse: computerUseBridge(invoke, listen),
    simlock: {
      readSettings: () => invoke("simlock:settings:read"),
      saveSettings: (patch) => invoke("simlock:settings:save", patch),
      onSettings: (callback) => listen("simlock:settings", callback),
      identity: (request) => invoke("simlock:identity", request),
      models: () => invoke("simlock:models"),
      lease: (request) => invoke("simlock:lease", request),
      release: (request) => invoke("simlock:release", request),
    },
    pageComments: {
      add: (request) => invoke("browser-comments:add", request),
      list: (request) => invoke("browser-comments:list", request),
      sendFromPage: (request) => invoke("browser-comments:send-from-page", request),
    },
    browsers: {
      list: (request) => invoke("browser:list", request),
      attach: (request) => invoke("browser:attach", request),
      detach: (request) => invoke("browser:detach", request),
      open: (request) => invoke("browser:open", request),
      frame: (request) => invoke("browser:frame", request),
      status: (request) => invoke("browser:status", request),
      control: (request) => invoke("browser:control", request),
      input: (request) => invoke("browser:input", request),
      close: (request) => invoke("browser:close", request),
    },
    terminals: {
      profiles: () => invoke("terminal:profiles"),
      setShell: (request) => invoke("terminal:setShell", request),
      list: (request) => invoke("terminal:list", request),
      open: (request) => invoke("terminal:open", request),
      read: (request) => invoke("terminal:read", request),
      input: (request) => invoke("terminal:input", request),
      resize: (request) => invoke("terminal:resize", request),
      close: (request) => invoke("terminal:close", request),
    },
    onTerminalsChanged: (callback) => listen("terminal:changed", callback),
    setTerminalFocused: (focused) => send("app:terminal-focused", focused === true),
    onCloseFocusedTerminal: (callback) => listen("app:close-focused-terminal", () => callback()),
    createArtifactPreview: (html, source) => invoke("artifact-preview:register", html, source),
    releaseArtifactPreview: (url) => invoke("artifact-preview:release", url),
    artifacts: artifactBridge(invoke, listen),
    getRuntimeConnection: () => invoke("runtime:connection"),
    restartHost: () => invoke("runtime:restart-host"),
    onRuntimeConnection: (callback) => listen("runtime:connection", callback),
    onRuntimeSnapshot: (callback) => listen("runtime:snapshot", callback),
    getPathForFile: (file) => webUtils.getPathForFile(file),
    ...utilityBridge(invoke),
    searchProjectFiles: (root, query) => invoke("project:files", root, query),
    listSkills: (projectPath) => invoke("skills:list", projectPath),
    readSkill: (projectPath, file) => invoke("skills:read", projectPath, file),
    dictationContext: (request) => invoke("dictation:context", request),
    polishDictation: (request) => invoke("dictation:polish", request),
    openSkill: (request) => invoke("skills:open", request),
    revealSkill: (projectPath, file) => invoke("skills:reveal", projectPath, file),
    listBranches: (projectPath) => invoke("project:branches", projectPath),
    getProjectImage: (projectPath) => invoke("project:image", projectPath),
    setProjectIcon: (projectPath, icon) => invoke("project:set-icon", projectPath, icon),
    getAppVersion: () => invoke("app:version"),
    prepareTriage: (client) => invoke("triage:prepare", client),
    createWorktree: (request) => invoke("worktree:create", request),
    linkWorktreeIssue: (request) => invoke("worktree:link-issue", request),
    unlinkWorktreeIssue: (request) => invoke("worktree:unlink-issue", request),
    getWorktreeRoots: () => invoke("worktree:roots"),
    getWorktreeStatus: (worktreePath, base) => invoke("worktree:status", worktreePath, base),
    removeWorktree: (worktreePath, options) => invoke("worktree:remove", worktreePath, options),
    readFilesToCopy: (projectPath) => invoke("files-to-copy:read", projectPath),
    previewFilesToCopy: (projectPath, patterns) => invoke("files-to-copy:preview", projectPath, patterns),
    saveFilesToCopy: (projectPath, patterns) => invoke("files-to-copy:save", projectPath, patterns),
    readWorktreeSetup: (projectPath) => invoke("worktree-setup:read", projectPath),
    saveWorktreeSetup: (projectPath, command) => invoke("worktree-setup:save", projectPath, command),
    readProjectGit: (projectPath) => invoke("project-git:read", projectPath),
    saveProjectGit: (projectPath, value) => invoke("project-git:save", projectPath, value),
    readMainSync: (projectPath) => invoke("main-sync:read", projectPath),
    saveMainSync: (projectPath, override) => invoke("main-sync:save", projectPath, override),
    readMainSyncDefault: () => invoke("main-sync:default:read"),
    saveMainSyncDefault: (value) => invoke("main-sync:default:save", value),
    onMainSyncStatus: (callback) => listen("main-sync:status", callback),
    readLinearStatus: () => invoke("linear:status"),
    connectLinear: (options) => invoke("linear:connect", { window: options?.window === true }),
    disconnectLinear: (workspace) => invoke("linear:disconnect", { workspace }),
    readLinearEnabled: () => invoke("linear:enabled:read"),
    saveLinearEnabled: (value) => invoke("linear:enabled:save", value),
    saveLinearMoveToStarted: (value) => invoke("linear:move-to-started:save", value),
    readLimitAutoSwitch: () => invoke("limits:auto-switch:read"),
    saveLimitAutoSwitch: (value) => invoke("limits:auto-switch:save", value),
    readLimitResumeAtReset: () => invoke("limits:resume-at-reset:read"),
    saveLimitResumeAtReset: (value) => invoke("limits:resume-at-reset:save", value),
    readAutoUpdate: () => invoke("app-update:auto:read"),
    saveAutoUpdate: (value) => invoke("app-update:auto:save", value),
    onAutoUpdate: (callback) => listen("app-update:auto", callback),
    readHostUpdate: () => invoke("app-update:state"),
    checkHostUpdate: () => invoke("app-update:check"),
    installHostUpdate: (version) => (version === undefined ? invoke("app-update:install") : invoke("app-update:install-version", version)),
    readComputerResources: (options) => invoke("computer:resources:read", options),
    readIdleWorktrees: () => invoke("storage:worktrees"),
    removeIdleWorktree: (request) => invoke("storage:remove-worktree", request),
    scanImports: () => invoke("import:scan"),
    runImport: (request) => invoke("import:run", request),
    readKeybindings: () => invoke("keybindings:read"),
    setKeybindingCommand: (command, rules) => invoke("keybindings:set-command", command, rules),
    resetKeybindingCommand: (command) => invoke("keybindings:reset-command", command),
    resetKeybindings: () => invoke("keybindings:reset"),
    onKeybindings: (callback) => listen("keybindings:changed", callback),
    openKeybindingsFile: () => invoke("app:open-keybindings-file"),
    readContextSettings: () => invoke("context:settings:read"),
    saveContextSettings: (patch) => invoke("context:settings:save", patch),
    onContextSettings: (callback) => listen("context:settings", callback),
    ...hostSettingsBridge(invoke, listen),
    readRoutinesEnabled: () => invoke("routines:enabled:read"),
    listRoutines: () => invoke("routines:list"),
    updateRoutine: (id, patch) => invoke("routines:update", id, patch),
    deleteRoutine: (id) => invoke("routines:delete", id),
    runRoutineNow: (id) => invoke("routines:run-now", id),
    flowRunAct: (routineId, runId, action, options) => invoke("routines:flow-act", routineId, runId, action, options),
    testFlow: (id) => invoke("routines:flow-test", id),
    createRoutine: (input) => invoke("routines:create", input),
    routineTargets: () => invoke("routines:targets"),
    routineLinearOptions: (args) => invoke("routines:linear-options", args),
    routineHook: (id) => invoke("routines:hook", id),
    rotateRoutineHook: (id) => invoke("routines:rotate-hook", id),
    onRoutinesChanged: (callback) => listen("routines:changed", callback),
    mcp: {
      accounts: () => invoke("mcp:accounts"),
      check: (provider, accountId) => invoke("mcp:check", provider, accountId),
      toggle: (provider, accountId, name, on) => invoke("mcp:toggle", provider, accountId, name, on),
      signIn: (name, accounts) => invoke("mcp:signIn", name, accounts),
      cancelSignIn: (name) => invoke("mcp:cancelSignIn", name),
      onChanged: (callback) => listen("mcp:changed", callback),
    },
    localMcp: {
      status: () => invoke("local-mcp:status"),
      create: (input) => invoke("local-mcp:create", input),
      update: (id, input) => invoke("local-mcp:update", id, input),
      rotate: (id) => invoke("local-mcp:rotate", id),
      revoke: (id) => invoke("local-mcp:revoke", id),
      enableClient: (id, input) => invoke("local-mcp:enableClient", id, input),
      disableClient: (id) => invoke("local-mcp:disableClient", id),
      onChanged: (callback) => listen("local-mcp:changed", callback),
    },
    onLinearStatusChanged: (callback) => listen("linear:status-changed", callback),
    onLinearEnabledChanged: (callback) => listen("linear:enabled-changed", callback),
    ...issueBridges(invoke),
    onWorktreeRenamed: (callback) => listen("worktree:renamed", callback),
    refreshDiffs: (projectPath, worktreeIds) => invoke("worktree:refresh-diffs", projectPath, worktreeIds),
    ...pullRequestBridges(invoke, listen),
    copyImage: (file) => invoke("image:copy", file),
    saveImage: (file, name) => invoke("image:save", file, name),
    showImageMenu: (file, name) => invoke("image:menu", file, name),
    git: {
      changes: (request) => invoke("git:changes", request),
      history: (request) => invoke("git:history", request),
      diffFiles: (request) => invoke("git:diff-files", request),
      diffFile: (request) => invoke("git:diff-file", request),
      generate: (request) => invoke("git:generate", request),
      commit: (request) => invoke("git:commit", request),
      push: (request) => invoke("git:push", request),
      openPr: (request) => invoke("git:open-pr", request),
    },
    pr: {
      detail: (request) => invoke("pr:detail", request),
      diffFiles: (request) => invoke("pr:diff-files", request),
      diffFile: (request) => invoke("pr:diff-file", request),
      comment: (request) => invoke("pr:comment", request),
      reply: (request) => invoke("pr:reply", request),
      deleteComment: (request) => invoke("pr:delete-comment", request),
      submitReview: (request) => invoke("pr:submit-review", request),
      resolveThread: (request) => invoke("pr:resolve-thread", request),
      merge: (request) => invoke("pr:merge", request),
      ready: (request) => invoke("pr:ready", request),
      image: (request) => invoke("pr:image", request),
      labels: (request) => invoke("pr:labels", request),
      setLabels: (request) => invoke("pr:set-labels", request),
      reviewerCandidates: (request) => invoke("pr:reviewer-candidates", request),
      requestReviewers: (request) => invoke("pr:request-reviewers", request),
    },
    listEditors: () => invoke("editor:list"),
    openInEditor: (request) => invoke("editor:open", request),
    getCurrentProject: () => invoke("project:current"),
    openProject: () => invoke("project:open"),
    chooseFolder: (title) => invoke("project:choose-folder", title),
    openProjectAt: (folder) => invoke("project:open-at", folder, { takeNotice: true }),
    listDirs: (request) => invoke("fs:list-dirs", request),
    readMedia: (request) => invoke("media:read", request),
    listRecentProjects: () => invoke("project:recent"),
    scanFolder: (folder) => invoke("project:scan-children", folder),
    readDetectRepositories: () => invoke("folder-repos:detect:read"),
    saveDetectRepositories: (value) => invoke("folder-repos:detect:save", value),
    listKnownProjects: () => invoke("project:known"),
    listAgentFolders: () => invoke("onboarding:agent-folders"),
    createProject: (name) => invoke("onboarding:create", name),
    cloneProject: (url, parent) => invoke("onboarding:clone", url, parent),
    setUpGit: (folder) => invoke("onboarding:init-git", folder),
    setProjectHidden: (projectPath, hidden) => invoke("project:set-hidden", projectPath, hidden),
    retrySave: (scope) => invoke("scope:retry-save", scope),
    /**
     * @param {string} projectPath
     * @param {{ state?: boolean }} [options]
     */
    readProject: (projectPath, options) => invoke("project:read", projectPath, options),
    chatsHome: () => invoke("chats:home"),
    ensureChatsHome: () => invoke("chats:ensure"),
    listNamedLinks: () => invoke("link:list"),
    createNamedLink: (request) => invoke("link:create", request),
    updateNamedLink: (request) => invoke("link:update", request),
    checkDeleteNamedLink: (id) => invoke("link:delete-check", id),
    deleteNamedLink: (id) => invoke("link:delete", id),
    openNamedLink: (id) => invoke("link:open", id),
    readLink: (id) => invoke("link:snapshot", id),
    sendLinkMessage: (request) => invoke("link:send", request),
    onLinkState: (callback) => listen("link:state", callback),
    listProjects: () => invoke("project:registry"),
    setProjectPosition: (id, position) => invoke("project:position", id, position),
    getCanvas: () => invoke("canvas:snapshot"),
    addLink: (a, b) => invoke("canvas:link-add", a, b),
    removeLink: (id) => invoke("canvas:link-remove", id),
    setLinkChatMode: (id, mode) => invoke("canvas:chat-mode", id, mode),
    restoreLink: (link) => invoke("canvas:link-restore", link),
    getLinks: () => invoke("canvas:links"),
    onLinksChanged: (callback) => listen("canvas:links-changed", (payload) => callback(payload.links)),
    grantDelegations: (chatId, linkId) => invoke("linked:grant", chatId, linkId),
    setWorktreePosition: (id, worktreePath, position) => invoke("canvas:worktree-position", id, worktreePath, position),
    openCanvasProject: (projectPath) => invoke("canvas:open-project", projectPath),
    getLinkedWork: () => invoke("linked:snapshot"),
    readRemoteDelegationEnabled: () => invoke("linked:remote-enabled:read"),
    saveRemoteDelegationEnabled: (value) => invoke("linked:remote-enabled:save", value),
    onRemoteDelegationEnabledChanged: (callback) => listen("linked:remote-enabled-changed", callback),
    stopNegotiation: (id) => invoke("linked:stop-negotiation", id),
    onAppShortcut: (callback) => listen("app:shortcut", callback),
    onLinkedWork: (callback) => listen("linked:changed", callback),
    switchProject: (projectPath) => invoke("project:switch", projectPath),
    forgetProject: (projectPath) => invoke("project:forget", projectPath),
    retryQuit: () => invoke("app:retry-quit"),
    onQuitFailed: (callback) => listen("app:quit-failed", callback),
    onProjectState: (callback) => listen("project:state", callback),
    checkpoints: checkpointBridge(invoke),
    sendMessage: (request) => invoke("chat:send", request),
    editMessage: (request) => invoke("chat:edit", request),
    sendStatus: (owner, id) => invoke("chat:send-status", owner, id),
    resumeChat: (projectPath, sessionId) => invoke("chat:resume", projectPath, sessionId),
    reloadChat: (chatId) => invoke("chat:reload", chatId),
    sendQueuedNow: (chatId, id) => invoke("chat:queue-send", chatId, id),
    removeQueued: (chatId, id) => invoke("chat:queue-remove", chatId, id),
    switchAccountAfterLimit: (projectPath, sessionId, provider, accountId) => invoke("chat:limit-switch", projectPath, sessionId, provider, accountId),
    scheduleLimitResume: (projectPath, sessionId, sourceMessageId) => invoke("chat:limit-resume", projectPath, sessionId, sourceMessageId),
    cancelLimitResume: (projectPath, sessionId, sendId) => invoke("chat:limit-resume:cancel", projectPath, sessionId, sendId),
    patchChat: (projectPath, sessionId, patch) => invoke("chat:patch", projectPath, sessionId, patch),

    detachChat: (projectPath, sessionId) => invoke("chat:detach", projectPath, sessionId),
    ...chatActionsBridge(invoke, listen),
    archiveSubagent: (projectPath, sessionId, id, archived) => invoke("chat:archive-subagent", projectPath, sessionId, id, archived),
    archiveFinishedSubagents: (projectPath, sessionId) => invoke("chat:archive-finished-subagents", projectPath, sessionId),
    addGitNote: (chatId, body) => invoke("chat:git-note", chatId, body),
    setOpenChat: (chatId) => invoke("chat:set-open", chatId),
    getRuns: () => invoke("chat:runs"),
    getMessage: (scope, id) => invoke("chat:message", scope, id),
    readState: (scope) => invoke("state:read", scope),
    readChatMessages: (scope, chatId, options) => invoke("chat:messages", scope, chatId, options),
    readSubagent: (scope, chatId, agentId) => invoke("chat:subagent", scope, chatId, agentId),
    readTaskOutput: (chatId, taskId) => invoke("chat:task-output", chatId, taskId),
    listAccountScopes: () => invoke("accounts:scopes"),
    getProjectAccounts: (scopeKey, refresh) => invoke("accounts:scope", scopeKey, refresh),
    assignProjectAccount: (scopeKey, provider, accountId) => invoke("accounts:assign", scopeKey, provider, accountId),
    getModels: (scopeKey) => invoke("agent:models", scopeKey),
    getCliStatus: (scopeKey) => invoke("agent:cli-status", scopeKey),
    ...cliUpdateBridge(invoke, listen),
    ...backgroundAgentBridge(invoke),
    interruptAgent: (chatId) => invoke("agent:interrupt", chatId),
    respondToPermission: (chatId, requestId, decision) => invoke("agent:respond-permission", { chatId, requestId, decision }),
    answerQuestion: (chatId, requestId, answers, summary, images, suggestionId) =>
      invoke("agent:answer-question", { chatId, requestId, answers, summary, images, suggestionId }),
    dismissSuggestion: (chatId, id) => invoke("agent:dismiss-suggestion", { chatId, id }),
    setAgentPermissionMode: (chatId, mode) => invoke("agent:set-permission-mode", { chatId, mode }),
    onAgentEvent: (callback) => listen("agent:event", callback),
    getAgentPorts: () => invoke("agent:ports"),
    stopAgentPort: (chatId, pid) => invoke("agent:stop-port", chatId, pid),
    onAgentPorts: (callback) => listen("agent:ports", callback),
    getUpdateState: () => invoke("update:state"),
    getUpdateReleaseNotes: (version) => invoke("update:release-notes", version),
    checkForUpdates: () => invoke("update:check"),
    getReleaseChannel: () => invoke("update:channel"),
    setReleaseChannel: (channel) => invoke("update:set-channel", channel),
    getAppIcon: () => invoke("app-icon:get"),
    setAppIcon: (icon) => invoke("app-icon:set", icon),
    installUpdate: (version) => (version === undefined ? invoke("update:install") : invoke("update:install-version", version)),
    onUpdateState: (callback) => listen("update:state", callback),
    getPhoneStatus: () => invoke("phone:status"),
    setPhoneEnabled: (enabled) => invoke("phone:set-enabled", enabled),
    setPhoneLan: (enabled) => invoke("phone:set-lan", enabled),
    resetPhoneAccess: () => invoke("phone:reset"),
    openPhonePairing: () => invoke("phone:open-pairing"),
    listDevices: () => invoke("devices:list"),
    removeDevice: (key) => invoke("devices:remove", key),
    acknowledgeDevices: (keys) => invoke("devices:acknowledge", keys),
    listPendingDevices: () => invoke("devices:pending"),
    allowDevice: (key) => invoke("devices:allow", key),
    denyDevice: (key) => invoke("devices:deny", key),
    onDevicesPending: (callback) => listen("devices:pending", callback),
    onPhoneStatus: (callback) => listen("phone:status", callback),
    ...accountsBridge(invoke, listen),
    onUsageChanged: (callback) => listen("usage:changed", callback),
    readUsage: (scopeKey) => invoke("usage:read", scopeKey),
    setKeepAwake: (enabled) => invoke("app:set-keep-awake", enabled),
    getCachedUsage: (scopeKey) => invoke("usage:cached", scopeKey),
    readAccountUsage: () => invoke("usage:accounts:read"),
    getCachedAccountUsage: () => invoke("usage:accounts:cached"),
    readTokenUsage: (request) => invoke("token-usage:read", request),
    onTokenUsageChanged: (callback) => listen("token-usage:changed", () => callback()),
    setNotifyWhenWaiting: (on) => invoke("settings:notify-when-waiting", on),
    setNotificationChime: (chime) => invoke("settings:notification-chime", chime),
    setNotificationSchedule: (schedule) => invoke("settings:notification-schedule", schedule),
    onPlayChime: (callback) => listen("notification:play-chime", callback),
    setWindowBackground: (background) => invoke("settings:window-background", background),
    syncNotifications: (state) => invoke("notification:state", state),
    getInbox: () => invoke("floating-inbox:snapshot"),
    setFloatingInbox: (on) => invoke("settings:floating-inbox", on),
    toggleFloatingInbox: () => invoke("floating-inbox:toggle"),
    selectInboxItem: (key) => invoke("floating-inbox:select", key),
    getSelectedInboxItem: () => invoke("floating-inbox:selected"),
    onSelectedInboxItem: (callback) => listen("floating-inbox:selection", callback),
    getFloatingInboxOpen: () => invoke("floating-inbox:is-open"),
    onFloatingInboxOpen: (callback) => listen("floating-inbox:open", callback),
    expandFloatingBar: (on, reducedMotion = false) => invoke("floating-inbox:dock-expanded", on, reducedMotion),
    closeFloatingInbox: () => invoke("floating-inbox:close"),
    resizeFloatingBar: (count) => invoke("floating-inbox:count", count),
    resizeFloatingInbox: (height, reducedMotion) => invoke("floating-inbox:height", height, reducedMotion),
    showInboxPreview: (key, y) => invoke("floating-inbox:preview", key, y),
    getInboxPreviewKey: () => invoke("floating-inbox:preview-key"),
    onInboxPreview: (callback) => listen("floating-inbox:preview", callback),
    getFloatingPlacement: () => invoke("floating-inbox:placement"),
    onFloatingPlacement: (callback) => listen("floating-inbox:placement", callback),
    beginFloatingDrag: (reducedMotion) => invoke("floating-inbox:drag-begin", reducedMotion),
    moveFloatingDrag: () => invoke("floating-inbox:drag-move"),
    endFloatingDrag: (cancel) => invoke("floating-inbox:drag-end", cancel),
    getFloatingDragOverlay: () => invoke("floating-inbox:drag-overlay"),
    onFloatingDragOverlay: (callback) => listen("floating-inbox:drag-overlay", callback),
    openInboxChat: (key) => invoke("floating-inbox:open-chat", key),
    openInboxSettings: () => invoke("floating-inbox:settings"),
    onOpenExperimental: (callback) => listen("notification:open-experimental", callback),
    notifyCompletion: (notice) => invoke("notification:completed", notice),
    onOpenChat: (callback) => listen("notification:open-chat", callback),
    onOpenPhoneSettings: (callback) => listen("notification:open-phone-settings", () => callback()),
    uploadAttachment: (request) => invoke("attachment:upload", request),
  };
}

/** @param {string} channel @param {(payload: any) => void} callback */
function listenHere(channel, callback) {
  /** @param {unknown} _event @param {any} payload */
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

/** @type {Map<string, Set<(payload: any) => void>>} */
const computerSubscribers = new Map();
/** @type {Set<(event: any) => void>} */
const anyComputerSubscribers = new Set();
/** @param {unknown} _event @param {any} event */
function dispatchComputerEvent(_event, event) {
  for (const callback of Array.from(anyComputerSubscribers)) callback(event);
  const set = computerSubscribers.get(`${event?.computerId}|${event?.channel}`);
  if (set) for (const callback of Array.from(set)) callback(event.payload);
}
function syncComputerListener() {
  ipcRenderer.removeListener("computers:event", dispatchComputerEvent);
  if (computerSubscribers.size > 0 || anyComputerSubscribers.size > 0) ipcRenderer.on("computers:event", dispatchComputerEvent);
}
/** @param {string} id @param {string} channel @param {(payload: any) => void} callback */
function listenComputer(id, channel, callback) {
  const key = `${id}|${channel}`;
  let set = computerSubscribers.get(key);
  if (!set) computerSubscribers.set(key, (set = new Set()));
  set.add(callback);
  syncComputerListener();
  return () => {
    set.delete(callback);
    if (!set.size && computerSubscribers.get(key) === set) computerSubscribers.delete(key);
    syncComputerListener();
  };
}
/** @param {(event: any) => void} callback */
function listenAnyComputer(callback) {
  anyComputerSubscribers.add(callback);
  syncComputerListener();
  return () => {
    anyComputerSubscribers.delete(callback);
    syncComputerListener();
  };
}

const local = makeBridge(
  (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  listenHere,
  (channel, ...args) => ipcRenderer.send(channel, ...args),
);

/** @type {Map<string, import("../app/src/electron.d.ts").MilagreBridge>} */
const remotes = new Map();
const SENDS = new Set(["chat:send", "chat:edit", "link:send"]);
/**
 * @param {string} channel
 * @param {unknown[]} args
 * @returns {unknown[]}
 */
const sentFromHere = (channel, args) =>
  SENDS.has(channel) && args[0] && typeof args[0] === "object" ? [{ ...args[0], sentFrom: "computer" }, ...args.slice(1)] : args;
/**
 * @param {string} computerId
 */
function remote(computerId) {
  const id = String(computerId);
  if (id === "local") return local;
  let bridge = remotes.get(id);
  if (!bridge) {
    bridge = makeBridge(
      (channel, ...args) =>
        isLocalOnly(channel) ? Promise.reject(new Error(NOT_REMOTE)) : ipcRenderer.invoke("computers:invoke", id, channel, sentFromHere(channel, args)),
      (channel, callback) => listenComputer(id, channel, callback),
      () => {},
    );
    remotes.set(id, bridge);
  }
  return bridge;
}

ipcRenderer.on("computers:changed", (_event, snapshot) => {
  const known = new Set((snapshot?.computers ?? []).map((/** @type {{ id: string }} */ computer) => computer.id));
  for (const id of remotes.keys()) if (!known.has(id)) remotes.delete(id);
});

/** @param {(link: string) => void} callback */
async function takeChatLinks(callback) {
  for (const link of await ipcRenderer.invoke("deep-link:ready")) callback(link);
}

/** @type {Window["milagre"] & import("../app/src/lib/chat-link-open").ChatLinkBridge} */
const bridge = {
  ...local,
  holdUpdateQuit: (pending) => ipcRenderer.sendSync("update:hold-quit", pending),
  on: remote,
  computers: {
    list: () => ipcRenderer.invoke("computers:list"),
    preview: (link) => ipcRenderer.invoke("computers:preview", link),
    add: (link, options) => ipcRenderer.invoke("computers:add", link, options),
    cancelAdd: () => ipcRenderer.invoke("computers:cancel-add"),
    rename: (id, name) => ipcRenderer.invoke("computers:rename", id, name),
    remove: (id) => ipcRenderer.invoke("computers:remove", id),
    redial: (id) => ipcRenderer.invoke("computers:redial", id),
    setEnabled: (on) => ipcRenderer.invoke("computers:set-enabled", on),
    invoke: (id, method, args) => ipcRenderer.invoke("computers:invoke", id, method, args),
    remember: (id, entry) => ipcRenderer.invoke("computers:remember", id, entry),
    recall: (id, entry) => ipcRenderer.invoke("computers:recall", id, entry),
    note: (id, line) => ipcRenderer.invoke("computers:note", id, line),
  },
  onComputersChanged: (callback) => listenHere("computers:changed", callback),
  locateChat: (request) => ipcRenderer.invoke("chat:locate", request),
  onOpenChatLink: (callback) => {
    const stop = listenHere("deep-link:open-chat", callback);
    void takeChatLinks(callback);
    return stop;
  },
  onComputerAddPending: (callback) => listenHere("computers:pending", (payload) => callback(typeof payload?.code === "string" ? payload.code : null)),
  onComputerEvent: (callback) => listenAnyComputer(callback),
  dictation: {
    status: () => ipcRenderer.invoke("app:dictation-status"),
    download: (id) => ipcRenderer.invoke("app:dictation-download", id),
    cancel: (id) => ipcRenderer.invoke("app:dictation-cancel", id),
    remove: (id) => ipcRenderer.invoke("app:dictation-remove", id),
    prepare: (id) => ipcRenderer.invoke("app:dictation-prepare", id),
    transcribe: (request) => ipcRenderer.invoke("app:dictation-transcribe", request),
    onModel: (callback) => listenHere("app:dictation-model", callback),
    openSettings: () => ipcRenderer.invoke("app:dictation-open-settings"),
  },
  voice: {
    prepareTurns: () => ipcRenderer.invoke("app:voice-turns-prepare"),
    speech: (frames) => ipcRenderer.invoke("app:voice-speech", frames),
    resetSpeech: () => ipcRenderer.invoke("app:voice-speech-reset"),
    finished: (audio) => ipcRenderer.invoke("app:voice-finished", audio),
  },
};
const controls = process.argv.find((argument) => argument.startsWith("--milagre-window-controls="))?.split("=")[1];
contextBridge.exposeInMainWorld("milagreWindowChrome", { controls: controls === "leading" || controls === "overlay" ? controls : "external" });
contextBridge.exposeInMainWorld("milagre", bridge);
contextBridge.exposeInMainWorld("milagreLaunch", {
  openedProjectsBefore: process.argv.includes("--milagre-opened-projects-before=1"),
  simpleIntro: process.argv.includes("--milagre-simple-intro=1"),
});

/**
 * Channels only this window calls: the main process registers them outside the host's desktop commands, so an agent's
 * `milagre desktop` command can't reach them (Save login and importing sign-ins, browser-login-capture.cjs).
 */
const windowOnly = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld("milagreBrowserPanel", {
  partition: "persist:milagre-browser",
  onOpenTab: (callback) => listenHere("browser-panel:open-tab", callback),
  onKey: (callback) => listenHere("browser-panel:key", callback),
  onViewed: (callback) => listenHere("browser-panel:viewed", callback),
  onHistory: (callback) => listenHere("browser-panel:history", callback),
  onOpenUrl: (callback) => listenHere("browser-panel:open-url", callback),
  onClosePage: (callback) => listenHere("browser-panel:close-page", callback),
  onCloseChatPages: (callback) => listenHere("browser-panel:close-chat-pages", callback),
  /** @param {{ contentsId: number; chatKey: string }[]} pages */
  setPages: (pages) => ipcRenderer.invoke("browser-panel:pages", pages),
  /** @param {number} contentsId @param {{ x: number; y: number; width: number; height: number }} rect */
  capture: (contentsId, rect) => ipcRenderer.invoke("browser-panel:capture", contentsId, rect),
  /** @param {string} chatKey */
  remotePartition: (chatKey) => ipcRenderer.invoke("browser-panel:remote-partition", chatKey),
  /** @param {string} computerId */
  clearSignIns: (computerId) => ipcRenderer.invoke("browser-panel:clear-sign-ins", computerId),
  onSaveLogin: (callback) => listenHere("browser-panel:save-login", callback),
  onPasswordWarning: (callback) => listenHere("browser-panel:password-warning", callback),
  /** @param {string} token @param {{ projectPath?: string }} [options] */
  saveLogin: (token, options) => windowOnly("browser-panel:save-login", token, options),
  /** @param {string} token */
  dismissLogin: (token) => windowOnly("browser-panel:dismiss-login", token),
  /** @param {string} token */
  neverSaveLogin: (token) => windowOnly("browser-panel:never-save-login", token),
  importSources: () => windowOnly("browser-panel:import-sources"),
  /** @param {{ source: string }} request */
  importSessions: (request) => windowOnly("browser-panel:import-sessions", request),
  importedSites: () => ipcRenderer.invoke("browser-panel:imported-sites"),
  /** @param {string} from */
  forgetImported: (from) => windowOnly("browser-panel:forget-imported", from),
  /** @param {"full-disk-access" | "files-and-folders"} pane */
  openPrivacySettings: (pane) => windowOnly("browser-panel:open-privacy-settings", pane),
});

contextBridge.exposeInMainWorld("milagreHaptics", { tap: () => electronIpc.send("haptics:tap") });

contextBridge.exposeInMainWorld("milagrePreferences", {
  get: (key) => ipcRenderer.sendSync("preferences:storage", "get", key),
  set: (key, value) => ipcRenderer.sendSync("preferences:storage", "set", key, value),
  onChanged: (listener) => void ipcRenderer.on("preferences:changed", (_event, change) => listener(change)),
});

/**
 * @param {(channel: string, ...args: any[]) => Promise<any>} invoke
 * @returns {Pick<import("../app/src/electron.d.ts").MilagreBridge, "isTaskChat" | "readAttachment" | "dictationCorrections" | "setDictationCorrection" | "readAttachmentChunk" | "validation" | "simulators" | "baguette" | "revealInFolder" | "revealFile">}
 */
function utilityBridge(invoke) {
  return {
    isTaskChat: (projectPath, sessionId, taskId) => invoke("chat:task-target", projectPath, sessionId, taskId),
    simulators: simulatorBridge(invoke),
    baguette: { status: () => invoke("baguette:status") },
    validation: validationBridge(invoke),
    dictationCorrections: (cwd) => invoke("dictation:corrections", cwd),
    setDictationCorrection: (cwd, heard, spelling) => invoke("dictation:correct", cwd, heard, spelling),
    readAttachment: (file) => invoke("attachment:preview", file),
    readAttachmentChunk: (file, offset, version = "") => invoke("attachment:read", file, offset, version),
    revealInFolder: (folder) => invoke("project:reveal", folder),
    revealFile: (root, file) => invoke("file:reveal", { root, path: file }),
  };
}
