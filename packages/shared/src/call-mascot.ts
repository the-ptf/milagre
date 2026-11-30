import type { AvatarState, AvatarStateDefinition, Pose, StateContext } from "open-bot-avatar";

/** What the mascot shows in a voice call. Listening also covers the user talking: it leans in with their voice. */
export type CallMascotPhase = "setup" | "listening" | "thinking" | "speaking" | "muted";
export type CallMascot = Record<CallMascotPhase, AvatarState | AvatarStateDefinition>;
type Turn = [yaw: number, pitch: number, roll: number];

const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const smooth = (x: number) => x * x * (3 - 2 * x);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * Where the head points at time `t`: a new spot every `hold` seconds, reached with a quick eased turn of `reach`
 * seconds. Big turns that hold, then snap to the next place, are what make a flat one-colour shape read as 3D: the
 * eyes slide over the surface and the far one narrows.
 */
export function turnAt(t: number, hold: number, reach: number, seed: number, ranges: Turn): Turn {
  const step = Math.floor(t / hold);
  const into = smooth(Math.min(1, (t - step * hold) / reach));
  const at = (i: number): Turn => [(hash(i + seed) * 2 - 1) * ranges[0], (hash(i + seed + 57) * 2 - 1) * ranges[1], (hash(i + seed + 91) * 2 - 1) * ranges[2]];
  const from = at(step - 1);
  const to = at(step);
  return [0, 1, 2].map((i) => from[i]! + (to[i]! - from[i]!) * into) as Turn;
}

const NUMBERS = ["yaw", "pitch", "roll", "lift", "sx", "sy", "gazeX", "gazeY", "blink"] as const;

function mix(a: Pose, b: Pose, k: number): Pose {
  const pose = { ...a };
  for (const key of NUMBERS) pose[key] = a[key] + (b[key] - a[key]) * k;
  return pose;
}

function wandering({ t, wave, rest, live }: StateContext): Pose {
  const pose = rest(0.85);
  const [yaw, pitch, roll] = turnAt(t, 1.6, 0.32, 3, [0.55, 0.32, 14]);
  const squash = Math.exp(-(((t % 1.6) - 0.1) ** 2) / 0.004) * live;
  pose.yaw += yaw * live;
  pose.pitch += pitch * live;
  pose.roll = (roll + 3 * wave(2.7)) * live;
  pose.gazeX = yaw * 1.4 * live;
  pose.gazeY = pitch * 1.6 * live;
  pose.lift += -0.9 * (0.5 + 0.5 * wave(1.6));
  pose.sx = 1 + 0.06 * squash;
  pose.sy = 1 - 0.07 * squash;
  return pose;
}

function hearing({ t, wave, rest, live }: StateContext, voice: number): Pose {
  const pose = rest(1.1);
  const [yaw, , roll] = turnAt(t, 2.4, 0.4, 11, [0.18, 0, 8]);
  pose.yaw += yaw * live;
  pose.pitch += (0.1 - 0.22 * voice) * live;
  pose.roll = (roll + 2 * wave(2.7)) * live;
  pose.lift += (0.6 + 1.6 * voice) * live;
  pose.gazeX = yaw * live;
  pose.gazeY = -0.2;
  pose.blink = 0;
  pose.sx = 1 - 0.02 * voice * live;
  pose.sy = 1 + 0.03 * voice * live;
  return pose;
}

/**
 * The mascot's states for a call, as open-bot-avatar state definitions. `level` reads the live voice, 0 to 1: the
 * user's while listening, the mascot's own while it speaks. Each call gets its own set, since listening keeps the
 * smoothed voice between frames.
 */
export function callMascot(level: () => number): CallMascot {
  let heard = 0;
  let at = 0;
  const listening: AvatarStateDefinition = {
    id: "call-listening",
    pose(ctx) {
      const step = Math.min(0.2, Math.max(0, ctx.time - at));
      at = ctx.time;
      const target = clamp01((level() - 0.08) / 0.4);
      heard += (target - heard) * (1 - Math.exp(-(target > heard ? 14 : 3) * step));
      const leaning = smooth(clamp01(heard * 2.5));
      return mix(wandering(ctx), hearing(ctx, heard), leaning);
    },
  };
  const speaking: AvatarStateDefinition = {
    id: "call-speaking",
    pose({ t, wave, base, live }) {
      const voice = level() * live;
      const pose = { ...base };
      const [yaw, pitch, roll] = turnAt(t, 1.3, 0.28, 23, [0.25, 0.12, 10]);
      pose.yaw += 0.42 + yaw * live;
      pose.pitch += 0.24 + pitch * live - 0.16 * voice;
      pose.roll = roll * live + 8 * voice * Math.sin(t * 2.6);
      pose.lift = -1.8 * voice - 0.4 * wave(0.9);
      pose.sx = 1 + 0.06 * voice;
      pose.sy = 1 - 0.07 * voice;
      pose.gazeX = 0.85;
      pose.gazeY = -0.7;
      pose.eyes = { arc: 0, slit: 0.7 };
      pose.blink = live && t % 3.3 < 0.12 ? 1 : 0;
      return pose;
    },
  };
  const muted: AvatarStateDefinition = {
    id: "call-muted",
    pose({ t, wave, rest, live }) {
      const pose = rest(1.7);
      const [yaw] = turnAt(t, 3.2, 0.6, 41, [0.2, 0, 0]);
      pose.yaw += yaw * live;
      pose.pitch -= 0.38;
      pose.gazeX = yaw * live;
      pose.gazeY = 1;
      pose.squintL = 0.5;
      pose.squintR = 0.5;
      pose.lift += 1.2;
      pose.roll = 2 * wave(5.3);
      return pose;
    },
  };
  return { setup: "idle", listening, thinking: "thinking", speaking, muted };
}
