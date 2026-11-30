import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useKeyboardState } from "react-native-keyboard-controller";
import { ArrowUp02Icon, Cancel01Icon, MoreHorizontalIcon, Tick02Icon, Undo02Icon } from "@hugeicons/core-free-icons";
import { activityAgo } from "@milagre/shared/chat-row";
import type { ArtifactComment } from "@milagre/shared/artifact";
import { threadReplies } from "./comment-threads";
import { useCommentSendKey, useOnScreenReturn, useReturnKey } from "./hardware-keys";
import { Icon } from "./icons";
import { useTheme } from "./theme";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Field, IconButton, InlineError, PullDown, tap } from "./ui";
import { CommentImageStrip, useCommentPaste } from "./comment-images";
import { useImagePaste } from "./use-image-paste";
import type { Attachment } from "./attachments";

const SEND = 30;

const THREAD_MENU = [
  {
    items: [
      { id: "edit", title: "Edit", systemImage: "pencil" },
      { id: "delete", title: "Delete thread", systemImage: "trash", destructive: true },
    ],
  },
];

/**
 * The one sheet a comment opens in, above the keyboard at the bottom of the viewer: a draft is its reply row alone; a
 * sent comment is its thread, with resolve, edit and delete, and a row that replies.
 */
export function CommentSheet({
  comment,
  draft,
  onDraft,
  onPhotos,
  onSend,
  onResolve,
  onEdit,
  onDelete,
  onClose,
}: {
  comment?: ArtifactComment & { pending?: boolean };
  draft?: { text: string; photos?: Attachment[] };
  onDraft?: (text: string) => void;
  onPhotos?: (photos: Attachment[]) => void;
  onSend: (text: string) => void;
  onResolve?: (resolved: boolean) => void;
  onEdit?: (text: string) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const [now] = useState(() => Date.now());
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const frame = useRef<ComponentRef<typeof View>>(null);
  const [below, setBelow] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const measure = useCallback(() => {
    frame.current?.measureInWindow((_x, y, _width, height) => setBelow(Math.max(0, window.height - y - height)));
  }, [window.height]);
  const lift = Math.max(0, (keyboard || insets.bottom) - below);
  const close = () => (editing === null ? onClose() : setEditing(null));
  const saveEdit = () => {
    const text = editing?.trim();
    if (text && text !== comment?.text) onEdit?.(text);
    setEditing(null);
  };
  const replies = comment ? threadReplies(comment) : [];
  return (
    <View ref={frame} pointerEvents="box-none" style={StyleSheet.absoluteFill} onLayout={measure}>
      <View
        accessibilityViewIsModal
        onAccessibilityEscape={close}
        style={{
          position: "absolute",
          left: space.md,
          right: space.md,
          bottom: lift + space.md,
          maxHeight: Math.max(160, window.height - keyboard - below - 120),
          padding: space.lg,
          gap: space.lg,
          borderRadius: radius.composer,
          borderCurve: "continuous",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.line,
          backgroundColor: colors.surface,
          boxShadow: colors.shadowRaised,
        }}
      >
        {comment && (
          <ThreadHeader
            comment={comment}
            now={now}
            onResolve={onResolve}
            onMenu={(id) => {
              if (id === "edit") setEditing(comment.text);
              else if (id === "delete") onDelete?.();
            }}
            onClose={close}
          />
        )}
        {comment && (
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: space.md }} keyboardShouldPersistTaps="handled">
            {editing === null ? (
              <Text selectable style={{ color: colors.ink, fontSize: type.body, lineHeight: lineHeight.body }}>
                {comment.text}
              </Text>
            ) : (
              <EditField value={editing} onChange={setEditing} onSave={saveEdit} />
            )}
            {replies.map((reply) => (
              <View key={`${reply.from}:${reply.at}`} style={{ flexDirection: "row", gap: space.md }}>
                <View style={{ width: 2, borderRadius: radius.full, backgroundColor: reply.from === "agent" ? colors.ink4 : colors.lineStrong }} />
                <Text selectable style={{ flex: 1, color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
                  {reply.text}
                </Text>
              </View>
            ))}
          </ScrollView>
        )}
        {editing === null && !comment?.pending && (
          <ReplyRow
            key={comment ? `reply:${comment.id}` : "draft"}
            placeholder={comment ? "Reply" : "Add a comment"}
            divided={!!comment}
            draft={comment ? undefined : draft}
            focus={!comment}
            onDraft={comment ? undefined : onDraft}
            onPhotos={comment ? undefined : onPhotos}
            onSend={onSend}
          />
        )}
      </View>
    </View>
  );
}

function ThreadHeader({
  comment,
  now,
  onResolve,
  onMenu,
  onClose,
}: {
  comment: ArtifactComment & { pending?: boolean };
  now: number;
  onResolve?: (resolved: boolean) => void;
  onMenu: (id: string) => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const resolved = comment.resolved !== undefined;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "baseline", gap: space.sm }}>
        <Text style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>You</Text>
        <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{activityAgo(comment.createdAt, now)}</Text>
      </View>
      {!comment.pending && onResolve && (
        <IconButton label={resolved ? "Reopen" : "Resolve"} icon={resolved ? Undo02Icon : Tick02Icon} tone="ink3" onPress={() => onResolve(!resolved)} />
      )}
      {!comment.pending && (
        <PullDown label="Comment actions" sections={THREAD_MENU} onSelect={onMenu}>
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel="Comment actions"
            style={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}
          >
            <Icon icon={MoreHorizontalIcon} tone="ink3" size={20} />
          </View>
        </PullDown>
      )}
      <IconButton label="Close" icon={Cancel01Icon} tone="ink3" onPress={onClose} />
    </View>
  );
}

function EditField({ value, onChange, onSave }: { value: string; onChange: (text: string) => void; onSave: () => void }) {
  const input = useRef<TextInputInstance>(null);
  const enter = useReturnKey(input, onSave);
  return (
    <Field
      ref={input}
      label="Edit the comment"
      hideLabel
      bare
      autoFocus
      autoCapitalize="sentences"
      autoCorrect
      multiline
      value={value}
      onChangeText={onChange}
      onLayout={enter.attach}
      onFocus={enter.attach}
      returnKeyType="done"
      submitBehavior="submit"
      onSubmitEditing={onSave}
      style={{ paddingHorizontal: 0, paddingVertical: 0, maxHeight: 160 }}
    />
  );
}

function ReplyRow({
  placeholder,
  divided,
  draft,
  focus,
  onDraft,
  onPhotos,
  onSend,
}: {
  placeholder: string;
  divided: boolean;
  draft?: { text: string; photos?: Attachment[] };
  focus: boolean;
  onDraft?: (text: string) => void;
  onPhotos?: (photos: Attachment[]) => void;
  onSend: (text: string) => void;
}) {
  const { colors } = useTheme();
  const input = useRef<TextInputInstance>(null);
  const [text, setText] = useState(draft?.text ?? "");
  const [focused, setFocused] = useState(false);
  const photos = draft?.photos ?? [];
  const pasted = useCommentPaste(photos, onPhotos);
  const paste = useImagePaste(pasted.onPaste && ((image) => void pasted.onPaste?.(image)), input);
  const ready = !!text.trim() || photos.length > 0;
  const send = () => {
    if (!ready) return;
    onSend(text.trim());
    setText("");
    input.current?.clear();
  };
  const enter = useReturnKey(input, send);
  const onScreen = useOnScreenReturn(send);
  useCommentSendKey(focused, send);
  useEffect(() => {
    if (!focus) return;
    const timer = setTimeout(() => {
      if (!input.current?.isFocused()) input.current?.focus();
    }, 350);
    return () => clearTimeout(timer);
  }, [focus]);
  return (
    <View style={{ gap: space.md }}>
      {onPhotos && <CommentImageStrip photos={photos} onRemove={(id) => onPhotos(photos.filter((photo) => photo.id !== id))} />}
      <InlineError message={pasted.error} />
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-end",
          gap: space.md,
          ...(divided ? { paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line } : {}),
        }}
      >
        <Field
          ref={input}
          label={placeholder}
          hideLabel
          bare
          autoFocus={focus}
          autoCapitalize="sentences"
          autoCorrect
          multiline
          defaultValue={draft?.text ?? ""}
          placeholder={placeholder}
          containerStyle={{ flex: 1 }}
          onLayout={() => {
            enter.attach();
            paste.onLayout();
          }}
          onFocus={() => {
            setFocused(true);
            enter.attach();
            paste.onFocus();
          }}
          onBlur={() => setFocused(false)}
          {...onScreen}
          onChangeText={(value) => {
            setText(value);
            onDraft?.(value);
          }}
          style={{ paddingHorizontal: 0, paddingVertical: space.xs, fontSize: type.body, maxHeight: 120 }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={placeholder === "Reply" ? "Send reply" : "Send comment"}
          accessibilityState={{ disabled: !ready }}
          disabled={!ready}
          onPress={() => {
            tap();
            send();
          }}
          style={{
            width: SEND,
            height: SEND,
            borderRadius: radius.full,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: ready ? colors.ink : colors.field,
          }}
        >
          <Icon icon={ArrowUp02Icon} size={16} color={ready ? colors.onInk : colors.ink4} />
        </Pressable>
      </View>
    </View>
  );
}

/** Under the viewer's header while comment mode is on: how a comment starts. */
export function CommentHint({ label = "Drag to mark an area, tap to pin" }: { label?: string }) {
  const { colors } = useTheme();
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: space.md, left: 0, right: 0, alignItems: "center" }}>
      <View
        style={{
          paddingHorizontal: space.lg,
          paddingVertical: space.sm,
          borderRadius: radius.full,
          backgroundColor: colors.surface,
          boxShadow: colors.shadowCard,
        }}
      >
        <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{label}</Text>
      </View>
    </View>
  );
}
