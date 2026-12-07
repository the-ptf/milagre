import { Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import type { AgentEntry, AgentKind } from "@milagre/shared/agents-pill";
import type { AgentSession, ModelProvider, Subagent } from "@milagre/shared/model";
import { subagentIdentity, subagentState, type SubagentIdentity } from "@milagre/shared/subagent-identity";
import { ProviderLogo, SpinnerRing } from "./icons";
import { useTheme } from "./theme";
import { radius, type } from "./design-tokens";

/** A subagent's provider logo, or its letter on its agent type's hue when nothing names a provider. */
export function SubagentMark({ identity, size }: { identity: SubagentIdentity; size: number }) {
  if (identity.provider) return <ProviderLogo provider={identity.provider} size={size} />;
  return <SubagentMonogram identity={identity} size={size} />;
}

function SubagentMonogram({ identity, size }: { identity: SubagentIdentity; size: number }) {
  const { colors, settings } = useTheme();
  const original = settings.providerIcons === "original";
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.25),
        borderCurve: "continuous",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: original ? `hsla(${identity.hue}, 65%, 50%, 0.16)` : colors.field,
      }}
    >
      <Text
        maxFontSizeMultiplier={1}
        style={{ color: original ? `hsl(${identity.hue}, 55%, 38%)` : colors.ink, fontSize: type.caption2, lineHeight: size, fontWeight: "600" }}
      >
        {identity.monogram}
      </Text>
    </View>
  );
}

type Mark = "running" | "needs" | "failed" | "done" | null;

const MARKS: Record<AgentKind, Mark> = {
  "needs-you": "needs",
  failed: "failed",
  working: "running",
  holding: null,
  queued: null,
  stopped: null,
  done: "done",
};

function CornerMark({ state }: { state: Mark }) {
  const { colors } = useTheme();
  if (!state) return null;
  return (
    <View
      style={{
        position: "absolute",
        right: -4,
        bottom: -4,
        width: 16,
        height: 16,
        borderRadius: radius.full,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.surface,
      }}
    >
      {state === "running" ? (
        <SpinnerRing size={12} stroke={1.5} />
      ) : (
        <View
          style={{
            width: 11,
            height: 11,
            borderRadius: radius.full,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: state === "needs" ? colors.orange : state === "failed" ? colors.red : colors.green,
          }}
        >
          {state === "done" && (
            <Svg width={8} height={8} viewBox="0 0 10 10">
              <Path d="M2 5.3l2 2 4-4.6" stroke={colors.onAccent} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          )}
        </View>
      )}
    </View>
  );
}

/**
 * The face a subagent wears in the Agents pill and its rows: round, an advisor's outlined, with a corner mark for running,
 * needs you, failed or done. In the collapsed pill, one that needs you wears an orange ring instead.
 */
export function SubagentFace({ agent, provider, size = 32, mark = true }: { agent: Subagent; provider?: ModelProvider; size?: number; mark?: boolean }) {
  const { colors } = useTheme();
  const identity = subagentIdentity(agent, provider);
  const state = subagentState(agent);
  const advisor = agent.source === "milagre-advisor";
  return (
    <View style={{ width: size, height: size }}>
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: radius.full,
          borderWidth: advisor ? 1.5 : 2,
          borderColor: !mark && state === "needs" ? colors.orange : advisor ? colors.lineStrong : colors.surface,
          backgroundColor: advisor ? colors.surface : colors.field,
        }}
      >
        <SubagentMark identity={identity} size={Math.round(size * 0.55)} />
      </View>
      {mark && <CornerMark state={state} />}
    </View>
  );
}

/** A Subchat's face: a rounded square with its provider's mark, so it never reads as a subagent. */
export function SubchatFace({ kind, provider, size = 32, mark = true }: { kind: AgentKind; provider?: ModelProvider; size?: number; mark?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={{ width: size, height: size }}>
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: Math.round(size * 0.29),
          borderCurve: "continuous",
          borderWidth: 2,
          borderColor: !mark && kind === "needs-you" ? colors.orange : colors.surface,
          backgroundColor: colors.field,
        }}
      >
        {provider && <ProviderLogo provider={provider} size={Math.round(size * 0.55)} />}
      </View>
      {mark && <CornerMark state={MARKS[kind]} />}
    </View>
  );
}

/** Up to three faces for the collapsed Agents pill, overlapping. */
export function AgentFaces({
  entries,
  provider,
  sessions,
}: {
  entries: readonly AgentEntry[];
  provider?: ModelProvider;
  sessions?: Record<number, AgentSession | undefined>;
}) {
  if (!entries.length) return null;
  return (
    <View style={{ flexDirection: "row", marginLeft: -4 }}>
      {entries.map((entry, index) => (
        <View key={entry.key} style={index ? { marginLeft: -6 } : undefined}>
          {entry.type === "subagent" ? (
            <SubagentFace agent={entry.agent} provider={provider} size={20} mark={false} />
          ) : (
            <SubchatFace kind={entry.kind} provider={sessions?.[Number(entry.key.slice(entry.key.lastIndexOf("#") + 1))]?.provider} size={20} mark={false} />
          )}
        </View>
      ))}
    </View>
  );
}
