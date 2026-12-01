import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { SvgXml } from "react-native-svg";
import { renderAvatarSvg, type AvatarMotion, type AvatarState, type AvatarStateDefinition } from "open-bot-avatar";
import { mascotDefinition } from "@milagre/shared/mascot-avatars";
import { MASCOT_COLORS } from "@milagre/shared/orchestrator";
import { useAnimationActive } from "./icons";
import { useMascotAvatar } from "./mascot-avatar";
import { useReducedMotion } from "./motion";
import { radius } from "./design-tokens";
import { useTheme } from "./theme";

export type MascotMood = AvatarMotion;
export type MascotGaze = { x: number; y: number } | null;

const FRAME_MS = 100;
/** A call's mascot turns in depth, which steps visibly at the idle rate. */
const STATE_FRAME_MS = 40;
const BLEND_SECONDS = 0.4;

type Shown = MascotMood | AvatarState | AvatarStateDefinition;

function blendFrom(shown: Shown) {
  return typeof shown === "string" && (shown === "idle" || shown === "thinking" || shown === "happy")
    ? shown
    : { state: shown as AvatarState | AvatarStateDefinition };
}

function useClock(running: boolean, frameMs: number) {
  const [time, setTime] = useState(0);
  const shown = useRef(0);
  useLayoutEffect(() => {
    shown.current = time;
  });
  useEffect(() => {
    if (!running) return;
    const start = Date.now() - shown.current * 1000;
    const timer = setInterval(() => setTime((Date.now() - start) / 1000), frameMs);
    return () => clearInterval(timer);
  }, [running, frameMs]);
  return time;
}

/**
 * The Orchestrator's mascot (Pebble unless the owner picked another avatar), drawn as a static SVG; `live` steps its idle motion and blinking a few times a second.
 * `state` overrides `mood` with a state of its own, such as a call's (see @milagre/shared/call-mascot).
 */
export function Mascot({
  size,
  color = MASCOT_COLORS[0],
  avatar,
  mood = "idle",
  state,
  gaze = null,
  live = false,
  onInk = false,
  label,
}: {
  size: number;
  color?: string;
  /** An id from MASCOT_AVATARS; the home Orchestrator's pick when left out. */
  avatar?: string;
  mood?: MascotMood;
  state?: AvatarState | AvatarStateDefinition;
  gaze?: MascotGaze;
  live?: boolean;
  /** Sits on an ink card (a toast), which is light in dark mode: the white mascot's disc shows there instead. */
  onInk?: boolean;
  label?: string;
}) {
  const reduced = useReducedMotion();
  const picked = useMascotAvatar();
  const definition = mascotDefinition(avatar ?? picked);
  const { colors, scheme } = useTheme();
  const backed = scheme === (onInk ? "dark" : "light") && color?.toLowerCase() === MASCOT_COLORS[0];
  const onScreen = useAnimationActive();
  const time = useClock(live && !reduced && onScreen, state ? STATE_FRAME_MS : FRAME_MS);
  const shown: Shown = state ?? mood;
  const key = typeof shown === "string" ? shown : shown.id;
  const [shift, setShift] = useState<{ key: string; at: number; from: Shown; current: Shown }>({ key, at: -BLEND_SECONDS, from: shown, current: shown });
  if (shift.key !== key) setShift({ key, at: time, from: shift.current, current: shown });
  const blend = reduced ? 1 : Math.min(1, (time - shift.at) / BLEND_SECONDS);
  const from = shift.from;
  const gx = gaze ? Math.round(gaze.x * 20) / 20 : null;
  const gy = gaze ? Math.round(gaze.y * 20) / 20 : null;
  const xml = useMemo(
    () =>
      renderAvatarSvg(definition, {
        color,
        size,
        ...(state ? { state, stateAge: time - shift.at } : { motion: mood }),
        time,
        reducedMotion: reduced,
        ...(gx !== null && gy !== null ? { gaze: { x: gx, y: gy } } : {}),
        ...(blend < 1 ? { motionBlend: { from: blendFrom(from), t: blend } } : {}),
      }).replace(/<title>[^<]*<\/title>/, ""),
    [definition, color, size, mood, state, shift.at, time, reduced, gx, gy, blend, from],
  );
  return (
    <View
      accessible={!!label}
      accessibilityRole={label ? "image" : undefined}
      accessibilityLabel={label}
      accessibilityElementsHidden={!label}
      importantForAccessibility={label ? "yes" : "no-hide-descendants"}
      style={{ width: size, height: size, ...(backed ? { borderRadius: radius.full, backgroundColor: onInk ? colors.onInk : colors.field } : null) }}
    >
      <SvgXml xml={xml} width={size} height={size} />
    </View>
  );
}
