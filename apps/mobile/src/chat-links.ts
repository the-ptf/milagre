import {
  LINK_PROBLEM_LABEL,
  findLink,
  linkAskMessage,
  linkEndpoints,
  linkProblem,
  linkedEndLabel,
  linkedEnds,
  type CanvasLink,
  type LinkEnd,
  type LinkScope,
  type LinkWorktree,
} from "@milagre/shared/chat-links";
import { qualifyKey } from "@milagre/shared/chat-scopes";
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
export type LinkChoice = { scope: LinkScope; grant: boolean; text: string };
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

export const linkSummary = (source: LinkChat, target: LinkChat, scope: LinkScope = "worktrees") =>
  scope === "projects"
    ? `${source.projectName} ⇄ ${target.projectName}${onComputer(target)}`
    : `${source.branch || source.title} ⇄ ${target.branch || target.title}${onComputer(target)}`;
export const projectsScopeSubtitle = (source: LinkChat, target: LinkChat) =>
  `Every Worktree of ${source.projectName} and ${target.projectName}${onComputer(target)}, new ones too`;
export const createLinkTitle = (text: string) => (text.trim() ? "Create Link and ask" : "Create Link");

export async function createChatLink({
  call,
  source,
  target,
  choice,
  send,
}: {
  call: Call;
  source: LinkChat;
  target: LinkChat;
  choice: LinkChoice;
  send: (message: { body: string; prompt: string }) => Promise<unknown>;
}): Promise<{ links: CanvasLink[] | null; notice: string }> {
  const [a, b] = linkEndpoints(linkWorktree(source), linkWorktree(target), choice.scope);
  let links: CanvasLink[];
  try {
    links = await call<CanvasLink[]>("canvas:link-add", [a, b]);
  } catch (error) {
    return { links: null, notice: `Could not create the Link: ${(error as Error).message}` };
  }
  const link = Array.isArray(links) ? findLink(links, a, b) : undefined;
  if (choice.grant && link && !source.remote) {
    try {
      await call("linked:grant", [linkChatKey(source), link.id]);
    } catch (error) {
      return { links, notice: `Link created. Could not always allow Delegations: ${(error as Error).message}` };
    }
  }
  const text = choice.text.trim();
  if (!text || source.remote) return { links, notice: "Link created" };
  try {
    await send(
      linkAskMessage(text, {
        label: target.title,
        chatRef: target.remote ? qualifyKey(target.remote.computerId, linkChatKey(target)) : linkChatKey(target),
        worktreePath: target.remote ? qualifyKey(target.remote.computerId, target.worktreePath) : target.worktreePath,
        projectName: target.projectName,
        branch: target.branch,
      }),
    );
  } catch (error) {
    return { links, notice: `Link created. Could not ask “${source.title}”: ${(error as Error).message}` };
  }
  return { links, notice: `Link created. Asked “${source.title}”.` };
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
