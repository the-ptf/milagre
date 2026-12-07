import type { Dispatch, SetStateAction } from "react";
import { Pressable, StyleSheet } from "react-native";
import type { DesignComment } from "@milagre/shared/artifact";
import type { Attachment } from "./attachments";
import { CommentHint, CommentSheet } from "./comment-sheet";
import type { useCommentThreads } from "./comment-threads";

export type PageNote = DesignComment & { key: string; photos?: Attachment[] };
export type PageComposer = { key: string; kind: "new" | "edit" | "read" };

/** Over the Artifact page: the hint while comment mode waits for a tap, then the open comment's floating sheet. */
export function PageCommentOverlay({
  commenting,
  composer,
  notes,
  threads,
  onNotes,
  onComposer,
  onSendNote,
  onClose,
}: {
  commenting: boolean;
  composer: PageComposer | null;
  notes: PageNote[];
  threads: ReturnType<typeof useCommentThreads>;
  onNotes: Dispatch<SetStateAction<PageNote[]>>;
  onComposer: (composer: PageComposer | null) => void;
  onSendNote: (key: string, text: string) => void;
  onClose: () => void;
}) {
  if (!composer) return commenting ? <CommentHint label="Drag across text to highlight, tap to pin" /> : null;
  const openNote = composer.kind !== "read" ? notes.find((note) => note.key === composer.key) : undefined;
  const openSent = composer.kind === "read" ? threads.sent.find((comment) => `sent:${comment.id}` === composer.key) : undefined;
  const patch = (change: Partial<PageNote>) => onNotes((current) => current.map((note) => (note.key === composer.key ? { ...note, ...change } : note)));
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel="Close the comment" style={StyleSheet.absoluteFill} onPress={onClose} />
      {(openNote || openSent) && (
        <CommentSheet
          key={composer.key}
          comment={openSent}
          draft={openNote}
          onDraft={(text) => patch({ text })}
          onPhotos={(photos) => patch({ photos })}
          onSend={(text) => (openSent ? threads.reply(openSent, text, "artifacts") : onSendNote(composer.key, text))}
          onResolve={(resolved) => openSent && threads.resolve(openSent, resolved)}
          onEdit={(text) => openSent && threads.edit(openSent, text)}
          onDelete={() => {
            if (openSent) threads.remove(openSent);
            onComposer(null);
          }}
          onClose={onClose}
        />
      )}
    </>
  );
}
