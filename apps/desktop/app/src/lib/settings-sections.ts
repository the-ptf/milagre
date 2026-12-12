import type { SettingsSection } from "../components/Settings";
import { SECRETS_COPY } from "@milagre/shared/secrets";
import { computerNoun } from "./shortcut-hints.ts";

export const SECTION_TITLES: Record<Exclude<SettingsSection, "project" | "computer">, string> = {
  general: "General",
  appearance: "Appearance",
  chat: "Chat",
  voice: "Voice",
  notifications: "Notifications",
  keybindings: "Keybindings",
  models: "Models",
  accounts: "Accounts",
  usage: "Usage",
  skills: "Skills",
  mcp: "Connectors",
  secrets: SECRETS_COPY.title,
  browser: "Browser",
  worktrees: "Worktrees",
  fleet: "Fleet",
  devices: "Phone & sharing",
  "this-mac": `This ${computerNoun}`,
  experimental: "Church",
  about: "About",
};

export const SECTION_KEYWORDS: Partial<Record<SettingsSection, string>> = {
  general: "editor sidebar chat order chat list done archive snooze snooze options keep awake",
  worktrees:
    "babysit pull requests review ci conflicts main branch sync pull fast-forward storage clean up cleanup disk idle repositories folder import migrate t3 paseo orca",
  "this-mac": "computer resources memory disk drive other computers add computer delegate computer use",
  usage: "token tokens cost spend dollars analytics estimated",
  accounts: "sign in login claude codex antigravity kiro grok xai opencode zen go pi ollama openrouter local models profile per project link usage limits",
  appearance: "theme dark light mode font size colors look plan usage limits",
  chat: "messages transcript reasoning tool calls follow-up queue steer",
  voice: "dictation speech whisper microphone language transcribe",
  models: "default model permission mode compact context replies tldr concise",
  keybindings: "shortcuts keyboard keys hotkeys",
  browser: "links web sign-ins cookies",
  secrets: "secrets keys api keys tokens passwords credentials env environment variables vault milagre-secrets",
  notifications: "alerts sounds chimes push routines unread runs",
  mcp: "connectors connections integrations linear issues slack sign in servers tools model context protocol milagre mcp",
  fleet: "invite device qr code shared computers approvals permissions offline connections",
  devices: "phone pairing computers remote qr published pages share simlock baguette iphone simulators reset access",
  experimental: "church experimental beta labs orchestrator",
  about: "version update privacy support",
};
