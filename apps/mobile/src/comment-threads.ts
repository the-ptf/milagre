import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { commentReplyMessage, type ArtifactComment, type CommentReply, type DesignComment } from "@milagre/shared/artifact";
import { postDesignMessage, sendDesignMessageNow, type DesignMessage } from "./design-outbox";

/** What a comment's thread shows under its text: its replies, or the note a comment resolved before replies existed carries. */
export function threadReplies(comment: Pick<ArtifactComment, "replies" | "resolved">): CommentReply[] {
  if (comment.replies) return comment.replies.filter((reply) => reply.text.trim());
  return comment.resolved?.note.trim() ? [{ from: "agent", text: comment.resolved.note, at: comment.resolved.at }] : [];
}

type Source = { call<T = unknown>(method: string, args: unknown[]): Promise<T> };
export type ThreadComment = ArtifactComment & { pending?: boolean };

/**
 * A viewer's comments as the host keeps them, plus what this viewer sent that the host has not stored yet: a comment
 * posted to the Chat shows as sent at once, and a reply joins its thread before the agent's turn takes it.
 */
export function useCommentThreads(
  source: Source | null,
  hostId: string | undefined,
  chatId: string | undefined,
  [stored, setSent]: [ArtifactComment[], Dispatch<SetStateAction<ArtifactComment[]>>],
) {
  const [posting, setPosting] = useState<ThreadComment[]>([]);
  const [replying, setReplying] = useState<Record<string, CommentReply[]>>({});
  const chatKey = hostId && chatId ? `${hostId}|${chatId}` : null;

  const reload = useCallback(
    () =>
      source && chatId
        ? source
            .call<ArtifactComment[]>("artifact:comments", [{ chatId }])
            .then((all) => (Array.isArray(all) ? setSent(all) : undefined))
            .catch(() => {})
        : Promise.resolve(),
    [source, chatId, setSent],
  );
  const host = (method: string, body: Record<string, unknown>) => {
    if (!source || !chatId) return;
    void source
      .call(method, [{ chatId, ...body }])
      .then(reload)
      .catch(() => void reload());
  };
  const change = (id: string, patch: (comment: ArtifactComment) => ArtifactComment | null) =>
    setSent((current) => current.flatMap((comment) => (comment.id === id ? (patch(comment) ?? []) : [comment])));

  const sent = useMemo<ThreadComment[]>(() => {
    const known = new Set(stored.map((comment) => comment.id));
    return [
      ...stored
        .flatMap((comment) => (comment.deletedAt ? [] : [comment]))
        .map((comment) => (replying[comment.id] ? { ...comment, replies: [...threadReplies(comment), ...replying[comment.id]!] } : comment)),
      ...posting.filter((comment) => !known.has(comment.id)),
    ];
  }, [stored, posting, replying]);

  const post = (comments: DesignComment[], message: Omit<DesignMessage, "onSent">) => {
    if (!chatKey || !source || !chatId) return;
    const now = Date.now();
    const shown = comments.flatMap((comment) => (comment.id ? [{ ...comment, id: comment.id, createdAt: now, pending: true }] : []));
    const ids = new Set(shown.map((comment) => comment.id));
    setPosting((current) => [...current, ...shown]);
    postDesignMessage(chatKey, {
      ...message,
      onSent: () => {
        if (!comments.length) return;
        void source
          .call("artifact:add-comments", [{ chatId, comments }])
          .then(reload)
          .catch(() => {})
          .finally(() => setPosting((current) => current.filter((comment) => !ids.has(comment.id))));
      },
    });
    sendDesignMessageNow(chatKey);
  };

  const reply = (comment: ArtifactComment, text: string, kind: DesignMessage["kind"]) => {
    const said = text.trim();
    if (!chatKey || !said || !source || !chatId) return;
    const entry: CommentReply = { from: "user", text: said, at: Date.now() };
    setReplying((current) => ({ ...current, [comment.id]: [...(current[comment.id] ?? []), entry] }));
    const done = () =>
      setReplying((current) => {
        const rest = (current[comment.id] ?? []).filter((item) => item !== entry);
        const next = { ...current };
        if (rest.length) next[comment.id] = rest;
        else delete next[comment.id];
        return next;
      });
    postDesignMessage(chatKey, {
      kind,
      text: commentReplyMessage(comment, said),
      onSent: () => {
        void source
          .call("artifact:reply-comment", [{ chatId, id: comment.id, text: said }])
          .then(reload)
          .catch(() => {})
          .finally(done);
      },
    });
    sendDesignMessageNow(chatKey);
  };

  const resolve = (comment: ArtifactComment, resolved: boolean) => {
    change(comment.id, ({ resolved: _was, ...rest }) => (resolved ? { ...rest, resolved: { note: "", at: Date.now(), by: "user" } } : rest));
    host("artifact:update-comment", { id: comment.id, resolved });
  };
  const edit = (comment: ArtifactComment, text: string) => {
    change(comment.id, (current) => ({ ...current, text, editedAt: Date.now() }));
    host("artifact:update-comment", { id: comment.id, text });
  };
  const remove = (comment: ArtifactComment) => {
    change(comment.id, () => null);
    host("artifact:delete-comment", { id: comment.id });
  };

  return { sent, post, reply, resolve, edit, remove };
}
