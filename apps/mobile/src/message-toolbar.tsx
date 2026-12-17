import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { PencilEdit02Icon, Copy01Icon, GitForkIcon, Tick02Icon } from "./icon-data";
import * as Clipboard from "expo-clipboard";
import type { ChatMessage } from "@milagre/shared/model";
import type { AgentRun } from "@milagre/shared/agent-runs";
import { space } from "./design-tokens";
import { IconButton } from "./ui";
import { limitReply } from "@milagre/shared/usage-limit";

const buttonSize = 32;

export function MessageToolbar({
  text,
  message,
  run,
  onFork,
  onEdit,
  visible = true,
  align = "start",
}: {
  text?: string;
  message?: ChatMessage;
  run?: AgentRun;
  onFork?: (messageId: number) => void;
  onEdit?: () => void;
  visible?: boolean;
  align?: "start" | "end";
}) {
  const forkThis = !run && message && message.id > 0 && onFork ? () => onFork(message.id) : undefined;
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  if (run || (!text?.trim() && !forkThis) || limitReply(message).only) return null;
  if (!visible) return <View style={{ height: buttonSize }} />;
  async function copy() {
    await Clipboard.setStringAsync(text ?? "");
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  }
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, alignSelf: align === "end" ? "flex-end" : "flex-start" }}>
      {onEdit && <IconButton label="Edit message" icon={PencilEdit02Icon} tone="ink3" size={buttonSize} onPress={onEdit} />}
      {!!text?.trim() && (
        <IconButton
          label={copied ? "Copied message" : "Copy message"}
          icon={copied ? Tick02Icon : Copy01Icon}
          tone={copied ? "green" : "ink3"}
          size={buttonSize}
          onPress={() => void copy()}
        />
      )}
      {forkThis && <IconButton label="Fork Chat from here" icon={GitForkIcon} tone="ink3" size={buttonSize} onPress={forkThis} />}
    </View>
  );
}
