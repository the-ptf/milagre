import {
  LINK_PROBLEM_LABEL,
  findLink,
  linkEndpoints,
  linkProblem,
  linkedEndLabel,
  linkedEnds,
  type CanvasLink,
  type LinkEnd,
  type LinkWorktree,
} from "@milagre/shared/chat-links";
import type { RegisteredProject } from "./client";
import type { MenuSection } from "./ui";

export type LinkChat = {
  projectPath: string;
  projectName: string;
  projectId: string;
  chatId: number;
  title: string;
  branch?: string;
  worktreePath: string;
  /** Set for a Chat on another computer of the current one's Fleet: its global hostId, name, and id on the current computer. */
  remote?: LinkComputer;
};
export type LinkComputer = { host: string; name: string; computerId: string };
type Call = <T>(method: string, args: unknown[]) => Promise<T>;

const linkChatKey = (chat: Pick<LinkChat, "projectPath" | "chatId">) => `${chat.projectPath}#${chat.chatId}`;
const pickerKey = (chat: Pick<LinkChat, "projectPath" | "chatId" | "remote">) => (chat.remote ? `${chat.remote.host}|${linkChatKey(chat)}` : linkChatKey(chat));
export const linkWorktree = (chat: Pick<LinkChat, "projectId" | "worktreePath" | "remote">): LinkWorktree =>
  chat.remote
    ? { host: chat.remote.host, project_id: chat.projectId, worktree_path: chat.worktreePath }
    : { project_id: chat.projectId, worktree_path: chat.worktreePath };
const onComputer = (chat: Pick<LinkChat, "remote">) => (chat.remote ? ` on ${chat.remote.name}` : "");

type BranchOf = (projectPath: string, worktreePath: string) => string | undefined;
/** What the phone knows of another computer a Link reaches: its name, and its Projects and branches when the phone is paired with it. */
export type RemoteNames = { computer?: string; projects: readonly RegisteredProject[]; branchOf: BranchOf };

export function endNamer(projects: readonly RegisteredProject[], branchOf: BranchOf, remoteOf: (host: string) => RemoteNames | undefined = () => undefined) {
  return (end: LinkEnd) => {
    const remote = end.host ? remoteOf(end.host) : undefined;
    const where = end.host ? (remote ?? { projects: [], branchOf: () => undefined }) : { projects, branchOf };
    const project = where.projects.find((item) => item.id === end.project_id);
    return {
      project: project?.name,
      branch: project && end.worktree_path !== undefined ? where.branchOf(project.path, end.worktree_path) : undefined,
      ...(end.host ? { computer: remote?.computer || "another computer" } : {}),
    };
  };
}

/**
 * The phone's other computers whose Chats can be Linked from the current one: those the current computer lists among
 * its own paired computers, matched by global hostId. A computer paired with the phone over the LAN only has none.
 */
export function fleetLinkHosts(
  computers: readonly { id: string; name: string; hostId?: string }[],
  hosts: readonly { id: string; name: string; relay?: { hostId: string } }[],
  currentHostId: string | undefined,
): { hostId: string; remote: LinkComputer }[] {
  return hosts.flatMap((host) => {
    const computer = host.id !== currentHostId && host.relay ? computers.find((item) => item.hostId === host.relay?.hostId) : undefined;
    return computer && host.relay ? [{ hostId: host.id, remote: { host: host.relay.hostId, name: host.name || computer.name, computerId: computer.id } }] : [];
  });
}

export function linkedLabels(links: readonly CanvasLink[], worktree: LinkWorktree | undefined, names: ReturnType<typeof endNamer>) {
  if (!worktree) return [];
  return linkedEnds(links, worktree).map(({ link, other }) => ({ link, label: linkedEndLabel(other, names(other)) }));
}

export const linkedAccessibilityLabel = (labels: readonly string[]) => `Linked to ${labels.join(", ")}`;

export function linkMenuSection({ available, worktreePath, linked }: { available: boolean; worktreePath?: string; linked: number }): MenuSection | null {
  if (!available || !worktreePath) return null;
  return {
    items: [
      { id: "link-with", title: "Link with…", systemImage: "link" },
      ...(linked > 0 ? [{ id: "link-remove", title: "Remove Link with…", systemImage: "xmark.circle" }] : []),
    ],
  };
}

export function linkPickerItems(links: readonly CanvasLink[], source: LinkChat, chats: readonly LinkChat[]) {
  const sourceKey = pickerKey(source);
  return chats
    .filter((chat) => pickerKey(chat) !== sourceKey)
    .map((chat) => {
      const problem = linkProblem(links, linkWorktree(source), linkWorktree(chat));
      const where = [chat.projectName, chat.branch].filter(Boolean).join(" / ") + onComputer(chat);
      const item: { id: string; title: string; subtitle: string; keywords: string; disabled?: boolean } = {
        id: pickerKey(chat),
        title: chat.title,
        subtitle: problem ? `${where} · ${LINK_PROBLEM_LABEL[problem]}` : where,
        keywords: where,
      };
      if (problem) item.disabled = true;
      return item;
    });
}
export const linkPickerChat = (chats: readonly LinkChat[], id: string) => chats.find((chat) => pickerKey(chat) === id);

/** Links two Chats' Worktrees and always allows Delegations from every Chat on this computer's ends; Undo removes it. */
export async function createChatLink({
  call,
  source,
  target,
}: {
  call: Call;
  source: LinkChat;
  target: LinkChat;
}): Promise<{ links: CanvasLink[] | null; link?: CanvasLink; notice: string }> {
  const [a, b] = linkEndpoints(linkWorktree(source), linkWorktree(target), "worktrees");
  let links: CanvasLink[];
  try {
    links = await call<CanvasLink[]>("canvas:link-add", [a, b]);
  } catch (error) {
    return { links: null, notice: `Could not create the Link: ${(error as Error).message}` };
  }
  const link = Array.isArray(links) ? findLink(links, a, b) : undefined;
  if (!link) return { links, notice: "Link created" };
  try {
    for (const chat of [source, target]) if (!chat.remote) await call("linked:grant", [linkChatKey(chat), link.id]);
  } catch (error) {
    return { links, link, notice: `Linked. Could not always allow Delegations: ${(error as Error).message}` };
  }
  return { links, link, notice: `Linked “${source.title}” and “${target.title}”` };
}

export const REMOVE_LINK = {
  title: "Remove this Link?",
  message: "Chats on both sides stop seeing each other and can't make Delegations along it.",
  action: "Remove",
} as const;

export async function removeChatLink(call: Call, linkId: string): Promise<{ links: CanvasLink[] | null; notice: string }> {
  try {
    return { links: await call<CanvasLink[]>("canvas:link-remove", [linkId]), notice: "Link removed" };
  } catch (error) {
    return { links: null, notice: `Could not remove the Link: ${(error as Error).message}` };
  }
}

export const linkNoticeIsProblem = (notice: string) => notice.includes("Could not");
