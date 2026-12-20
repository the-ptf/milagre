import type { AngeloSettingsPage } from "../components/settings/OrchestratorSettings";
import type { DesktopSettingsEntry } from "./settings-index.ts";

const under = (place: AngeloSettingsPage, rows: readonly { title: string; keywords: string }[]) =>
  rows.map((row) => ({ page: "experimental" as const, group: "Angelo", place, ...row }));

/** Angelo's settings, page by page: a result opens its page and lights its row. */
export const ANGELO_SETTINGS_INDEX: readonly (DesktopSettingsEntry & { place?: AngeloSettingsPage })[] = [
  { page: "experimental", title: "Turn on Angelo", group: "Angelo", keywords: "enable" },
  ...under("starting-tasks", [
    { title: "Starting tasks", keywords: "completion done required outcome start delay permission" },
    { title: "Start tasks on their own", keywords: "auto start automatic manual confirm start now countdown" },
    { title: "Wait before starting", keywords: "start delay countdown brief start now cancel seconds" },
    { title: "Required outcome", keywords: "completion done pull request PR created merged agent finished" },
    { title: "Permission mode", keywords: "task approval ask auto full permissions default" },
  ]),
  ...under("stepping-into-chats", [
    { title: "Stepping into Chats", keywords: "suggest separate work opt in interventions scope" },
    { title: "Suggest separate work in Chats", keywords: "suggest separate work opt in interventions scope" },
    { title: "Which Chats", keywords: "suggest separate work opt in interventions scope" },
    { title: "Babysit PRs from sidebar Chats", keywords: "babysit pull request heartbeat tray quiet hand off" },
    { title: "Take over", keywords: "babysit idle ask right away" },
  ]),
  ...under("babysitting", [
    { title: "Babysitting", keywords: "babysit pull requests" },
    { title: "Babysit PRs from Angelo's tasks", keywords: "babysit task pull requests" },
    { title: "Use my memory", keywords: "babysit memory preferences" },
    { title: "Learn from babysitting", keywords: "babysit memory learn review comments answers" },
    { title: "Tell me when a PR is ready", keywords: "babysit notify merge ready" },
  ]),
  ...under("ideas", [
    { title: "Ideas", keywords: "proactive suggestions" },
    { title: "Suggest follow-ups after my tasks", keywords: "ideas related work suggestions" },
    { title: "Scout my Projects every morning", keywords: "ideas daily scout morning ci pull requests issues" },
    { title: "At most", keywords: "ideas per day limit noise" },
    { title: "Quiet hours", keywords: "ideas night wait notify" },
    { title: "Notify me about ideas", keywords: "ideas notification push" },
    { title: "Bring them up on calls and in Glasses mode", keywords: "ideas voice call speak" },
  ]),
  ...under("routing", [
    { title: "Routing", keywords: "route project" },
    { title: "Router model", keywords: "route model" },
    { title: "Assistant model", keywords: "connectors tools web own chat model" },
    { title: "When no Project fits", keywords: "ask best guess" },
    { title: "Account", keywords: "least used project account" },
  ]),
  ...under("autopilot", [
    { title: "Autopilot", keywords: "answer approvals questions" },
    { title: "Answer threads for me", keywords: "autopilot approvals" },
    { title: "Time to veto", keywords: "autopilot wait" },
  ]),
  ...under("roles", [{ title: "Roles and models", keywords: "build design security test research architecture effort instructions" }]),
  ...under("projects", [{ title: "Projects", keywords: "projects it can route to hints" }]),
  ...under("memory", [
    { title: "Memory", keywords: "notes" },
    { title: "What it knows about you", keywords: "memory notes import" },
    { title: "Learn from the conversation", keywords: "memory remember preferences decisions" },
    { title: "Forget everything", keywords: "memory reset" },
  ]),
  ...under("computers", [
    { title: "Computers", keywords: "load balancing computers prefer" },
    { title: "Use other computers", keywords: "load balancing computers prefer" },
  ]),
  ...under("voice-calls", [
    { title: "Voice calls", keywords: "call talk voice language kokoro speak" },
    { title: "Speed", keywords: "voice call talking speed" },
    { title: "Realtime voice", keywords: "openai realtime gpt voice call fast api key" },
  ]),
  ...under("sidebar", [
    { title: "Sidebar and notifications", keywords: "board task chats sidebar show the board chat switch kanban columns notify" },
    { title: "Notify me when a task needs me", keywords: "notifications" },
    { title: "Keep task Chats out of the sidebar", keywords: "angelo hidden board" },
    { title: "Open Today links on GitHub", keywords: "needs you pull requests PR issues default browser" },
    { title: "Show the board", keywords: "board chat switch kanban columns" },
  ]),
  ...under("look", [
    { title: "Look and shortcut", keywords: "mascot pebble avatar color name shortcut" },
    { title: "Avatar", keywords: "mascot pebble shape open bot avatar" },
    { title: "Color", keywords: "mascot pebble" },
    { title: "Open from anywhere", keywords: "shortcut quick box" },
  ]),
];
