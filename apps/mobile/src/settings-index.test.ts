import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "@typescript/typescript6";
import { angeloPageRoute, type AngeloPageId, type AngeloPageRoute } from "./orchestrator-pages.ts";
import { SETTINGS_INDEX, SETTINGS_PAGES, searchPhoneSettings } from "./settings-index.ts";

const shared = (name: string) => `../../../packages/shared/src/${name}`;

/** Angelo's pages share one route file; each is drawn by a section of its own. */
const angeloSources = (sections: Record<AngeloPageId, string[]>) =>
  Object.fromEntries(
    Object.entries(sections).map(([id, files]) => [angeloPageRoute(id as AngeloPageId), ["app/(tabs)/(settings)/orchestrator-settings/[page].tsx", ...files]]),
  ) as Record<AngeloPageRoute, string[]>;

/**
 * Where each Settings route's rows are written: its route file, then the sections it renders (src/ files by name) and
 * the shared modules its row titles, groups and hints come from. A section a route starts to render must be added here.
 */
const SOURCES: Record<keyof typeof SETTINGS_PAGES, string[]> = {
  fleet: ["app/(tabs)/(settings)/fleet.tsx", shared("use-fleet.ts")],
  computers: ["app/(tabs)/(settings)/computers.tsx", "fleet-computers.tsx"],
  routines: ["app/(tabs)/(routines)/routines.tsx"],
  appearance: ["app/(tabs)/(settings)/appearance.tsx", "appearance-section.tsx", "app-icon-section.tsx", "custom-theme-section.tsx"],
  "chat-display": [
    "app/(tabs)/(settings)/chat-display.tsx",
    "chat-display-section.tsx",
    "snooze-settings-section.tsx",
    "mac-settings-sections.tsx",
    shared("chat-row.ts"),
    shared("chat-display.ts"),
  ],
  voice: ["app/(tabs)/(settings)/voice.tsx", "voice-section.tsx"],
  "dictation-language": ["app/(tabs)/(settings)/dictation-language.tsx"],
  "dictation-model": ["app/(tabs)/(settings)/dictation-model.tsx"],
  "meta-glasses": ["app/(tabs)/(settings)/meta-glasses.tsx", "glasses-mode-section.tsx"],
  notifications: ["app/(tabs)/(settings)/notifications.tsx", "notification-schedule-setting.tsx"],
  "browser-settings": ["app/(tabs)/(settings)/browser-settings.tsx", "browser-sign-ins-section.tsx"],
  archived: ["app/(tabs)/(settings)/archived.tsx"],
  models: ["app/(tabs)/(settings)/models.tsx", "context-settings-section.tsx", shared("context-settings.mjs")],
  accounts: ["app/(tabs)/(settings)/accounts.tsx", "accounts-section.tsx"],
  "usage-limits": ["app/(tabs)/(settings)/usage-limits.tsx", "limit-switch-section.tsx"],
  usage: ["app/(tabs)/(settings)/usage.tsx", "usage-section.tsx"],
  "token-usage": ["app/(tabs)/(settings)/token-usage.tsx", "token-usage-section.tsx"],
  skills: ["app/(tabs)/(settings)/skills.tsx"],
  mcp: [
    "app/(tabs)/(settings)/mcp.tsx",
    "connectors-section.tsx",
    "connector-detail.tsx",
    "connector-gallery.tsx",
    "mcp-section.tsx",
    "local-mcp-section.tsx",
    "linear-section.tsx",
    shared("linear.ts"),
    shared("email.mjs"),
  ],
  secrets: ["app/(tabs)/(settings)/secrets.tsx", "secret-sharing-section.tsx", shared("secrets.mjs")],
  worktrees: ["app/(tabs)/(settings)/worktrees.tsx", "mac-settings-sections.tsx", shared("main-sync.ts"), shared("ade-import.ts")],
  "babysit-prs": ["app/(tabs)/(settings)/babysit-prs.tsx", "babysit-section.tsx"],
  "orchestrator-settings": ["app/(tabs)/(settings)/orchestrator-settings.tsx", "orchestrator-settings-section.tsx"],
  ...angeloSources({
    "starting-tasks": ["orchestrator-starting-section.tsx"],
    "stepping-into-chats": ["orchestrator-stepping-section.tsx"],
    babysitting: ["orchestrator-babysitting-section.tsx"],
    ideas: ["orchestrator-ideas-section.tsx"],
    routing: ["orchestrator-routing-section.tsx"],
    autopilot: ["orchestrator-autopilot-section.tsx"],
    roles: ["orchestrator-roles-section.tsx"],
    projects: ["orchestrator-projects-section.tsx"],
    memory: ["orchestrator-memory-section.tsx"],
    computers: ["orchestrator-computers-section.tsx"],
    "voice-calls": ["orchestrator-voice-section.tsx", "orchestrator-realtime-section.tsx"],
    sidebar: ["orchestrator-sidebar-section.tsx"],
    look: ["orchestrator-look-section.tsx"],
  }),
  "phone-sharing": ["app/(tabs)/(settings)/phone-sharing.tsx", "published-pages-section.tsx", "baguette-row.tsx"],
  simlock: ["app/(tabs)/(settings)/simlock.tsx", "simlock-section.tsx"],
  "this-mac": ["app/(tabs)/(settings)/this-mac.tsx", "mac-settings-sections.tsx", shared("auto-update.ts")],
  "computer-use": ["app/(tabs)/(settings)/computer-use.tsx", "computer-use-section.tsx"],
  experimental: ["app/(tabs)/(settings)/experimental.tsx", "experimental-section.tsx", shared("workspace-tabs.ts")],
  keybindings: ["app/(tabs)/(settings)/keybindings.tsx", "keybindings-section.tsx"],
  "design-system": ["app/(tabs)/(settings)/design-system.tsx", "design-system-catalogue.ts"],
};

/**
 * Rows with a fixed title that search leaves out on purpose, as "route: title". Each one is a row of its page that
 * nobody searches for by that name, or that the page list already finds.
 */
const NOT_INDEXED: Record<string, string> = {
  // The row opens a page that is itself in SETTINGS_PAGES, so search finds the page by its own name.
  "fleet: Open Church": "shown only when opening a disabled feature directly",
  "computers: Your fleet": "drawn only with Fleet on; search finds the Fleet page by its own name",
  "computers: Leave fleet": "drawn only with Fleet on; the Fleet page, found by its own name, has Leave fleet too",
  "voice: Dictation language": "opens the Dictation language page",
  "voice: Speech model": "opens the Speech model page",
  "orchestrator-settings: Meta glasses": "opens the Meta glasses page",
  "accounts: Usage limits": "opens the Usage limits page",
  "orchestrator-settings/voice-calls: Play a sample": "a button beside Voice, which search finds",
  "orchestrator-settings/roles: Instructions": "one per role, and search finds Roles and models",
  "orchestrator-settings/ideas: Until": "the end of Quiet hours, shown only while they're on, which search finds",
  // The page's only switch carries the page's own name.
  "simlock: Simlock devices": "the page's own name",
  "computer-use: Computer use": "the page's own name",
  // A state of the page, not a setting.
  // Picks which platform's notes the catalogue's pages show; nothing is saved.
  "design-system: Platform": "a view switch on the catalogue, not a setting",
  // Switches the Connectors page between its connectors and the MCP servers each account loads.
  "mcp: Show": "a view switch on the page, not a setting",
  // Actions on the connector picked above them, shown only while one is open.
  "mcp: Sign out": "an action on the open connector, not a setting",
  "mcp: Set up another mailbox": "an action on the open Email connector, not a setting",
};

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
/** Source text as a row would show it: JSX entities decoded and runs of whitespace folded. */
const flat = (text: string) => text.replaceAll("&apos;", "'").replaceAll("&quot;", '"').replace(/\s+/g, " ");
const sourceOf = (route: keyof typeof SETTINGS_PAGES) => flat(SOURCES[route].map(read).join("\n"));

/** Titles written as a plain string on a row primitive, or on the helpers a section draws its rows with. */
function staticTitles(file: string): string[] {
  const tree = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  // Rows and controls the find param lights up: the first six by `title`, the last three by `label`.
  const primitives = new Set(["Row", "ListRow", "Toggle", "ChoiceRow", "Findable", "MenuRow", "SettingPickerCard", "CaptionToggle"]);
  const labelled = new Set(["Choice", "Segmented", "ChoiceCards"]);
  const helpers = new Set(["toggle", "permission"]);
  const found: string[] = [];
  const text = (node: ts.Node | undefined) => (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined);
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(tree);
      if (primitives.has(tag) || labelled.has(tag)) {
        const prop = primitives.has(tag) ? "title" : "label";
        for (const attribute of node.attributes.properties) {
          if (!ts.isJsxAttribute(attribute) || attribute.name.getText(tree) !== prop) continue;
          const value = attribute.initializer;
          const title = text(value) ?? (value && ts.isJsxExpression(value) ? text(value.expression) : undefined);
          if (title !== undefined) found.push(title);
        }
      }
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && helpers.has(node.expression.text)) {
      const title = text(node.arguments[0]);
      if (title !== undefined) found.push(title);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

const routes = Object.keys(SETTINGS_PAGES) as (keyof typeof SETTINGS_PAGES)[];

test("every Settings page has its sources, and they exist", () => {
  assert.deepEqual(Object.keys(SOURCES).sort(), [...routes].sort());
  for (const route of routes) for (const file of SOURCES[route]) assert.ok(existsSync(new URL(file, import.meta.url)), `${route}: ${file} is missing`);
});

test("a page's route file renders only sections this test reads", () => {
  for (const route of routes) {
    const file = SOURCES[route][0] ?? "";
    for (const [, name] of read(file).matchAll(/from "(?:\.\.?\/)+([a-z-]+-section|notification-schedule-setting)"/g)) {
      assert.ok(SOURCES[route].includes(`${name}.tsx`), `${route} renders ${name}: add it to SOURCES`);
    }
  }
});

test("each Angelo page is drawn by the section this test reads", () => {
  const registry = read("orchestrator-settings-pages.tsx");
  for (const route of routes) {
    const id = route.split("orchestrator-settings/")[1];
    if (!id) continue;
    const component = registry.match(new RegExp(`\\n  "?${id}"?: \\{\\s*Page: (\\w+)`))?.[1];
    const file = registry.match(new RegExp(`import \\{[^}]*\\b${component}\\b[^}]*\\} from "\\./([a-z-]+)"`))?.[1];
    assert.ok(SOURCES[route].includes(`${file}.tsx`), `${route} is drawn by ${component} in ${file}.tsx: add it to SOURCES`);
  }
});

test("every entry is on a Settings page, once", () => {
  const seen = new Set<string>();
  for (const entry of SETTINGS_INDEX) {
    assert.ok(entry.page in SETTINGS_PAGES, `${entry.title}: ${entry.page} is not a Settings page`);
    const key = JSON.stringify([entry.page, entry.title, entry.group ?? ""]);
    assert.ok(!seen.has(key), `${entry.page}: ${entry.title} is indexed twice`);
    seen.add(key);
  }
});

test("no entry repeats a page's own name", () => {
  for (const entry of SETTINGS_INDEX) {
    assert.notEqual(entry.title, SETTINGS_PAGES[entry.page].title, `${entry.page}: ${entry.title} is found through SETTINGS_PAGES`);
  }
});

test("every entry's title, group and hint are still in its page's source", () => {
  for (const entry of SETTINGS_INDEX) {
    const source = sourceOf(entry.page);
    assert.ok(source.includes(entry.title), `${entry.page}: row "${entry.title}" is not in the source`);
    if (entry.group) assert.ok(source.includes(entry.group), `${entry.page}: group "${entry.group}" is not in the source`);
    if (entry.description) assert.ok(source.includes(flat(entry.description)), `${entry.page}: the hint of "${entry.title}" changed`);
  }
});

test("every entry's title is drawn by a row or control that lights up", () => {
  for (const entry of SETTINGS_INDEX) {
    const titles = SOURCES[entry.page].filter((file) => file.endsWith(".tsx")).flatMap(staticTitles);
    // Rows titled by a constant or a field list (MAIN_SYNC_TITLE, CHAT_ROW_FIELDS) have no string in the section: the shared module holds it.
    const inShared = SOURCES[entry.page].some((file) => !file.endsWith(".tsx") && read(file).includes(entry.title));
    assert.ok(
      titles.includes(entry.title) || inShared,
      `${entry.page}: "${entry.title}" is not the title of a Row, ListRow, Toggle, ChoiceRow or Findable, nor the label of a Choice, Segmented or ChoiceCards`,
    );
  }
});

test("every row with a fixed title is indexed or left out on purpose", () => {
  const indexed = new Set(SETTINGS_INDEX.map((entry) => `${entry.page}: ${entry.title}`));
  const present = new Set<string>();
  for (const route of routes) {
    for (const file of SOURCES[route].filter((name) => name.endsWith(".tsx"))) {
      for (const title of staticTitles(file)) {
        const key = `${route}: ${title}`;
        present.add(key);
        assert.ok(indexed.has(key) || key in NOT_INDEXED, `${key} is a row search cannot find: add it to SETTINGS_INDEX, or to NOT_INDEXED with a reason`);
      }
    }
  }
  for (const key of Object.keys(NOT_INDEXED)) {
    assert.ok(present.has(key), `NOT_INDEXED lists ${key}, which no page draws any more`);
    assert.ok(!indexed.has(key), `${key} is both indexed and listed in NOT_INDEXED`);
  }
});

test("Fleet search leads to Church until this device opts in", () => {
  const hits = (fleet: boolean) => searchPhoneSettings("Fleet", { connected: false, ipad: false, fleet }).map(({ entry }) => entry.page);
  assert.ok(hits(false).includes("experimental"));
  assert.ok(!hits(false).includes("fleet"));
  assert.ok(hits(true).includes("fleet"));
});

test("search offers the Meta glasses page only where Glasses mode runs", () => {
  const hits = (glasses: boolean) => searchPhoneSettings("glasses", { connected: false, ipad: false, glasses }).map(({ entry }) => entry.page);
  assert.ok(hits(true).includes("meta-glasses"));
  assert.ok(!hits(false).includes("meta-glasses"));
});
