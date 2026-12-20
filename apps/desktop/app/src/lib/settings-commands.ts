import { themes } from "@milagre/shared/themes";
import { searchTrail } from "@milagre/shared/settings-search";
import { SIDEBAR_USAGE_PICKS, sidebarUsagePick, sidebarUsagePickPatch, type SidebarUsagePick } from "@milagre/shared/usage";
import type { SettingsSection } from "../components/Settings";
import type { Command } from "./commands";
import { SETTINGS_INDEX, type DesktopSettingsEntry } from "./settings-index.ts";
import { SECTION_KEYWORDS, SECTION_TITLES } from "./settings-sections.ts";
import type { AppSettings } from "./settings";
import { computerNoun } from "./shortcut-hints.ts";

const SIDEBAR_USAGE_KEYWORDS: Record<SidebarUsagePick, string> = {
  button: "show plan limits footer icon popover",
  meters: "show plan limits bars rows",
  compact: "show plan limits icons one line",
  off: "hide disable plan limits",
};

export function settingsCommands(settings: AppSettings, update: (patch: Partial<AppSettings>) => void): Command[] {
  function choice<K extends keyof AppSettings>(key: K, value: AppSettings[K], label: string, keywords = ""): Command {
    return {
      id: `setting:${key}:${value}`,
      label,
      keywords,
      group: "Quick settings",
      icon: "settings",
      detail: settings[key] === value ? "Current" : undefined,
      run: () => update({ [key]: value }),
    };
  }

  function appearanceChoice<K extends keyof AppSettings["appearance"]>(key: K, value: AppSettings["appearance"][K], label: string, keywords = ""): Command {
    return {
      id: `setting:appearance:${key}:${value}`,
      label,
      keywords,
      group: "Quick settings",
      icon: "settings",
      detail: settings.appearance[key] === value ? "Current" : undefined,
      run: () => update({ appearance: { ...settings.appearance, [key]: value } }),
    };
  }

  return [
    choice("theme", "dark", "Mode: Dark", "appearance color mode"),
    choice("theme", "light", "Mode: Light", "appearance color mode"),
    choice("theme", "system", "Mode: System", "appearance color mode automatic"),
    ...themes.map((theme) =>
      choice("colorTheme", theme.id, `Theme: ${theme.group === "Catppuccin" ? `Catppuccin ${theme.name}` : theme.name}`, "appearance color theme"),
    ),
    choice("usageDisplay", "used", "Usage: Used", "plan limits"),
    choice("usageDisplay", "remaining", "Usage: Remaining", "plan limits left"),
    ...SIDEBAR_USAGE_PICKS.map((pick): Command => ({
      id: `setting:sidebarUsage:${pick.id}`,
      label: `Sidebar usage: ${pick.label}`,
      keywords: SIDEBAR_USAGE_KEYWORDS[pick.id],
      group: "Quick settings",
      icon: "settings",
      detail: sidebarUsagePick(settings.usageInSidebar, settings.appearance.sidebarUsage) === pick.id ? "Current" : undefined,
      run: () => update(sidebarUsagePickPatch(settings.appearance, pick.id)),
    })),
    appearanceChoice("grain", "on", "Film grain: On", "appearance noise texture background"),
    appearanceChoice("grain", "off", "Film grain: Off", "appearance noise texture background"),
    appearanceChoice("dots", "on", "Background dots: On", "appearance grid pattern background"),
    appearanceChoice("dots", "off", "Background dots: Off", "appearance grid pattern background plain"),
    appearanceChoice("providerIcons", "original", "Provider icons: Original", "appearance logos brand colors"),
    appearanceChoice("providerIcons", "simplified", "Provider icons: Simplified", "appearance logos monochrome black white"),
    appearanceChoice("composer", "expanded", "Composer: Expanded", "appearance prompt input tall"),
    appearanceChoice("composer", "compact", "Composer: Compact", "appearance prompt input one row small"),
    choice("chatOrder", "created", "Chat order: Newest Chat first", "sidebar sort created date"),
    choice("chatOrder", "recent", "Chat order: Latest message first", "sidebar sort recent activity"),
    choice("chatOrder", "free", "Chat order: Free", "sidebar sort manual drag drop arrange custom"),
    choice("claudeReplies", "concise", "Claude replies: Concise", "short responses"),
    choice("claudeReplies", "normal", "Claude replies: Normal", "responses"),
    ...(
      [
        ["notifyOnCompletion", "Notify when finished", "notifications completion"],
        ["notifyWhenWaiting", "Notify when waiting", "notifications approval questions"],
        ["showDockBadge", "Dock badge", "unread count"],
        ["floatingInbox", "Floating inbox", "experimental notification bar"],
        ["keepAwake", `Keep the ${computerNoun} awake`, "sleep reachable lock screen saver"],
      ] as const
    ).flatMap(([key, label, keywords]) => [
      choice(key, true, `${label}: On`, `${keywords} enable`),
      choice(key, false, `${label}: Off`, `${keywords} disable`),
    ]),
  ];
}

export type SettingsFleetPages = { enabled: boolean; replaced: boolean };

const FLEET_REPLACES: ReadonlySet<string> = new Set(["devices", "this-mac"]);
const NOT_ON_DEVICES_PAGE = new Set(["Connect through", "Scan with the Milagre app", "Copy link", "Allow pairing again", "Add computer", "Show computers as"]);

/** The page a search entry opens: rows of the pages the Fleet Devices page replaces move onto it, and pairing rows it doesn't offer drop out. */
export function settingsEntryPage(entry: DesktopSettingsEntry, fleet?: SettingsFleetPages): SettingsSection | null {
  if (entry.page === "fleet") return fleet?.enabled ? "fleet" : null;
  if (!fleet?.replaced || !FLEET_REPLACES.has(entry.page)) return entry.page;
  return NOT_ON_DEVICES_PAGE.has(entry.title) ? null : "fleet";
}

export function settingsPageCommands(open: (section: SettingsSection, row?: string) => void, fleet?: SettingsFleetPages): Command[] {
  const hidden = (page: string) => (page === "fleet" && !fleet?.enabled) || (Boolean(fleet?.replaced) && FLEET_REPLACES.has(page));
  const titleOf = (page: string) => (page === "fleet" && fleet?.enabled ? "Devices" : (SECTION_TITLES[page as keyof typeof SECTION_TITLES] ?? page));
  const pages = (Object.keys(SECTION_TITLES) as (keyof typeof SECTION_TITLES)[]).filter((section) => section === "fleet" || !hidden(section));
  return [
    ...pages.map((section): Command => ({
      id: `settings-page:${section}`,
      label: titleOf(section),
      group: "Settings",
      icon: "settings",
      detail: "Settings",
      keywords: `settings preferences ${SECTION_KEYWORDS[section] ?? ""}`,
      searchOnly: true,
      run: () => open(section),
    })),
    ...SETTINGS_INDEX.flatMap((entry): Command[] => {
      const target = settingsEntryPage(entry, fleet);
      if (!target) return [];
      const page = titleOf(target);
      return [
        {
          id: `settings-row:${entry.page}:${entry.group ?? ""}:${entry.title}`,
          label: entry.title,
          group: "Settings",
          icon: "settings",
          detail: searchTrail(entry, page),
          keywords: [page, entry.description, entry.keywords].filter(Boolean).join(" "),
          searchOnly: true,
          run: () => open(target, entry.title),
        },
      ];
    }),
  ];
}
