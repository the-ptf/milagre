import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { ArrowUp01Icon, AudioWave01Icon } from "./icon-data";
import { ANGELO_COMMANDS, inkOnMascot } from "@milagre/shared/orchestrator";
import { warmWhileTyping } from "@milagre/shared/orchestrator-thread";
import { droppedImageMentions, mentionedProject, shiftImageMentions, type MentionComputer, type MentionProject } from "@milagre/shared/prompt-mentions";
import { discardPastedImage, type PastedImage } from "./attachment-picker";
import { appendImageMentions } from "./attachments";
import type { Client } from "./client";
import { ComposerGlass } from "./composer-glass";
import { radius, space } from "./design-tokens";
import { Icon } from "./icons";
import { useTheme } from "./theme";
import { OrchestratorVideoStrip, useOrchestratorImages, type OrchestratorImage, type OrchestratorVideoItem } from "./orchestrator-images";
import { PromptField } from "./prompt-field";
import { ReplyBar, type ReplyDraft } from "./orchestrator-reply";
import { IconButton, InlineError, pressStyle } from "./ui";
import { PhotoStrip, PhotoPicker } from "./photo-picker";

/** Taller than the pill's one row of buttons: the field wrapped, so the text takes its own row. */
const ONE_LINE = 48;

const drafts = new Map<string, string>();
const noMention = () => {};

const ROUND = { width: 40, height: 40, borderRadius: radius.full, alignItems: "center", justifyContent: "center" } as const;

/**
 * The conversation's composer, a pill like a chat app's: "+" for photos, the field growing as you type, the mic, and a
 * button in the bot's colour that talks instead of typing while the field is empty (dictation until voice calls come),
 * turning into send once there is something to send. What's asked of the owner and the message it replies to sit on top.
 */
export function OrchestratorPrompt({
  client,
  draftKey,
  projects,
  computers,
  placeholder,
  bot,
  busy,
  top,
  reply,
  onClearReply,
  onSend,
  onTalk,
}: {
  client: Client;
  /** Keeps the unsent text while you're away from Angelo, per computer. */
  draftKey: string;
  projects: readonly MentionProject[];
  computers: readonly MentionComputer[];
  placeholder: string;
  bot: { name: string; color: string };
  busy: boolean;
  top?: ReactNode;
  reply?: ReplyDraft | null;
  onClearReply?: () => void;
  onSend: (prompt: string, images: OrchestratorImage[], videos: OrchestratorVideoItem[]) => Promise<boolean>;
  /** Starts a voice call; without it the talk button dictates. */
  onTalk?: () => void;
}) {
  const { colors } = useTheme();
  const [text, setText] = useState(() => drafts.get(draftKey) ?? "");
  useEffect(() => {
    drafts.set(draftKey, text);
  }, [draftKey, text]);
  const project = mentionedProject(text, projects);
  const typing = useMemo(() => warmWhileTyping(() => void client.call("orchestrator:call:warm", [{ routerOnly: true }]).catch(() => {})), [client]);
  const [wrapAt, setWrapAt] = useState<number | null>(null);
  if (wrapAt !== null && text.length < wrapAt) setWrapAt(null);
  const stacked = wrapAt !== null;
  const attached = useOrchestratorImages(client);
  const empty = !text.trim() && !attached.items.length && !attached.videos.length;
  const attach = (source: Parameters<typeof attached.attach>[0]) =>
    void attached.attach(source).then((indices) => indices.length > 0 && setText((current) => appendImageMentions(current, indices[0]! - 1, indices.length)));
  const keepMentioned = (next: string) => {
    const photos = attached.current();
    const dropped = droppedImageMentions(text, next, photos.length);
    for (const index of dropped.removed) {
      const photo = photos[index - 1];
      if (photo) attached.remove(photo.id);
    }
    return dropped.text;
  };
  const removeImage = (id: string) => {
    const index = attached.current().findIndex((item) => item.id === id);
    attached.remove(id);
    if (index >= 0) setText((current) => shiftImageMentions(current, index + 1));
  };
  const send = () => {
    if (empty || busy || attached.picking) return;
    const kept = attached.items;
    const keptVideos = attached.videos;
    const typed = text;
    void onSend(text.trim(), attached.images(), keptVideos).then((sent) => {
      if (!sent) {
        attached.restore(kept, keptVideos);
        setText((current) => current || typed);
      }
      return sent;
    });
    setText("");
    attached.clear();
  };
  const above = top || (reply && onClearReply) || attached.items.length || attached.videos.length || attached.uploads.length;
  const corner = above || stacked ? radius.composer : radius.full;
  return (
    <View
      style={{
        borderRadius: corner,
        borderCurve: "continuous",
        paddingVertical: space.sm,
        paddingHorizontal: space.md,
        gap: space.xs,
        boxShadow: colors.shadowRaised,
      }}
    >
      <ComposerGlass radius={corner} />
      {above ? (
        <View style={{ paddingHorizontal: space.sm, paddingTop: space.xs, gap: space.xs }}>
          {top ? <View style={{ borderBottomWidth: 1, borderBottomColor: colors.line, paddingBottom: space.xs }}>{top}</View> : null}
          {reply && onClearReply ? <ReplyBar draft={reply} onClear={onClearReply} /> : null}
          <PhotoStrip
            photos={attached.items}
            disabled={busy}
            inset={-space.xs}
            style={{ gap: space.lg, paddingHorizontal: space.md, paddingVertical: space.xs }}
            onRemove={removeImage}
          />
          <OrchestratorVideoStrip videos={attached.videos} uploads={attached.uploads} disabled={busy} onRemove={attached.removeVideo} />
        </View>
      ) : null}
      <PromptField
        client={client}
        projectPath={project?.path ?? ""}
        onMention={project ? noMention : undefined}
        commands={ANGELO_COMMANDS}
        computers={computers}
        angelo={{ projects }}
        draft={text}
        images={attached.items.length}
        onChangeText={(edited) => {
          const next = keepMentioned(edited);
          setText(next);
          typing(next);
        }}
        onSubmit={send}
        placeholder={placeholder}
        onImagePaste={(image: PastedImage) => {
          if (busy) discardPastedImage(image);
          else attach(image);
        }}
        renderControls={() => null}
        pill={{
          stacked,
          onRowHeight: (height) => {
            if (!stacked && text && height > ONE_LINE) setWrapAt(text.length);
          },
          leading: <PhotoPicker label="Attach photos or videos" disabled={busy || attached.picking} onPick={attach} onRecord={() => attach("video")} />,
          renderTrailing: (mic, dictate, dictating) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
              {dictating ? mic : <View style={[ROUND, { backgroundColor: colors.field, overflow: "hidden" }]}>{mic}</View>}
              {empty && !dictating && !busy ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Talk to ${bot.name}`}
                  onPress={onTalk ?? dictate}
                  style={({ pressed }) => [ROUND, { backgroundColor: bot.color || colors.accent }, pressStyle({ pressed })]}
                >
                  <Icon icon={AudioWave01Icon} color={inkOnMascot(bot.color || colors.accent)} size={18} />
                </Pressable>
              ) : (
                <IconButton label="Send" icon={ArrowUp01Icon} filled size={40} loading={busy} disabled={empty || attached.picking} onPress={send} />
              )}
            </View>
          ),
        }}
      />
      {attached.error ? <InlineError message={attached.error} style={{ paddingHorizontal: space.md }} /> : null}
    </View>
  );
}
