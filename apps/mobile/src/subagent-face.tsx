import { Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import type { ModelProvider, Subagent } from "@milagre/shared/model";
import { subagentIdentity, subagentState, type SubagentIdentity } from "@milagre/shared/subagent-identity";
import { ProviderLogo, SpinnerRing } from "./icons";
import { useTheme } from "./theme";
import { radius } from "./design-tokens";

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
        style={{ color: original ? `hsl(${identity.hue}, 55%, 38%)` : colors.ink, fontSize: Math.round(size * 0.62), lineHeight: size, fontWeight: "600" }}
      >
        {identity.monogram}
      </Text>
    </View>
  );
}

/** The tile a subagent wears in the pill and its rows, with a corner mark for running, needs you, failed or done. */
export function SubagentFace({ agent, provider, size = 32, mark = true }: { agent: Subagent; provider?: ModelProvider; size?: number; mark?: boolean }) {
  const { colors } = useTheme();
  const identity = subagentIdentity(agent, provider);
  const state = subagentState(agent);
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
          borderColor: colors.surface,
          backgroundColor: colors.field,
        }}
      >
        <SubagentMark identity={identity} size={Math.round(size * 0.55)} />
      </View>
      {mark && (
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
      )}
    </View>
  );
}

/** Up to three faces of the subagents still at work, overlapping, for the pill. */
export function SubagentFaces({ agents, provider }: { agents: Subagent[]; provider?: ModelProvider }) {
  const shown = agents.filter((agent) => subagentState(agent) !== "done").slice(0, 3);
  if (!shown.length) return null;
  return (
    <View style={{ flexDirection: "row", marginLeft: -4 }}>
      {shown.map((agent, index) => (
        <View key={agent.id} style={index ? { marginLeft: -6 } : undefined}>
          <SubagentFace agent={agent} provider={provider} size={20} mark={false} />
        </View>
      ))}
    </View>
  );
}
