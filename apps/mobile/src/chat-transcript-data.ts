import { Linking } from "react-native";
import { useRenderValues } from "./render-values";
import { useCallback, useMemo, useState } from "react";
import type { ChatMessage, PullRequest, WorktreeBinding } from "@milagre/shared/model";
import { chatPullRequests, ownsWorktree, pullRequestRefs, withPreview, worktreeFree } from "@milagre/shared/chats";
import type { Client } from "./client";
import { pullRequestAction, pullRequestPresentation, rowPullRequests } from "@milagre/shared/pr-blockers";
import { pullRequestActionContext } from "@milagre/shared/pr-action";
import { usePrDetail } from "./pr-store";
import { openThreads } from "@milagre/shared/pull-request-review";
import { type PrChoice } from "./pr-chat";
import { useChatPullRequests } from "./use-chat-pull-requests";
import { useChatPage } from "./chat-pages";

import type { Session } from "./session";

const NO_MEMBERS: WorktreeBinding[] = [];
const NO_REFS: string[] = [];
export function useChatTranscriptData({
  session,
  connected,
  projectPath,
  params,
  targetMatches,
  mentionState,
  pending,
  pendingCanonicalId,
  scrollKey,
}: {
  session: Session;
  connected: Client | null;
  projectPath: string | undefined;
  params: { id?: string };
  targetMatches: boolean;
  mentionState: Parameters<typeof useChatPage>[3];
  pending: { preview: Parameters<typeof withPreview>[1] } | null | undefined;
  pendingCanonicalId: number | null;
  scrollKey: string;
}) {
  const allMessages = session.snapshot?.project.state.messages;
  const lean = !!session.snapshot?.project.state.messagesInChats;
  const page = useChatPage(lean && targetMatches ? connected : null, projectPath, params.id ? Number(params.id) : null, mentionState, session.reconnects);
  const canonicalPage = useChatPage(
    lean && targetMatches && pendingCanonicalId !== null ? connected : null,
    projectPath,
    pendingCanonicalId,
    mentionState,
    session.reconnects,
  );
  const media = useCallback((path: string) => connected!.image(projectPath!, path), [connected, projectPath]);
  const savedMessages = useMemo(
    () => (lean ? page.messages : params.id && allMessages ? allMessages.filter((m) => m.session_id === Number(params.id)) : []),
    [lean, page.messages, allMessages, params.id],
  );
  const loadedMessages = useMemo(
    () =>
      pending
        ? pendingCanonicalId !== null
          ? lean
            ? canonicalPage.messages
            : (allMessages || []).filter((message) => message.session_id === pendingCanonicalId)
          : withPreview(savedMessages, pending.preview)
        : savedMessages,
    [pending, pendingCanonicalId, lean, canonicalPage.messages, allMessages, savedMessages],
  );
  const historyPage = pendingCanonicalId !== null ? canonicalPage : page;
  const [transcript, setTranscript] = useState({ key: scrollKey, messages: loadedMessages });
  const messages = lean && historyPage.loading && !loadedMessages.length && transcript.key === scrollKey ? transcript.messages : loadedMessages;
  if (transcript.key !== scrollKey || transcript.messages !== messages) setTranscript({ key: scrollKey, messages });
  const retryChat = async () => {
    await session.refresh();
    return historyPage.retry();
  };
  return { lean, media, historyPage, retryChat, messages, hasSavedMessages: savedMessages.length > 0 };
}

export function useChatPrs({
  session,
  chatsHomeOpen,
  worktreeOf,
  params,
  messages,
}: {
  session: Session;
  chatsHomeOpen: boolean;
  worktreeOf: { path: string } | null | undefined;
  params: { id?: string };
  messages: ChatMessage[];
}) {
  const prPath = session.snapshot?.project.link || chatsHomeOpen ? undefined : worktreeOf?.path;
  const openChat = params.id ? session.snapshot?.project.state.sessions[Number(params.id)] : undefined;
  const savedPrRefs = openChat ? (openChat.summary?.pullRequests ?? session.snapshot?.project.pullRequestRefs?.[openChat.id]) : undefined;
  const prRefs = useMemo(() => (openChat ? (savedPrRefs ?? pullRequestRefs(messages)) : []), [openChat, savedPrRefs, messages]);
  const linkView = session.snapshot?.project.link;
  const linkMembers = (linkView && params.id ? linkView.state.sessions[params.id]?.worktrees : undefined) ?? NO_MEMBERS;
  const prStatus = useChatPullRequests(
    session.client,
    prPath ? [{ path: prPath, refs: prRefs }] : linkMembers.map((member) => ({ path: member.worktreePath, refs: NO_REFS })),
  );
  // The Worktree branch's PR is the Chat's own only in a Worktree it has to itself; a new Chat, in one no open Chat uses.
  const project = session.snapshot?.project;
  const owned = project ? (openChat ? ownsWorktree(project.state, openChat.id, project.path) : worktreeFree(project.state, prPath, project.path)) : false;
  const chatPrs = prPath ? chatPullRequests(prRefs, prStatus[prPath]?.found ?? {}, owned ? prStatus[prPath]?.branch : undefined) : [];
  const linkPrs = linkMembers.flatMap((member) => {
    const branch = prStatus[member.worktreePath]?.branch;
    return branch
      ? [
          {
            pr: branch,
            cwd: member.worktreePath,
            project: linkView?.projects.find((entry) => entry.id === member.projectId)?.name,
            projectPath: member.projectPath,
            projectId: member.projectId,
          },
        ]
      : [];
  });
  const rowPrs = rowPullRequests(prPath ? chatPrs : linkPrs.map((entry) => entry.pr));
  const pr = rowPrs[0] ?? null;
  const placeOf = (entry: (typeof rowPrs)[number]) => linkPrs.find((place) => place.pr === entry);
  const prAction = actionFor(rowPrs, (entry) => placeOf(entry)?.projectId);
  const prCwd = pr ? (prPath ?? placeOf(pr)?.cwd) : undefined;
  const prChoices = useRenderValues<PrChoice[]>(
    rowPrs.map((entry) => {
      const place = prPath ? undefined : placeOf(entry);
      const { number, title, state } = entry;
      const { tone, icon } = pullRequestPresentation(entry);
      return {
        number,
        title,
        state,
        look: { tone, icon },
        ...(place ? { cwd: place.cwd, projectPath: place.projectPath, ...(place.project ? { project: place.project } : {}) } : {}),
      };
    }),
  );
  const prDetail = usePrDetail(session.client, prCwd, pr?.number ?? Number.NaN, pr?.state === "OPEN");
  const prOpenThreads = pr && prDetail.pr?.state === "OPEN" && prDetail.pr.number === pr.number ? openThreads(prDetail.pr).length : 0;
  return { prPath, prAction, rowPrs, pr, placeOf, prCwd, prChoices, prOpenThreads };
}

function actionFor(prs: PullRequest[], projectOf: (pr: PullRequest) => string | undefined) {
  const action = pullRequestAction(prs);
  if (!action) return null;
  const context = pullRequestActionContext({ action: action.blocker, pr: action.pr.number, url: action.pr.url });
  return context ? { ...action, request: { ...context, projectId: projectOf(action.pr) } } : null;
}

export function openSavedPr(url: string | undefined, setError: (message: string) => void) {
  setError("");
  if (url) void Linking.openURL(url).catch(() => setError("Couldn’t open the pull request."));
  else setError("Reconnect to open this pull request.");
  return true;
}
