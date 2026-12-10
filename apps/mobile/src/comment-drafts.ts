import { useEffect, useState } from "react";
import type { DesignComment } from "@milagre/shared/artifact";
import type { Attachment } from "./attachments";
import { designFeedback } from "./design-comment-images";
import type { useCommentThreads } from "./comment-threads";

export type DraftNote = DesignComment & { key: string; photos?: Attachment[] };
/** The comment open in its pill: a new draft, a draft being edited, or a sent comment's thread. */
export type CommentFocus = { key: string; kind: "new" | "edit" | "read" };

const unsent = new Map<string, DraftNote[]>();

export const isWritten = (note: { text: string; photos?: Attachment[] }) => !!note.text.trim() || !!note.photos?.length;

/**
 * A viewer's draft comments, kept per Chat and surface until they are sent, so leaving the viewer or comment mode loses
 * none: they never send on their own.
 */
export function useCommentDrafts(chatKey: string | null) {
  const [notes, setNotes] = useState<DraftNote[]>(() => (chatKey && unsent.get(chatKey)) || []);
  const [focus, setFocus] = useState<CommentFocus | null>(null);
  useEffect(() => {
    if (!chatKey) return;
    const written = notes.filter(isWritten);
    if (written.length) unsent.set(chatKey, written);
    else unsent.delete(chatKey);
  }, [chatKey, notes]);
  const written = notes.filter(isWritten);
  return {
    notes,
    setNotes,
    focus,
    setFocus,
    written,
    add(note: DraftNote) {
      setNotes((current) => [...current.filter(isWritten), note]);
      setFocus({ key: note.key, kind: "new" });
    },
    patch(key: string, change: Partial<DraftNote>) {
      setNotes((current) => current.map((note) => (note.key === key ? { ...note, ...change } : note)));
    },
    /** Closes the open pill; a draft left empty goes. */
    keep() {
      if (!focus) return;
      const { key } = focus;
      setNotes((current) => current.filter((note) => note.key !== key || isWritten(note)));
      setFocus(null);
    },
    discard(key: string) {
      setNotes((current) => current.filter((note) => note.key !== key));
      setFocus(null);
    },
    /** Every written draft in one message to the Chat; returns how many went. */
    send(threads: ReturnType<typeof useCommentThreads>, kind: "designs" | "artifacts") {
      if (!written.length) return 0;
      const { comments, message } = designFeedback(written, null, kind);
      threads.post(comments, message);
      const gone = new Set(written.map((note) => note.key));
      setNotes((current) => current.filter((note) => !gone.has(note.key)));
      setFocus(null);
      return comments.length;
    },
  };
}

export type CommentDrafts = ReturnType<typeof useCommentDrafts>;
