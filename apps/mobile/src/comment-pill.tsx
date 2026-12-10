import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type TextInputInstance } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { ArrowUp02Icon, CheckmarkCircle02Icon, Delete02Icon, Image01Icon, MoreHorizontalIcon, Tick02Icon, Undo02Icon } from "./icon-data";
import { activityAgo } from "@milagre/shared/chat-row";
import type { ArtifactComment } from "@milagre/shared/artifact";
import { threadReplies } from "./comment-threads";
import { useCommentSendKey, useOnScreenReturn, useReturnKey } from "./hardware-keys";
import { Icon, type IconData } from "./icons";
import { useTheme } from "./theme";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Field, IconButton, InlineError, PullDown, tap } from "./ui";
import { CommentImageStrip, useCommentPaste } from "./comment-images";
import { useImagePaste } from "./use-image-paste";
import { pickAttachments } from "./attachment-picker";
import type { Attachment } from "./attachments";

/** A comment pin's size: the pin's point is its top-left corner. */
export const PIN_SIZE = 24;
const EDGE = 8;
const MAX_WIDTH = 340;
const ROUND = 30;
const MAX_PHOTOS = 4;
const NO_PHOTOS: Attachment[] = [];

/** Where a pill opens, in its viewer's points: under the pin at x, y, or under an area or highlight ending at `bottom`. */
export type PillAnchor = { x: number; y: number; bottom?: number | null };
type Room = { width: number; height: number };

const THREAD_MENU = [
  {
    items: [
      { id: "edit", title: "Edit", systemImage: "pencil" },
      { id: "delete", title: "Delete thread", systemImage: "trash", destructive: true },
    ],
  },
];

/**
 * The surface every comment pill sits on, anchored just under its pin or area and kept inside the viewer and above the
 * keyboard: when there is no room below, it goes above the pin. `onCovered` hears how far the content would have to
 * move up to show the pin and the pill above the keyboard.
 */
function PillFrame({
  at,
  room,
  label,
  onEscape,
  onCovered,
  children,
}: {
  at: PillAnchor;
  room: Room;
  label: string;
  onEscape: () => void;
  onCovered?: (by: number) => void;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const window = useWindowDimensions();
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const surface = useRef<ComponentRef<typeof View>>(null);
  const [height, setHeight] = useState(56);
  const [origin, setOrigin] = useState(0);
  const width = Math.max(160, Math.min(MAX_WIDTH, room.width - 2 * EDGE));
  const left = Math.max(EDGE, Math.min(at.x - PIN_SIZE / 2, room.width - width - EDGE));
  const available = Math.min(room.height, window.height - keyboard - origin);
  const below = (at.bottom ?? at.y + PIN_SIZE) + EDGE;
  const above = at.y - height - EDGE;
  const fits = below + height + EDGE <= available;
  const top = fits ? below : above >= EDGE ? above : Math.max(EDGE, available - height - EDGE);
  useEffect(() => {
    const frame = requestAnimationFrame(() => surface.current?.measureInWindow((_x, y) => setOrigin(y - top)));
    return () => cancelAnimationFrame(frame);
  }, [keyboard, room.height, room.width, top]);
  const covered = useRef(false);
  useEffect(() => {
    if (!keyboard || fits || covered.current || !onCovered) return;
    covered.current = true;
    onCovered(below + height + EDGE - available);
  }, [keyboard, fits, below, height, available, onCovered]);
  return (
    <View
      ref={surface}
      accessibilityViewIsModal
      accessibilityLabel={label}
      onAccessibilityEscape={onEscape}
      onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
      style={{
        position: "absolute",
        left,
        top,
        width,
        paddingVertical: space.sm,
        paddingLeft: space.lg,
        paddingRight: space.sm,
        gap: space.sm,
        borderRadius: radius.composer,
        borderCurve: "continuous",
        backgroundColor: colors.surface,
        boxShadow: colors.shadowRaised,
      }}
    >
      {children}
    </View>
  );
}

function RoundButton({ label, icon, ready, onPress }: { label: string; icon: IconData; ready: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={(44 - ROUND) / 2}
      onPress={() => {
        tap();
        onPress();
      }}
      style={{
        width: ROUND,
        height: ROUND,
        borderRadius: radius.full,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: ready ? colors.ink : colors.field,
      }}
    >
      <Icon icon={icon} size={16} color={ready ? colors.onInk : colors.ink4} />
    </Pressable>
  );
}

/**
 * A draft's pill: its text, a photo button (Designs and Artifact pages, which take images) or Delete when it is an
 * existing draft, and the check that keeps it. Return keeps it too. Drafts wait until the comment bar's Send.
 */
export function DraftPill({
  at,
  room,
  number,
  text: initial,
  photos = NO_PHOTOS,
  editing,
  onText,
  onPhotos,
  onKeep,
  onDelete,
  onCovered,
}: {
  at: PillAnchor;
  room: Room;
  number: number;
  text: string;
  photos?: Attachment[];
  editing: boolean;
  onText: (text: string) => void;
  onPhotos?: (photos: Attachment[]) => void;
  onKeep: () => void;
  onDelete?: () => void;
  onCovered?: (by: number) => void;
}) {
  const input = useRef<TextInputInstance>(null);
  const [text, setText] = useState(initial);
  const [focused, setFocused] = useState(false);
  const [pickError, setPickError] = useState("");
  const pasted = useCommentPaste(photos, onPhotos);
  const paste = useImagePaste(pasted.onPaste && ((image) => void pasted.onPaste?.(image)), input);
  const enter = useReturnKey(input, onKeep);
  const onScreen = useOnScreenReturn(onKeep);
  useCommentSendKey(focused, onKeep);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!input.current?.isFocused()) input.current?.focus();
    }, 350);
    return () => clearTimeout(timer);
  }, []);
  const ready = !!text.trim() || photos.length > 0;
  const addPhotos = () => {
    if (!onPhotos) return;
    if (photos.length >= MAX_PHOTOS) return setPickError(`A comment takes up to ${MAX_PHOTOS} images.`);
    void pickAttachments("photos")
      .then((picked) => {
        const images = picked.filter((item) => !!item.image && !item.video);
        setPickError("");
        if (images.length) onPhotos([...photos, ...images].slice(0, MAX_PHOTOS));
      })
      .catch((failure: unknown) => setPickError(failure instanceof Error ? failure.message : "Could not add the photo."));
  };
  return (
    <PillFrame at={at} room={room} label={`Comment ${number}`} onEscape={onKeep} onCovered={onCovered}>
      {onPhotos && <CommentImageStrip photos={photos} onRemove={(id) => onPhotos(photos.filter((photo) => photo.id !== id))} />}
      <InlineError message={pasted.error || pickError} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
        <Field
          ref={input}
          label={`Comment ${number}`}
          hideLabel
          bare
          autoFocus
          autoCapitalize="sentences"
          autoCorrect
          multiline
          defaultValue={initial}
          placeholder="Add a comment"
          containerStyle={{ flex: 1 }}
          returnKeyType="done"
          submitBehavior="submit"
          onSubmitEditing={onKeep}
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
            onText(value);
          }}
          style={{ paddingHorizontal: 0, paddingVertical: space.xs, fontSize: type.body, maxHeight: 120 }}
        />
        {editing && onDelete ? (
          <IconButton label="Delete comment" icon={Delete02Icon} size={32} tone="ink3" onPress={onDelete} />
        ) : onPhotos ? (
          <IconButton label="Add a photo" icon={Image01Icon} size={32} tone="ink3" onPress={addPhotos} />
        ) : null}
        <RoundButton label="Keep comment" icon={Tick02Icon} ready={ready} onPress={onKeep} />
      </View>
    </PillFrame>
  );
}

/**
 * A sent comment's pill: its text, the agent's replies on an ink-4 rule (yours on a stronger one), resolve, edit and
 * delete, and a field that replies. A comment still on its way has no actions yet.
 */
export function ThreadPill({
  at,
  room,
  comment,
  onReply,
  onResolve,
  onEdit,
  onDelete,
  onClose,
}: {
  at: PillAnchor;
  room: Room;
  comment: ArtifactComment & { pending?: boolean };
  onReply: (text: string) => void;
  onResolve: (resolved: boolean) => void;
  onEdit: (text: string) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const [now] = useState(() => Date.now());
  const [editing, setEditing] = useState<string | null>(null);
  const resolved = comment.resolved !== undefined;
  const saveEdit = () => {
    const text = editing?.trim();
    if (text && text !== comment.text) onEdit(text);
    setEditing(null);
  };
  const replies = threadReplies(comment);
  return (
    <PillFrame at={at} room={room} label="Comment thread" onEscape={() => (editing === null ? onClose() : setEditing(null))}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "baseline", gap: space.sm }}>
          <Text style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>You</Text>
          <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
            {comment.pending ? "Sending…" : activityAgo(comment.createdAt, now)}
          </Text>
        </View>
        {!comment.pending && (
          <IconButton
            label={resolved ? "Reopen" : "Resolve"}
            icon={resolved ? Undo02Icon : Tick02Icon}
            size={32}
            tone={resolved ? "green" : "ink3"}
            onPress={() => onResolve(!resolved)}
          />
        )}
        {!comment.pending && (
          <PullDown
            label="Comment actions"
            sections={THREAD_MENU}
            onSelect={(id) => {
              if (id === "edit") setEditing(comment.text);
              else if (id === "delete") onDelete();
            }}
          >
            <View
              accessible
              accessibilityRole="button"
              accessibilityLabel="Comment actions"
              style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}
            >
              <Icon icon={MoreHorizontalIcon} tone="ink3" size={16} />
            </View>
          </PullDown>
        )}
      </View>
      <ScrollView style={{ flexGrow: 0, maxHeight: 220 }} contentContainerStyle={{ gap: space.md }} keyboardShouldPersistTaps="handled">
        {editing === null ? (
          <Text selectable style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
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
      {editing === null && !comment.pending && <ReplyField key={comment.id} onSend={onReply} />}
    </PillFrame>
  );
}

/** A sent Browser comment's pill: what it says, and whether the agent resolved it. */
export function PageCommentPill({
  at,
  room,
  text,
  resolved,
  onClose,
}: {
  at: PillAnchor;
  room: Room;
  text: string;
  resolved?: { note: string };
  onClose: () => void;
}) {
  const { colors } = useTheme();
  return (
    <PillFrame at={at} room={room} label="Sent comment" onEscape={onClose}>
      <Text selectable style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, paddingVertical: space.xs }}>
        {text}
      </Text>
      {resolved ? (
        <View style={{ flexDirection: "row", gap: space.xs, alignItems: "flex-start", paddingBottom: space.xs }}>
          <Icon icon={CheckmarkCircle02Icon} tone="green" size={16} />
          <Text selectable style={{ flex: 1, color: colors.greenInk, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
            {resolved.note || "Resolved"}
          </Text>
        </View>
      ) : (
        <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1, paddingBottom: space.xs }}>
          Sent · waiting for the agent
        </Text>
      )}
    </PillFrame>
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

function ReplyField({ onSend }: { onSend: (text: string) => void }) {
  const { colors } = useTheme();
  const input = useRef<TextInputInstance>(null);
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const ready = !!text.trim();
  const send = () => {
    if (!ready) return;
    onSend(text.trim());
    setText("");
    input.current?.clear();
  };
  const enter = useReturnKey(input, send);
  const onScreen = useOnScreenReturn(send);
  useCommentSendKey(focused, send);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.xs,
        paddingTop: space.sm,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.line,
      }}
    >
      <Field
        ref={input}
        label="Reply"
        hideLabel
        bare
        autoCapitalize="sentences"
        autoCorrect
        multiline
        placeholder="Reply"
        containerStyle={{ flex: 1 }}
        onLayout={enter.attach}
        onFocus={() => {
          setFocused(true);
          enter.attach();
        }}
        onBlur={() => setFocused(false)}
        {...onScreen}
        onChangeText={setText}
        style={{ paddingHorizontal: 0, paddingVertical: space.xs, fontSize: type.body, maxHeight: 120 }}
      />
      <RoundButton label="Send reply" icon={ArrowUp02Icon} ready={ready} onPress={send} />
    </View>
  );
}
