import type { OpenLink } from "@milagre/shared/model";
import type { Command } from "./commands";
import { orchestratorEnabled } from "./orchestrator-store";
import { UI_COPY } from "@milagre/shared/model-copy";

/** A Link workspace's command palette: its actions, its Chats and its Projects. */
export function linkCommands(
  opened: OpenLink,
  chats: { id: string; label: string }[],
  actions: {
    newChat: () => void;
    pick: (id: number) => void;
    linkProjects: () => void;
    editLink: (id: string) => void;
    switchProject: (path: string) => void;
    openOrchestrator: () => void;
    runValidation?: () => void;
  },
): Command[] {
  return [
    { id: "new", label: "New Chat", group: "Actions", icon: "chat", run: actions.newChat },
    { id: "link", label: "Link Projects…", group: "Actions", icon: "link", run: actions.linkProjects },
    { id: "edit-link", label: "Edit Link…", group: "Actions", icon: "link", run: () => actions.editLink(opened.link.id) },
    ...(actions.runValidation
      ? [
          {
            id: "validation",
            label: "Run validation",
            group: UI_COPY.currentChat,
            icon: "terminal" as const,
            keywords: "test typecheck lint check build verify",
            run: actions.runValidation,
          },
        ]
      : []),
    ...(orchestratorEnabled() ? [{ id: "orchestrator", label: "Angelo", group: "Actions", icon: "orchestrator" as const, run: actions.openOrchestrator }] : []),
    ...chats.map((row) => ({ id: row.id, label: row.label, group: "Chats", icon: "chat" as const, run: () => actions.pick(Number(row.id)) })),
    ...opened.projects.map((project) => ({
      id: project.id,
      label: project.name,
      group: "Projects",
      icon: "folder" as const,
      run: () => actions.switchProject(project.path),
    })),
  ];
}
