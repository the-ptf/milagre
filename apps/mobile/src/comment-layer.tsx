import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { ThreadComment, useCommentThreads } from "./comment-threads";
import type { CommentDrafts } from "./comment-drafts";
import { CommentBar, useSentToast } from "./comment-bar";
import { DraftPill, ThreadPill, type PillAnchor } from "./comment-pill";
import { space } from "./design-tokens";

/**
 * What a Designs or Artifact viewer draws over its page for comments: the open draft's or thread's pill at its pin,
 * the comment bar while commenting (`bar` otherwise), and the toast after a Send. A tap outside the pill keeps the draft.
 */
export function CommentLayer({
  drafts,
  threads,
  kind,
  anchor,
  commenting,
  hint,
  bottom,
  bar,
  onStop,
  onCovered,
}: {
  drafts: CommentDrafts;
  threads: ReturnType<typeof useCommentThreads>;
  kind: "designs" | "artifacts";
  anchor: PillAnchor | null;
  commenting: boolean;
  hint?: string;
  bottom: number;
  bar?: ReactNode;
  onStop: () => void;
  onCovered?: (by: number) => void;
}) {
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const toast = useSentToast();
  const { focus, notes } = drafts;
  const note = focus && focus.kind !== "read" ? notes.find((item) => item.key === focus.key) : undefined;
  const comment: ThreadComment | undefined = focus?.kind === "read" ? threads.sent.find((item) => `sent:${item.id}` === focus.key) : undefined;
  const number = note ? notes.indexOf(note) + 1 : 0;
  const shown =
    commenting && !focus ? (
      <CommentBar drafts={drafts.written.length} hint={hint} onSend={() => toast.show(drafts.send(threads, kind))} onClose={onStop} />
    ) : focus ? null : (
      bar
    );
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill} onLayout={(event) => setRoom(event.nativeEvent.layout)}>
      {focus && <Pressable accessibilityRole="button" accessibilityLabel="Close the comment" style={StyleSheet.absoluteFill} onPress={drafts.keep} />}
      {anchor && note && (
        <DraftPill
          key={note.key}
          at={anchor}
          room={room}
          number={number}
          text={note.text}
          photos={note.photos}
          editing={focus?.kind === "edit"}
          onText={(text) => drafts.patch(note.key, { text })}
          onPhotos={(photos) => drafts.patch(note.key, { photos })}
          onKeep={drafts.keep}
          onDelete={() => drafts.discard(note.key)}
          onCovered={onCovered}
        />
      )}
      {anchor && comment && (
        <ThreadPill
          key={comment.id}
          at={anchor}
          room={room}
          comment={comment}
          onReply={(text) => threads.reply(comment, text, kind)}
          onResolve={(resolved) => threads.resolve(comment, resolved)}
          onEdit={(text) => threads.edit(comment, text)}
          onDelete={() => {
            threads.remove(comment);
            drafts.setFocus(null);
          }}
          onClose={() => drafts.setFocus(null)}
        />
      )}
      {shown && (
        <View pointerEvents="box-none" style={{ position: "absolute", left: space.gutter, right: space.gutter, bottom, alignItems: "center" }}>
          {shown}
        </View>
      )}
      {toast.toast(bottom + 56)}
    </View>
  );
}
