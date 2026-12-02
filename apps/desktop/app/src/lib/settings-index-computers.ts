import type { DesktopSettingsEntry } from "./settings-index.ts";

/** The rows of Settings › All computers and a computer's page. */
export const COMPUTER_SETTINGS_INDEX: readonly DesktopSettingsEntry[] = [
  {
    page: "computers",
    title: "Show computers as",
    description:
      "A map of the phones and computers around this one and the route each uses (LAN, Tailscale or the relay), or a list with their memory and disk.",
    keywords: "map list routes relay lan tailscale network devices",
  },
  {
    page: "computers",
    title: "Drive other computers",
    description: "Drive the chats of other computers running Milagre from this window. Their Projects join the sidebar.",
    keywords: "remote pair mac",
  },
  {
    page: "computers",
    title: "Add computer",
    description: "Pair with another computer using the link from its Settings › Phone & sharing. The laptop button in the sidebar adds one too.",
    keywords: "pair mac remote",
  },
  {
    page: "computers",
    title: "Delegate to other computers",
    description:
      "A Chat's agent can hand work to a Project on another paired computer. That computer runs the turn, and this Chat shows it as it runs. Needs Drive other computers on.",
    keywords: "remote agents delegation hand off",
  },
  {
    page: "this-mac",
    title: "Using memory",
    description: "What runs on this computer by Chat, with Pause and Close, and Close unused.",
    keywords: "memory ram cpu idle stop close free up processes unused",
  },
  {
    page: "this-mac",
    title: "Using disk",
    description: "Caches and logs that come back on their own, and installers and idle build folders to review. Rules only, nothing is removed unless checked.",
    keywords: "disk space clean up cache derived data trash installers node_modules free",
  },
  {
    page: "this-mac",
    title: "Memory thresholds",
    description: "Warn, Clean up and the toolbar item for memory.",
    keywords: "memory warn clean up automatic notify toolbar priority",
  },
  { page: "computers", title: "Every computer" },
  {
    page: "computers",
    title: "Start new Chats where there is room",
    description:
      "When this computer passes its warning, new Orchestrator tasks start on the computer with the most free memory. Chats you start yourself stay where you start them.",
    keywords: "balance load free memory computers new chat",
  },
];
