import { Text } from "react-native";
import { router } from "expo-router";
import { Call02Icon } from "@hugeicons/core-free-icons";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { callLength } from "@milagre/shared/orchestrator-voice";
import { lineHeight, type } from "./design-tokens";
import { showBrief } from "./handoff-brief-store";
import { useTheme } from "./theme";
import { TranscriptDivider } from "./ui";

/** A finished voice call in the thread: one divider line, like a model switch, that opens the transcript in a sheet; `live` hides the call still going on. */
export function OrchestratorCallDivider({ messages, name, live }: { messages: readonly OrchestratorMessage[]; name: string; live: boolean }) {
  const { colors } = useTheme();
  const duration = callLength(messages);
  const caption = { color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 };
  const transcript = messages
    .filter((message) => message.text.trim() && message.role !== "event")
    .map((message) => `**${message.role === "user" ? "You" : name}**\n\n${message.text}`)
    .join("\n\n");
  if (live) return null;
  return (
    <TranscriptDivider
      label={`Call with ${name}, ${duration}`}
      icon={Call02Icon}
      hint="Opens what was said"
      onPress={() => {
        showBrief(transcript, `Call with ${name} · ${duration}`);
        router.push("/handoff-brief");
      }}
    >
      <Text style={caption}>Call with {name}</Text>
      <Text style={caption}>· {duration}</Text>
    </TranscriptDivider>
  );
}
