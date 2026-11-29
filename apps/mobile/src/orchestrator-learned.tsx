import { Pressable, Text, View } from "react-native";
import { BrainIcon, Cancel01Icon } from "@hugeicons/core-free-icons";
import type { OrchestratorLearned, OrchestratorMessage } from "@milagre/shared/orchestrator";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { Fold, FoldChip } from "./orchestrator-cheers";
import { useTheme } from "./theme";
import { pressStyle } from "./ui";

const VERB: Record<OrchestratorLearned["change"], string> = { add: "Remembered", update: "Updated", forget: "Forgot" };

/** One note the Orchestrator learned, with the Project it holds for and a way to take it back. */
function Lesson({
  entry,
  verb,
  projectName,
  onForget,
}: {
  entry: OrchestratorLearned;
  verb: string;
  projectName: (path: string) => string;
  onForget: () => void;
}) {
  const { colors } = useTheme();
  const text = { color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote } as const;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 32 }}>
      <Text numberOfLines={2} style={[text, { flexShrink: 1 }]}>
        <Text style={{ color: colors.ink3 }}>{`${verb} `}</Text>
        {entry.text}
      </Text>
      {entry.project ? (
        <Text
          numberOfLines={1}
          style={[
            text,
            {
              color: colors.ink3,
              fontSize: type.caption1,
              backgroundColor: colors.field,
              borderRadius: radius.full,
              paddingHorizontal: space.sm,
              overflow: "hidden",
            },
          ]}
        >
          {projectName(entry.project)}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={entry.change === "forget" ? `Keep ${entry.text}` : `Forget ${entry.text}`}
        hitSlop={10}
        onPress={onForget}
        style={({ pressed }) => [{ marginLeft: "auto", padding: space.xxs }, pressStyle({ pressed })]}
      >
        <Icon icon={Cancel01Icon} tone="ink3" size={14} />
      </Pressable>
    </View>
  );
}

/**
 * What the Orchestrator learned from the owner's message, folded like a turn's tool calls: "Remembered: …", or
 * "Remembered 3 things" opened to list each. The × on a note takes back just that one.
 */
export function LearnedLine({
  message,
  projectName,
  onForget,
}: {
  message: OrchestratorMessage;
  projectName: (path: string) => string;
  onForget: (noteId: string) => void;
}) {
  const [only] = message.learned;
  const lead = (
    <FoldChip>
      <Icon icon={BrainIcon} tone="ink2" size={12} />
    </FoldChip>
  );
  return (
    <View style={{ paddingHorizontal: space.xxs }}>
      {message.learned.length === 1 && only ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          {lead}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Lesson entry={only} verb={`${VERB[only.change]}:`} projectName={projectName} onForget={() => onForget(only.id)} />
          </View>
        </View>
      ) : (
        <Fold lead={lead} label={message.text}>
          {message.learned.map((entry) => (
            <View key={`${entry.change}-${entry.id}`} style={{ paddingLeft: space.xs }}>
              <Lesson entry={entry} verb={VERB[entry.change]} projectName={projectName} onForget={() => onForget(entry.id)} />
            </View>
          ))}
        </Fold>
      )}
    </View>
  );
}
