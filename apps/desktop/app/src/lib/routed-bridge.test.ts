import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The window.milagre calls each file may make: this Mac's own (its window, host, devices, accounts, canvas, editors,
// notifications, image menus over local bytes) and the raw listeners that take every computer's events. Any other call
// goes through bridgeFor / bridgeForKey / useBridge, so it reaches the computer of the Project or chat it is about.
const ALLOWED: Record<string, string[]> = {
  "lib/offline-cache.ts": ["computers", "onComputersChanged"],
  // The keys this window runs are this Mac's own keybindings.json; Settings › Keybindings reads other computers' through bridgeFor.
  "lib/keybindings.ts": ["readKeybindings", "onKeybindings"],
  "components/settings/KeybindingsSettings.tsx": ["openKeybindingsFile"],
  // A paired computer's chat paints from the copy this Mac keeps of it while the computer answers.
  "lib/chat-messages.ts": ["computers"],
  "App.tsx": [
    // Triage an issue diagnoses this Mac's own host, as New chat opens on this Mac.
    "prepareTriage",
    "getAppVersion",
    "listRecentProjects",
    "onQuitFailed",
    "getCurrentProject",
    "onRuntimeConnection",
    "getRuntimeConnection",
    "onRuntimeSnapshot",
    "onComputerEvent",
    "onWorktreeRenamed",
    "setKeepAwake",
    "setNotifyWhenWaiting",
    "setNotificationChime",
    "setNotificationSchedule",
    "onPlayChime",
    "setFloatingInbox",
    "onOpenExperimental",
    "notifyCompletion",
    "onOpenPhoneSettings",
    "openProject",
    "openCanvasProject",
  ],
  "app/useAppDialogs.ts": ["listRecentProjects"],
  // Notifications and milagre://chat links reach this Mac's window; a link's Chat on a paired computer is asked through computers.invoke.
  "lib/open-requests.ts": ["onOpenChat", "computers"],
  // The Orchestrator is this Mac's own: its host places tasks on paired computers itself and reports them back here.
  // A video for Angelo uploads to this Mac's host, which places its task.
  "lib/angelo-videos.ts": ["uploadAttachment"],
  "lib/orchestrator-store.ts": [
    "onOrchestrator",
    "readOrchestrator",
    "saveOrchestratorSettings",
    "sendToOrchestrator",
    "pickOrchestratorProject",
    "rerouteOrchestratorTask",
    "undoOrchestratorTask",
    "moveOrchestratorTask",
    "deleteOrchestratorTask",
    "dismissOrchestratorTask",
    "answerOrchestratorTask",
    "startOrchestratorTask",
    "cancelOrchestratorTask",
    "changeOrchestratorTaskChecks",
    "messageOrchestratorTask",
    "readOrchestratorMessageImages",
    "stopOrchestratorMessage",
    "reactToOrchestratorMessage",
    "showOrchestratorTaskInSidebar",
    "importOrchestratorMemory",
    "saveOrchestratorMemory",
    "forgetOrchestratorMemory",
    "openOrchestratorAssistant",
    "warmOrchestratorCall",
    "resolveIdea",
  ],
  "lib/orchestrator-names.ts": ["readOrchestratorProjects", "listAccounts", "onAccountsChanged"],
  // A call with the Orchestrator is this Mac's too: its microphone, speech detection, Whisper and voice.
  "components/orchestrator/useVoiceCall.ts": ["voiceStatus", "prepareVoice", "cancelSpeech", "warmOrchestratorCall", "dictation", "voice"],
  "components/orchestrator/useRealtimeCall.ts": ["startRealtimeCall", "runRealtimeTool", "recordRealtimeTurn", "warmOrchestratorCall"],
  "lib/call-voice.ts": ["speakLine"],
  "components/settings/OrchestratorSettings.tsx": ["readOrchestratorComputers"],
  "components/settings/OrchestratorProjectsSettings.tsx": ["readOrchestratorProjects"],
  "app/useAppShortcuts.ts": ["onAppShortcut"],
  "app/StartupScreens.tsx": ["restartHost", "retryQuit"],
  "app/useModelSelection.ts": ["onAccountsChanged", "updateCli"],
  "app/useChatRowActions.ts": ["revealInFolder"],
  "components/AddProjectDialog.tsx": ["openProject", "chooseFolder"],
  "components/FloatingInbox.tsx": [
    "getFloatingInboxOpen",
    "onFloatingInboxOpen",
    "onSelectedInboxItem",
    "getSelectedInboxItem",
    "expandFloatingBar",
    "selectInboxItem",
    "resizeFloatingBar",
    "resizeFloatingInbox",
    "closeFloatingInbox",
    "toggleFloatingInbox",
    "openInboxSettings",
    "openInboxChat",
    "showInboxPreview",
    "getInboxPreviewKey",
    "onInboxPreview",
    "getFloatingPlacement",
    "onFloatingPlacement",
    "beginFloatingDrag",
    "moveFloatingDrag",
    "endFloatingDrag",
    "getFloatingDragOverlay",
    "onFloatingDragOverlay",
  ],
  "lib/inbox.ts": ["getInbox", "onProjectState", "onComputerEvent", "onLinkState"],
  "components/Settings.tsx": ["listRecentProjects"],
  "components/settings/AboutSettings.tsx": ["getAppVersion", "getReleaseChannel", "setReleaseChannel", "checkForUpdates", "installUpdate"],
  "components/settings/ComputerSettings.tsx": ["computers"],
  "components/settings/FleetDevicesPage.tsx": ["computers"],
  "components/settings/DevicesSettings.tsx": [
    "onPhoneStatus",
    "getPhoneStatus",
    "listDevices",
    "removeDevice",
    "acknowledgeDevices",
    "openPhonePairing",
    "setPhoneEnabled",
    "setPhoneLan",
    "resetPhoneAccess",
  ],
  // This Mac's own paired devices and how they reach it, drawn on its computer map.
  "components/settings/ThisMacMap.tsx": ["listDevices", "getPhoneStatus", "onPhoneStatus"],
  "components/settings/LinearSettings.tsx": [
    "readLinearEnabled",
    "readLinearStatus",
    "onLinearStatusChanged",
    "saveLinearEnabled",
    "saveLinearMoveToStarted",
    "connectLinear",
    "disconnectLinear",
  ],
  "components/settings/MainSyncSettings.tsx": ["readMainSyncDefault", "saveMainSyncDefault", "onMainSyncStatus"],
  "components/settings/ProjectSettings.tsx": ["listRecentProjects", "setProjectHidden"],
  "components/SidebarNav.tsx": ["listRecentProjects", "listNamedLinks", "listProjects", "setProjectHidden", "updateNamedLink"],
  // Reveal in Finder shows only for this computer's own Projects.
  "components/sidebar/project-menu.ts": ["revealInFolder"],
  "components/markdown/LinkMenu.tsx": ["revealFile"],
  // This Mac's own Projects and Links in the new-chat Project picker and computer chip; other computers' come through their bridges.
  "lib/project-copies.ts": ["listRecentProjects", "listNamedLinks"],
  "lib/project-list.ts": ["listRecentProjects"],
  // Canvas Links are this Mac's own, like the canvas.
  "components/sidebar/SidebarLinks.tsx": ["onLinksChanged"],
  "components/LinkWorkspace.tsx": ["syncNotifications", "revealInFolder"],
  "lib/use-pending-devices.ts": ["onDevicesPending", "listPendingDevices", "allowDevice", "denyDevice"],
  // The update pill updates this computer's own app and CLIs.
  "components/UpdateNotice.tsx": [
    "onUpdateState",
    "getUpdateState",
    "installUpdate",
    "checkForUpdates",
    "getProviderUpdates",
    "updateCli",
    "onCliProgress",
    "onProviderUpdatesChanged",
  ],
  "components/UpdateReleaseNotes.tsx": ["getUpdateReleaseNotes"],
  // The Dock or taskbar icon is this computer's own.
  "components/settings/AppIconPicker.tsx": ["getAppIcon", "setAppIcon"],
  // Onboarding's import card: what T3 Code, Paseo or Orca left on this Mac, and the Project it opens after importing.
  "components/OnboardingImport.tsx": ["scanImports", "openProjectAt"],
  // Installing Antigravity runs on this Mac only; a paired computer's status comes through bridgeFor.
  "components/AccountsSettings.tsx": ["onCliProgress", "updateCli"],
  // First launch on this Mac, before any Project or computer: its own agents, folders and agent history, and whether it
  // knows a Project (a returning user skips the intro).
  "components/Onboarding.tsx": [
    "listProjects",
    "getCliStatus",
    "listAccounts",
    "onAccountsChanged",
    "updateCli",
    "accountAction",
    "listAgentFolders",
    "openProject",
    "openProjectAt",
    "cloneProject",
    "createProject",
    "setUpGit",
  ],
  "components/ProjectAccountsSettings.tsx": ["listAccountScopes", "onAccountsChanged"],
  "components/CanvasView.tsx": [
    // Canvas belongs to this Mac; retry its snapshot when this Mac's host reconnects.
    "onRuntimeConnection",
    "getCanvas",
    "onLinksChanged",
    "stopNegotiation",
    "addLink",
    "removeLink",
    "setLinkChatMode",
    "setProjectPosition",
    "setWorktreePosition",
  ],
  "components/AddComputerDialog.tsx": ["onComputerAddPending", "computers"],
  "components/useAgentRuns.ts": ["onRuntimeSnapshot", "onComputerEvent", "getRuns"],
  "components/usePastedImages.ts": ["getPathForFile"],
  // Secrets live in this computer's vault; paired computers and the relay can't reach any secrets: method.
  "components/settings/SecretsSettings.tsx": ["secrets", "listRecentProjects"],
  "components/settings/SecretDialogs.tsx": ["secrets"],
  "components/settings/LoginDialogs.tsx": ["secrets"],
  "components/settings/SecretSharing.tsx": ["secrets"],
  "components/settings/RealtimeVoiceSettings.tsx": ["secrets"],
  "components/settings/SecretFields.tsx": ["getPathForFile"],
  "components/terminal/TerminalPanel.tsx": ["onCloseFocusedTerminal", "setTerminalFocused"],
  "components/SkillsSettings.tsx": ["openSkill", "revealSkill"],
  // This Mac's Linear account and its Experimental switch.
  "components/useLinear.ts": ["readLinearEnabled", "readLinearStatus", "onLinearStatusChanged", "onLinearEnabledChanged"],
  "components/LinearIssuePicker.tsx": ["listLinearIssues"],
  "components/Attachments.tsx": ["showImageMenu"],
  "components/agents/GeneratedImage.tsx": ["copyImage", "saveImage", "showImageMenu"],
  // The thumbnail fetches remote bytes through its scope, then opens this Mac's native image menu.
  "components/agents/ViewedImages.tsx": ["showImageMenu"],
  "components/agents/UsageLimitCard.tsx": ["onAccountsChanged"],
  // Previews register bytes in this renderer's local Electron protocol, even for remote Chats.
  "components/agents/ArtifactFrame.tsx": ["createArtifactPreview", "releaseArtifactPreview"],
  "components/agents/HtmlReply.tsx": ["createArtifactPreview", "releaseArtifactPreview"],
  "components/motion/MediaLightbox.tsx": ["showImageMenu"],
  "lib/state-events.ts": ["onRuntimeSnapshot", "onProjectState", "onLinkState", "onAgentEvent", "onComputerEvent"],
  // Connection metadata and raw events originate on this Mac, including for a paired computer's readers.
  "lib/computer-bridge.ts": ["on", "onAgentEvent", "onComputerEvent", "onComputersChanged"],
  "lib/computers.ts": ["computers"],
  "lib/computers-store.ts": ["computers", "onComputersChanged"],
  "lib/ports.ts": ["onAgentPorts", "onRuntimeSnapshot", "getAgentPorts", "onComputerEvent"],
  "lib/settings.ts": ["setWindowBackground"],
  "lib/editors.ts": ["listEditors", "openInEditor"],
  "lib/linked-work.ts": ["getLinkedWork", "onLinkedWork"],
  // This Mac's own switch for its Chats delegating to other computers.
  "lib/remote-delegation.ts": ["readRemoteDelegationEnabled", "saveRemoteDelegationEnabled", "onRemoteDelegationEnabledChanged"],
  // This Mac's own Babysit PRs settings, which its daemon's poller follows.
  "lib/babysit-settings.ts": ["readBabysitSettings", "saveBabysitSettings", "onBabysitSettings"],
  // What this window shows, for this Mac's own notifications.
  "lib/notification-sync.ts": ["syncNotifications"],
  "lib/terminal-sessions.ts": ["setTerminalFocused"],
  "lib/terminal-registry.ts": ["setTerminalFocused"],
  // The microphone is on this computer: Whisper transcribes here whichever computer the Chat is on.
  "components/useDictation.ts": ["dictation"],
  "components/useDictationModels.ts": ["dictation"],
  // Every computer's terminal:changed, and every host's reconnect snapshot, mark the Terminal lists the window holds.
  "lib/terminal-actions.ts": ["onTerminalsChanged", "onComputerEvent", "onRuntimeSnapshot"],
};

function sources(folder: string): string[] {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [full] : [];
  });
}

test("every window.milagre call outside this Mac's own goes through its computer's bridge", () => {
  const wrong: string[] = [];
  for (const file of sources(SRC)) {
    const name = path.relative(SRC, file).split(path.sep).join("/");
    const code = fs
      .readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const [, method] of code.matchAll(/window\.milagre\??\s*\.\s*(\w+)/g))
      if (!(ALLOWED[name] ?? []).includes(method)) wrong.push(`${name}: window.milagre.${method}`);
  }
  assert.deepEqual([...new Set(wrong)], []);
});
