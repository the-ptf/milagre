import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { ArrowUp01Icon, AudioWave01Icon } from "@hugeicons/core-free-icons";
import { discardPastedImage } from "./attachment-picker";
import type { Client } from "./client";
import { ComposerGlass } from "./composer-glass";
import { radius, space } from "./design-tokens";
import { Icon } from "./icons";
import { useTheme } from "./theme";
import { OrchestratorAttachButton, OrchestratorImageStrip, useOrchestratorImages, type OrchestratorImage } from "./orchestrator-images";
import { PromptField } from "./prompt-field";
import { ReplyBar, type ReplyDraft } from "./orchestrator-reply";
import { IconButton, InlineError, pressStyle } from "./ui";

const ROUND = { width: 40, height: 40, borderRadius: radius.full, alignItems: "center", justifyContent: "center" } as const;

/**
 * The conversation's composer, a pill like a chat app's: "+" for photos, the field growing as you type, the mic, and a
 * button in the bot's colour that talks instead of typing while the field is empty (dictation until voice calls come),
 * turning into send once there is something to send. What's asked of the owner and the message it replies to sit on top.
 */
export function OrchestratorPrompt({
  client,
  placeholder,
  bot,
  busy,
  top,
  reply,
  onClearReply,
  onSend,
}: {
  client: Client;
  placeholder: string;
  bot: { name: string; color: string };
  busy: boolean;
  top?: ReactNode;
  reply?: ReplyDraft | null;
  onClearReply?: () => void;
  onSend: (prompt: string, images: OrchestratorImage[]) => Promise<boolean>;
}) {
  const { colors } = useTheme();
  const [text, setText] = useState("");
  const attached = useOrchestratorImages();
  const empty = !text.trim() && !attached.items.length;
  const send = () => {
    if (empty || busy || attached.picking) return;
    const kept = attached.items;
    const typed = text;
    void onSend(text.trim(), attached.images()).then((sent) => {
      if (!sent) {
        attached.restore(kept);
        setText((current) => current || typed);
      }
      return sent;
    });
    setText("");
    attached.clear();
  };
  const above = top || (reply && onClearReply) || attached.items.length;
  return (
    <View style={{ borderRadius: radius.composer, borderCurve: "continuous", padding: space.sm, gap: space.xs, boxShadow: colors.shadowRaised }}>
      <ComposerGlass radius={radius.composer} />
      {above ? (
        <View style={{ paddingHorizontal: space.sm, paddingTop: space.xs, gap: space.xs }}>
          {top ? <View style={{ borderBottomWidth: 1, borderBottomColor: colors.line, paddingBottom: space.xs }}>{top}</View> : null}
          {reply && onClearReply ? <ReplyBar draft={reply} onClear={onClearReply} /> : null}
          <OrchestratorImageStrip items={attached.items} disabled={busy} onRemove={attached.remove} />
        </View>
      ) : null}
      <PromptField
        client={client}
        projectPath=""
        draft={text}
        onChangeText={setText}
        onSubmit={send}
        placeholder={placeholder}
        onImagePaste={(image) => {
          if (busy) discardPastedImage(image);
          else void attached.attach(image);
        }}
        renderControls={() => null}
        pill={{
          leading: <OrchestratorAttachButton round disabled={busy || attached.picking} onAttach={(kind) => void attached.attach(kind)} />,
          renderTrailing: (mic, dictate, dictating) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
              {dictating ? mic : <View style={[ROUND, { backgroundColor: colors.field, overflow: "hidden" }]}>{mic}</View>}
              {empty && !dictating && !busy ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Talk to ${bot.name}`}
                  onPress={dictate}
                  style={({ pressed }) => [ROUND, { backgroundColor: bot.color || colors.accent }, pressStyle({ pressed })]}
                >
                  <Icon icon={AudioWave01Icon} color={colors.onAccent} size={18} />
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
