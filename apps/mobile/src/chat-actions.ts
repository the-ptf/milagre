import * as Clipboard from "expo-clipboard";
import type { AgentSession, OpenLink } from "@milagre/shared/model";
import type { Client } from "./client";
import type { MenuSection } from "./ui";
import { archiveFromPhone, startArchiving, type ArchiveRequest } from "./archive";
import { archiveLinkChat } from "@milagre/shared/archive";
import { UI_COPY } from "@milagre/shared/model-copy";
import { pinPatch } from "./pins";
import { keepsOnPin, sessionsWithPins, type DevicePins } from "@milagre/shared/chat-pins";
import { snoozeMenuSection, snoozePatch } from "./snooze-actions";
import type { SnoozePreset } from "@milagre/shared/snooze";
import { promptText } from "./text-prompt";

/**
 * Desktop's right-click menu for a Chat, less what only makes sense at the computer (Open in): Pin, Done and Snooze first,
 * then the Chat's own actions, Copy, and Delete once the Chat is Done (or on a computer that doesn't keep Done). `links`
 * (chat-links.ts `linkMenuSection`) joins Rename when the Chat can be linked. `beside` leads with
 * "Open beside", which a wide iPad offers for another Chat on a computer that answers (split-chats.ts).
 */
export function chatMenu(
  chat: Pick<AgentSession, "archived" | "done_at" | "parent" | "pinned" | "snoozed_until">,
  worktree?: { path?: string; name?: string },
  links?: MenuSection | null,
  beside = false,
  project = true,
  doneable = true,
  snoozeMinutes?: number,
  snoozePresets?: readonly SnoozePreset[],
  library = false,
  now?: number,
): MenuSection[] {
  const snooze = doneable && snoozeMinutes !== undefined ? snoozeMenuSection(chat, snoozeMinutes, snoozePresets, now) : null;
  const copies = project
    ? [
        ...(worktree?.path ? [{ id: "copy-path", title: "Path", systemImage: "folder" }] : []),
        ...(worktree?.name ? [{ id: "copy-branch", title: "Branch name", systemImage: "arrow.triangle.branch" }] : []),
      ]
    : [];
  const deletable = chat.archived || !!chat.done_at || !doneable;
  const sections: MenuSection[] = [
    ...(beside ? [{ items: [{ id: "open-beside", title: "Open beside", systemImage: "rectangle.split.2x1" }] }] : []),
    {
      items: [
        ...(chat.pinned
          ? [
              { id: "unpin", title: "Unpin", systemImage: "pin.slash" },
              { id: "pin-up", title: "Move up", systemImage: "arrow.up" },
              { id: "pin-down", title: "Move down", systemImage: "arrow.down" },
            ]
          : [{ id: "pin", title: "Pin", systemImage: "pin" }]),
        ...(chat.archived || !doneable
          ? []
          : chat.done_at
            ? [{ id: "reopen", title: "Reopen", systemImage: "arrow.uturn.backward" }]
            : [{ id: "done", title: "Mark Done", systemImage: "checkmark.circle" }]),
        ...(snooze?.items ?? []),
      ],
    },
    {
      items: [
        { id: "rename", title: "Rename", systemImage: "pencil" },
        ...(links?.items ?? []),
        ...(chat.parent !== undefined && !chat.archived ? [{ id: "detach", title: "Detach from parent", systemImage: "minus.circle" }] : []),
        ...(library ? [{ id: "design-library", title: "Designs", systemImage: "books.vertical" }] : []),
      ],
    },
    ...(copies.length ? [{ items: [{ id: "copy", title: "Copy", systemImage: "doc.on.doc", submenu: copies }] }] : []),
    ...(deletable
      ? [
          {
            items: [
              chat.archived
                ? { id: "archive", title: "Restore", systemImage: "tray.and.arrow.up" }
                : { id: "archive", title: "Delete", systemImage: "trash", destructive: true },
            ],
          },
        ]
      : []),
  ];
  return sections;
}

export async function promptRename(current: string, save: (title: string) => unknown) {
  const title = await promptText(UI_COPY.renameChat, { value: current });
  if (title?.trim()) await save(title.trim());
}

export async function runChatAction({
  action,
  chat,
  running,
  client,
  projectPath,
  state,
  link,
  chatsHome,
  hostId,
  pins,
  refresh,
  expectActivity,
  notify,
  onConfirm,
  together = [],
}: {
  action: string;
  chat: AgentSession;
  /** The Chats a Worktree's row stands for besides `chat`: Delete takes them along. */
  together?: AgentSession[];
  running: boolean;
  client: Client;
  projectPath: string;
  state: ArchiveRequest["state"];
  link?: OpenLink;
  chatsHome?: boolean;
  hostId?: string;
  pins?: { saved: DevicePins; set: (sessions: AgentSession[], id: number, order: number | null) => Promise<void> };
  onConfirm?: () => void;
  refresh: () => Promise<unknown>;
  expectActivity: () => void;
  notify: (message: string) => void;
}) {
  if (action === "fork") {
    const result = await client.call<{ sessionId: number }>("chat:fork", [projectPath, chat.id, {}]);
    await refresh();
    return { forkedSessionId: result.sessionId };
  }
  if (action === "archive" && !chat.archived) {
    if (link) {
      const chats = [chat, ...together];
      const done = chats.map((each) => startArchiving(`${projectPath}#${each.id}`));
      try {
        onConfirm?.();
        expectActivity();
        await Promise.all(
          chats.map((each) =>
            archiveLinkChat({
              running: each === chat ? running : true,
              stop: () => client.call("agent:interrupt", [`${projectPath}#${each.id}`]),
              hide: () => client.call("chat:delete", [projectPath, each.id]),
            }),
          ),
        );
        await refresh();
      } finally {
        for (const finish of done) finish();
      }
      return "hidden";
    }
    return archiveFromPhone({
      client,
      projectPath,
      state,
      chat,
      running,
      chatsHome,
      hostId,
      together,
      onConfirm: () => {
        onConfirm?.();
        expectActivity();
      },
      notify,
      refresh: async () => {
        await refresh();
      },
    });
  }
  if (action === "archive") await client.call("chat:patch", [projectPath, chat.id, { archived: false }]);
  if (pins && (action === "pin" || action === "unpin" || action === "pin-up" || action === "pin-down")) {
    const mine = Object.values(sessionsWithPins(state.sessions, projectPath, pins.saved));
    const patch = pinPatch(action, mine.find((session) => session.id === chat.id) ?? chat, mine);
    if (patch) await pins.set(Object.values(state.sessions), chat.id, patch.pinned ? (patch.pin_order ?? 0) : null);
    if (action === "pin" && keepsOnPin(chat)) await client.call("chat:patch", [projectPath, chat.id, { kept: true }]).catch(() => {});
  }
  if (action === "read" || action === "unread") await client.call("chat:patch", [projectPath, chat.id, { unread: action === "unread" }]);
  if (action === "done") await client.call("chat:patch", [projectPath, chat.id, { done: true, unread: false }]);
  if (action === "reopen") await client.call("chat:patch", [projectPath, chat.id, { done: false }]);
  const snooze = snoozePatch(action);
  if (snooze) await client.call("chat:patch", [projectPath, chat.id, snooze]);
  if (action === "detach") notify(await client.call<string>("chat:detach", [projectPath, chat.id]));
  const worktree = state.worktrees[chat.worktree_id];
  if (action === "copy-path" && worktree) await Clipboard.setStringAsync(worktree.path);
  if (action === "copy-branch" && worktree) await Clipboard.setStringAsync(worktree.name);
  if (action === "rename") await promptRename(chat.title || chat.generatedTitle || "", (title) => client.call("chat:patch", [projectPath, chat.id, { title }]));
  await refresh();
}
