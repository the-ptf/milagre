import assert from "node:assert/strict";
import test from "node:test";
import type { CanvasLink } from "@milagre/shared/chat-links";
import {
  createChatLink,
  endNamer,
  fleetLinkHosts,
  linkMenuSection,
  linkNoticeIsProblem,
  linkPickerChat,
  linkPickerItems,
  linkedAccessibilityLabel,
  linkedLabels,
  removeChatLink,
  type LinkChat,
} from "./chat-links.ts";

const login: LinkChat = {
  projectPath: "/web",
  projectName: "web",
  projectId: "w",
  chatId: 1,
  title: "Login form",
  branch: "login-form",
  worktreePath: "/wt/login",
};
const sameTree: LinkChat = { ...login, chatId: 2, title: "Login copy" };
const api: LinkChat = { projectPath: "/api", projectName: "api", projectId: "a", chatId: 7, title: "Auth endpoint", branch: "auth", worktreePath: "/wt/auth" };
const docs: LinkChat = { projectPath: "/docs", projectName: "docs", projectId: "d", chatId: 3, title: "Docs", worktreePath: "/wt/docs" };
const studio = { host: "host-studio", name: "Studio", computerId: "c-studio" };
const remoteApi: LinkChat = { ...api, remote: studio };
const link = (id: string, a: CanvasLink["a"], b: CanvasLink["b"]): CanvasLink => ({ id, a, b, created_at: "2026-10-10" });
const projects = [
  { id: "w", path: "/web", name: "web" },
  { id: "a", path: "/api", name: "api" },
  { id: "d", path: "/docs", name: "docs" },
];

test("a Chat's linked ends are named from the registry and the other Project's branches", () => {
  const links = [
    link("1", { project_id: "w", worktree_path: "/wt/login" }, { project_id: "a", worktree_path: "/wt/auth" }),
    link("2", { project_id: "d" }, { project_id: "w" }),
  ];
  const names = endNamer(projects, (path, worktree) => (path === "/api" && worktree === "/wt/auth" ? "auth" : undefined));
  const labels = linkedLabels(links, { project_id: "w", worktree_path: "/wt/login" }, names);
  assert.deepEqual(
    labels.map((item) => [item.link.id, item.label]),
    [
      ["1", "api / auth"],
      ["2", "All of docs"],
    ],
  );
  assert.equal(linkedAccessibilityLabel(labels.map((item) => item.label)), "Linked to api / auth, All of docs");
  // Another Worktree of web is reached only by the whole-Project Link; a Project the phone has no branch for shows its folder.
  assert.deepEqual(
    linkedLabels(links, { project_id: "w", worktree_path: "/wt/other" }, names).map((item) => item.label),
    ["All of docs"],
  );
  const folderLabels = linkedLabels(
    [link("3", { project_id: "w", worktree_path: "/wt/x" }, { project_id: "d", worktree_path: "/wt/docs/" })],
    { project_id: "w", worktree_path: "/wt/x" },
    names,
  );
  assert.ok(folderLabels[0]);
  assert.equal(folderLabels[0].label, "docs / docs");
  assert.deepEqual(linkedLabels(links, undefined, names), []);
});

test("a Linked end on another computer is named from that computer's registry and ends with its name", () => {
  const links = [
    link("1", { project_id: "w", worktree_path: "/wt/login" }, { host: "host-studio", project_id: "a", worktree_path: "/wt/auth" }),
    link("2", { host: "host-gone", project_id: "x", worktree_path: "/wt/old/" }, { project_id: "w" }),
    link("3", { project_id: "w", worktree_path: "/wt/login" }, { project_id: "a", worktree_path: "/wt/auth" }),
  ];
  const names = endNamer(
    [projects[0]!],
    () => undefined,
    (host) =>
      host === "host-studio"
        ? {
            computer: "Studio",
            projects: [{ id: "a", path: "/api", name: "api" }],
            branchOf: (path, worktree) => (path === "/api" && worktree === "/wt/auth" ? "auth" : undefined),
          }
        : undefined,
  );
  assert.deepEqual(
    linkedLabels(links, { project_id: "w", worktree_path: "/wt/login" }, names).map((item) => [item.link.id, item.label]),
    [
      ["1", "api / auth on Studio"],
      ["2", "Unavailable Project / old on another computer"],
      ["3", "Unavailable Project / auth"],
    ],
  );
});

test("Link with… reaches the phone's other computers that the current one has paired, matched by hostId", () => {
  const hosts = [
    { id: "mini", name: "Mini", relay: { hostId: "host-mini" } },
    { id: "studio", name: "Studio", relay: { hostId: "host-studio" } },
    { id: "laptop", name: "Laptop" },
    { id: "loose", name: "Loose", relay: { hostId: "host-loose" } },
  ];
  const computers = [
    { id: "c-studio", name: "Victor's Studio", hostId: "host-studio" },
    { id: "c-laptop", name: "Laptop", hostId: "host-laptop" },
    { id: "c-old", name: "Old" },
  ];
  assert.deepEqual(
    fleetLinkHosts(computers, hosts, "mini"),
    [{ hostId: "studio", remote: { host: "host-studio", name: "Studio", computerId: "c-studio" } }],
    "not the current computer, not a LAN-only pairing, not a computer the current one hasn't paired",
  );
  assert.deepEqual(fleetLinkHosts([], hosts, "mini"), []);
});

test("the ⋯ menu offers Link with… for a Project Chat, and Remove Link with… only when it has a Link", () => {
  assert.equal(linkMenuSection({ available: false, worktreePath: "/wt", linked: 1 }), null, "an older Mac shows no Link items");
  assert.equal(linkMenuSection({ available: true, linked: 0 }), null, "a Chat without a Worktree (or a shared Link Chat) has none");
  assert.deepEqual(
    linkMenuSection({ available: true, worktreePath: "/wt", linked: 0 })?.items.map((item) => item.id),
    ["link-with"],
  );
  assert.deepEqual(linkMenuSection({ available: true, worktreePath: "/wt", linked: 2 })?.items, [
    { id: "link-with", title: "Link with…", systemImage: "link" },
    { id: "link-remove", title: "Remove Link with…", systemImage: "xmark.circle" },
  ]);
});

test("the picker lists every other Chat and disables the ones that can't be linked, with why", () => {
  const links = [link("1", { project_id: "w", worktree_path: "/wt/login" }, { project_id: "d" })];
  assert.deepEqual(linkPickerItems(links, login, [login, sameTree, api, docs]), [
    { id: "/web#2", title: "Login copy", subtitle: "web / login-form · Same worktree", keywords: "web / login-form", disabled: true },
    { id: "/api#7", title: "Auth endpoint", subtitle: "api / auth", keywords: "api / auth" },
    { id: "/docs#3", title: "Docs", subtitle: "docs · Already linked", keywords: "docs", disabled: true },
  ]);
});

test("a Chat on another computer is a separate candidate, named with that computer", () => {
  const items = linkPickerItems([], login, [api, remoteApi]);
  assert.deepEqual(items, [
    { id: "/api#7", title: "Auth endpoint", subtitle: "api / auth", keywords: "api / auth" },
    { id: "host-studio|/api#7", title: "Auth endpoint", subtitle: "api / auth on Studio", keywords: "api / auth on Studio" },
  ]);
  assert.equal(linkPickerChat([api, remoteApi], "host-studio|/api#7"), remoteApi);
  assert.equal(linkPickerChat([api, remoteApi], "/api#7"), api);
  const linked = [link("1", { project_id: "w", worktree_path: "/wt/login" }, { host: "host-studio", project_id: "a", worktree_path: "/wt/auth" })];
  assert.deepEqual(
    linkPickerItems(linked, login, [api, remoteApi]).map((item) => item.disabled ?? false),
    [false, true],
    "the Link to Studio's Worktree doesn't cover this computer's copy of it",
  );
});

test("Linking adds the Link between the two Worktrees and always allows Delegations from every local Chat", async () => {
  const calls: unknown[][] = [];
  const made = link("9", { project_id: "w", worktree_path: "/wt/login" }, { project_id: "a", worktree_path: "/wt/auth" });
  const result = await createChatLink({
    call: async <T>(method: string, args: unknown[]) => {
      calls.push([method, ...args]);
      return (method === "canvas:link-add" ? [link("0", { project_id: "d" }, { project_id: "w" }), made] : undefined) as T;
    },
    source: login,
    target: api,
  });
  assert.deepEqual(calls, [
    ["canvas:link-add", { project_id: "w", worktree_path: "/wt/login" }, { project_id: "a", worktree_path: "/wt/auth" }],
    ["linked:grant", "/web#1", "9"],
    ["linked:grant", "/api#7", "9"],
  ]);
  assert.equal(result.link, made);
  assert.equal(result.notice, "Linked “Login form” and “Auth endpoint”");
  assert.equal(result.links?.length, 2);
});

test("Linking to another computer's Chat sends its host and grants only this computer's side", async () => {
  const calls: unknown[][] = [];
  const result = await createChatLink({
    call: async <T>(method: string, args: unknown[]) => {
      calls.push([method, ...args]);
      return (method === "canvas:link-add" ? [link("6", args[0] as CanvasLink["a"], args[1] as CanvasLink["b"])] : undefined) as T;
    },
    source: login,
    target: remoteApi,
  });
  assert.deepEqual(calls, [
    ["canvas:link-add", { project_id: "w", worktree_path: "/wt/login" }, { host: "host-studio", project_id: "a", worktree_path: "/wt/auth" }],
    ["linked:grant", "/web#1", "6"],
  ]);
  assert.equal(result.link?.id, "6");
});

test("Linking says what failed, and keeps a Link that was made", async () => {
  const failed = await createChatLink({
    call: async () => {
      throw new Error("Worktree is gone");
    },
    source: login,
    target: api,
  });
  assert.deepEqual(failed, { links: null, notice: "Could not create the Link: Worktree is gone" });
  const ungranted = await createChatLink({
    call: async <T>(method: string, args: unknown[]) => {
      if (method === "linked:grant") throw new Error("Connection lost");
      return [link("5", args[0] as CanvasLink["a"], args[1] as CanvasLink["b"])] as T;
    },
    source: login,
    target: api,
  });
  assert.equal(ungranted.link?.id, "5");
  assert.equal(ungranted.notice, "Linked. Could not always allow Delegations: Connection lost");
});

test("Remove Link removes it by id and reports the list or the failure", async () => {
  const calls: unknown[][] = [];
  const removed = await removeChatLink(async <T>(method: string, args: unknown[]) => {
    calls.push([method, ...args]);
    return [] as T;
  }, "9");
  assert.deepEqual(calls, [["canvas:link-remove", "9"]]);
  assert.deepEqual(removed, { links: [], notice: "Link removed" });
  const failed = await removeChatLink(async () => {
    throw new Error("No such Link");
  }, "9");
  assert.deepEqual(failed, { links: null, notice: "Could not remove the Link: No such Link" });
});

test("only notices that say something didn't happen are shown", () => {
  assert.equal(linkNoticeIsProblem("Link created"), false);
  assert.equal(linkNoticeIsProblem("Linked “Login form” and “Auth endpoint”"), false);
  assert.equal(linkNoticeIsProblem("Link removed"), false);
  assert.equal(linkNoticeIsProblem("Linked. Could not always allow Delegations: Connection lost"), true);
  assert.equal(linkNoticeIsProblem("Could not remove the Link: No such Link"), true);
});
