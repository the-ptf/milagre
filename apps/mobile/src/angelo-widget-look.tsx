import { useRef, useState } from "react";
import { PixelRatio, Platform, View } from "react-native";
import { SvgXml, type Svg } from "react-native-svg";
import { renderAvatarSvg } from "open-bot-avatar";
import { mascotDefinition } from "@milagre/shared/mascot-avatars";
import { inkOnMascot, MASCOT_COLORS, type OrchestratorSettings } from "@milagre/shared/orchestrator";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";
import { nativeWidgets } from "./widgets-native";

const SIZE = 96;
const PICTURE = Platform.OS === "android" ? PixelRatio.getPixelSizeForLayoutSize(SIZE) : SIZE;

function LookImage({ name, avatar, color, onWritten }: { name: string; avatar: string; color: string; onWritten: () => void }) {
  const svg = useRef<Svg>(null);
  const write = (image: string) => {
    const look = { name, color, ink: inkOnMascot(color), backed: color.toLowerCase() === MASCOT_COLORS[0], image };
    void nativeWidgets?.writeAngeloAsync(JSON.stringify(look)).then(onWritten, () => {});
  };
  const props = {
    ref: svg,
    width: SIZE,
    height: SIZE,
    xml: renderAvatarSvg(mascotDefinition(avatar), { color, size: SIZE, motion: "idle", time: 0, reducedMotion: true }),
  };
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={() => svg.current?.toDataURL(write, { width: PICTURE, height: PICTURE })}
      style={{ position: "absolute", width: SIZE, height: SIZE, opacity: 0 }}
    >
      <SvgXml {...props} />
    </View>
  );
}

const lookOf = ({ name, mascotAvatar, mascotColor }: OrchestratorSettings) => ({ name, avatar: mascotAvatar, color: mascotColor });

/** Gives the Call Angelo widget the owner's name for Angelo and its mascot, drawn off screen as a picture once per launch and after a change. */
export function AngeloWidgetLook() {
  const settings = useOrchestrator(useOrchestratorClient().client).snapshot?.settings;
  const [written, setWritten] = useState("");
  if (!nativeWidgets || !settings) return null;
  const look = lookOf(settings);
  const key = JSON.stringify(look);
  return key === written ? null : <LookImage key={key} {...look} onWritten={() => setWritten(key)} />;
}
