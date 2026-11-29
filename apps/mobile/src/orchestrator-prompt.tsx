import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { ArrowUp01Icon } from "@hugeicons/core-free-icons";
import { discardPastedImage } from "./attachment-picker";
import type { Client } from "./client";
import { ComposerGlass } from "./composer-glass";
import { radius, space } from "./design-tokens";
import { useTheme } from "./theme";
import { OrchestratorAttachButton, OrchestratorImageStrip, useOrchestratorImages, type OrchestratorImage } from "./orchestrator-images";
import { PromptField } from "./prompt-field";
import { ReplyBar, type ReplyDraft } from "./orchestrator-reply";
import { IconButton, InlineError } from "./ui";

/** The conversation's composer: what's asked of the owner on top, the message it replies to, then the one prompt, sent to `onSend`. */
export function OrchestratorPrompt({
  client,
  placeholder,
  busy,
  top,
  reply,
  onClearReply,
  onSend,
}: {
  client: Client;
  placeholder: string;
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
  return (
    <View
      style={{
        borderRadius: radius.composer,
        borderCurve: "continuous",
        paddingTop: space.md,
        paddingHorizontal: space.md,
        paddingBottom: space.sm,
        gap: space.xs,
        boxShadow: colors.shadowRaised,
      }}
    >
      <ComposerGlass radius={radius.composer} />
      {top ? <View style={{ borderBottomWidth: 1, borderBottomColor: colors.line, paddingBottom: space.xs }}>{top}</View> : null}
      {reply && onClearReply ? <ReplyBar draft={reply} onClear={onClearReply} /> : null}
      <OrchestratorImageStrip items={attached.items} disabled={busy} onRemove={attached.remove} />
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
        renderControls={(mic) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.xxs }}>
            <OrchestratorAttachButton disabled={busy || attached.picking} onAttach={(kind) => void attached.attach(kind)} />
            <View style={{ flex: 1 }} />
            {mic}
            <IconButton label="Send" icon={ArrowUp01Icon} filled size={36} loading={busy} disabled={empty || attached.picking} onPress={send} />
          </View>
        )}
      />
      {attached.error ? <InlineError message={attached.error} style={{ paddingHorizontal: space.md }} /> : null}
    </View>
  );
}
