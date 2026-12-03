import { useId, type ElementType } from "react";
import type { ModelProvider } from "./model.ts";
import { ANTIGRAVITY_LOGO, CLAUDE_LOGO, CODEX_LOGO, GROK_LOGO, KIRO_LOGO, OPENCODE_LOGO, PI_LOGO, providerLogoPath } from "./provider-logos.ts";

/** The SVG elements a platform draws with: DOM tag names on desktop, react-native-svg components on the phone. */
export type LogoSvg = Record<"Path" | "Defs" | "LinearGradient" | "Stop" | "Mask" | "Filter" | "FeGaussianBlur" | "G", ElementType>;

/** What goes inside a provider logo's 24 × 24 viewBox: its brand colors, or one flat shape in `color` when simplified. */
export function ProviderLogoMarks({ provider, simplified, color, svg }: { provider: ModelProvider; simplified: boolean; color: string; svg: LogoSvg }) {
  const id = `logo${useId().replace(/[^\w-]/g, "")}`;
  const { Path, Defs, LinearGradient, Stop, Mask, Filter, FeGaussianBlur, G } = svg;
  if (simplified) return <Path d={providerLogoPath(provider)} fill={color} fillRule="evenodd" clipRule="evenodd" />;
  return (
    <>
      {provider === "claude" && <Path d={CLAUDE_LOGO.d} fill={CLAUDE_LOGO.fill} />}
      {provider === "kiro" && <Path d={KIRO_LOGO.d} fill={KIRO_LOGO.fill} fillRule="evenodd" clipRule="evenodd" />}
      {provider === "grok" && <Path d={GROK_LOGO.d} fill={color} fillRule="evenodd" clipRule="evenodd" />}
      {provider === "opencode" && <Path d={OPENCODE_LOGO.d} fill={color} fillRule="evenodd" clipRule="evenodd" />}
      {provider === "pi" && <Path d={PI_LOGO.d} fill={color} />}
      {provider === "codex" && (
        <>
          <Defs>
            <LinearGradient id={`${id}-codex`} gradientUnits="userSpaceOnUse" x1="12" x2="12" y1="0" y2="24">
              {CODEX_LOGO.stops.map((stop) => (
                <Stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
              ))}
            </LinearGradient>
          </Defs>
          <Path d={CODEX_LOGO.d} fill={`url(#${id}-codex)`} fillRule="evenodd" clipRule="evenodd" />
        </>
      )}
      {provider === "antigravity" && (
        <>
          <Defs>
            <Mask id={`${id}-arch`} maskUnits="userSpaceOnUse" x="0" y="1" width="24" height="23">
              <Path d={ANTIGRAVITY_LOGO.d} fill="#fff" />
            </Mask>
            {ANTIGRAVITY_LOGO.blobs.map((blob) => (
              <Filter
                key={blob.id}
                id={`${id}-${blob.id}`}
                filterUnits="userSpaceOnUse"
                x={blob.region[0]}
                y={blob.region[1]}
                width={blob.region[2]}
                height={blob.region[3]}
              >
                <FeGaussianBlur stdDeviation={blob.blur} />
              </Filter>
            ))}
          </Defs>
          <G mask={`url(#${id}-arch)`}>
            {ANTIGRAVITY_LOGO.blobs.map((blob) => (
              <Path key={blob.id} d={blob.d} fill={blob.fill} filter={`url(#${id}-${blob.id})`} />
            ))}
          </G>
        </>
      )}
    </>
  );
}
