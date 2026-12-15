/**
 * The pages under Settings › Church › Angelo, in the groups their rows sit in. A new page is a line here and its section in
 * PAGES (orchestrator-settings-pages.tsx); the row, the route, its header and the search follow.
 */
export const ANGELO_PAGE_GROUPS = [
  [
    { id: "starting-tasks", title: "Starting tasks" },
    { id: "stepping-into-chats", title: "Stepping into Chats" },
    { id: "babysitting", title: "Babysitting" },
    { id: "ideas", title: "Ideas" },
    { id: "routing", title: "Routing" },
    { id: "autopilot", title: "Autopilot" },
    { id: "roles", title: "Roles and models" },
  ],
  [
    { id: "projects", title: "Projects" },
    { id: "memory", title: "Memory" },
    { id: "computers", title: "Computers" },
  ],
  [
    { id: "voice-calls", title: "Voice calls" },
    { id: "sidebar", title: "Sidebar and notifications" },
    { id: "look", title: "Look" },
  ],
] as const;

type AngeloPage = (typeof ANGELO_PAGE_GROUPS)[number][number];
export type AngeloPageId = AngeloPage["id"];
export type AngeloPageRoute = `orchestrator-settings/${AngeloPageId}`;

const ANGELO_PAGES: readonly AngeloPage[] = ANGELO_PAGE_GROUPS.flat();

export const angeloPage = (id: unknown) => ANGELO_PAGES.find((page) => page.id === id);
export const angeloPageRoute = (id: AngeloPageId): AngeloPageRoute => `orchestrator-settings/${id}`;

/** Each page by route, named after Angelo for the search: "Computers" and "Projects" alone are other Settings. */
export const ANGELO_SETTINGS_PAGES = Object.fromEntries(
  ANGELO_PAGES.map((page) => [angeloPageRoute(page.id), { title: `Angelo › ${page.title}`, needs: "computer" }]),
) as Record<AngeloPageRoute, { title: string; needs: "computer" }>;
