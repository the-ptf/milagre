/**
 * One end of a Link. Without `host` it is a Project on the computer that stores the Link. With `host` it is on another
 * paired computer, named by that computer's global hostId: `project_id` is its registry id there and `worktree_path`
 * its absolute path there. At least one end of a Link has no `host`.
 */
export type LinkEnd = { project_id: string; worktree_path?: string; host?: string };
export type CanvasLink = {
  id: string;
  a: LinkEnd;
  b: LinkEnd;
  created_at: string;
  sharedChat?: { linkId: string; sessionId: number };
  chatModeTransition?: "shared" | "separate";
};
export const CHAT_MODE_COPY: { shared: string; separate: string; shareDetail: string; separateDetail: string };
export type LinkWorktree = { project_id: string; worktree_path: string; host?: string };
export type LinkScope = "worktrees" | "projects";

export function endpointCovers(endpoint: LinkEnd | undefined, worktree: LinkWorktree | undefined): boolean;
export function linkBetween<L extends CanvasLink>(links: readonly L[], a: LinkWorktree, b: LinkWorktree): L | undefined;
export function linkedEnds<L extends CanvasLink>(links: readonly L[], worktree: LinkWorktree): Array<{ link: L; other: LinkEnd }>;
export function canLinkProjects(a: { project_id: string; host?: string } | undefined, b: { project_id: string; host?: string } | undefined): boolean;
export function linkEndpoints(a: LinkWorktree, b: LinkWorktree, scope?: LinkScope): [LinkEnd, LinkEnd];
export function findLink<L extends CanvasLink>(links: readonly L[], a: LinkEnd, b: LinkEnd): L | undefined;
export type LinkProblem = "same-worktree" | "linked";
export function linkProblem(links: readonly CanvasLink[], source: LinkWorktree, target: LinkWorktree): LinkProblem | null;
export const LINK_PROBLEM_LABEL: Readonly<Record<LinkProblem, string>>;
/** `computer` names the other computer of an end with `host`: the label ends with "on <computer>". */
export function linkedEndLabel(end: LinkEnd, names?: { project?: string; branch?: string; computer?: string }): string;
export function linkAskMessage(
  text: string,
  target: { label: string; chatRef: string; worktreePath: string; projectName?: string; branch?: string },
): { body: string; prompt: string };

/** Whether one end of the Link is on another computer. Canvas and Shared Chat leave such Links out. */
export function hasRemoteEnd(link: CanvasLink | undefined): boolean;
export function sharedChatEligibility(link: CanvasLink | undefined, projects: readonly { id: string; path: string }[]): string | null;
export function chatModeLabel(link: CanvasLink): string;
export function chatModeActions(link: CanvasLink, projects: readonly { id: string; path: string }[]): { mode: "shared" | "separate"; label: string }[];
export function chatModeEndLabel(end: LinkEnd, projects: readonly { id: string; name: string }[], branch?: string): string;
