import assert from "node:assert/strict";
import { test } from "node:test";
import { computePose, type AvatarStateDefinition } from "open-bot-avatar";
import { callMascot, turnAt } from "./call-mascot.ts";

const RANGES: [number, number, number] = [0.5, 0.3, 10];
const near = (a: number[], b: number[]) => a.every((value, i) => Math.abs(value - b[i]!) < 1e-9);

test("turnAt holds each spot, then turns to the next within its reach", () => {
  const held = turnAt(1.5, 1.6, 0.32, 3, RANGES);
  assert.ok(near(turnAt(1.2, 1.6, 0.32, 3, RANGES), held));
  assert.ok(near(turnAt(1.6, 1.6, 0.32, 3, RANGES), held));
  const next = turnAt(1.6 + 0.32, 1.6, 0.32, 3, RANGES);
  assert.ok(!near(next, held));
  assert.ok(near(turnAt(3.1, 1.6, 0.32, 3, RANGES), next));
  for (const [value, range] of next.map((value, i) => [value, RANGES[i]!])) assert.ok(Math.abs(value!) <= range!);
});

function poseAt(state: AvatarStateDefinition, times: number[]) {
  let pose = computePose({ seed: 1, time: 0, state, reducedMotion: false });
  for (const time of times) pose = computePose({ seed: 1, time, state, reducedMotion: false });
  return pose;
}

test("listening leans in and looks at the user while they talk", () => {
  let level = 0;
  const quiet = callMascot(() => level).listening as AvatarStateDefinition;
  const talking = callMascot(() => level).listening as AvatarStateDefinition;
  const times = Array.from({ length: 30 }, (_, i) => 2 + i / 30);
  const still = poseAt(quiet, times);
  level = 0.8;
  const leaning = poseAt(talking, times);
  assert.equal(leaning.blink, 0);
  assert.ok(leaning.lift > still.lift);
});

test("speaking looks up to the side with narrowed eyes, and holds still under reduced motion", () => {
  const speaking = callMascot(() => 0.5).speaking as AvatarStateDefinition;
  const pose = computePose({ seed: 1, time: 4, state: speaking, reducedMotion: false });
  assert.ok(pose.eyes.slit > 0.5);
  assert.ok(pose.gazeY < 0);
  const a = computePose({ seed: 1, time: 1, state: speaking, reducedMotion: true });
  const b = computePose({ seed: 1, time: 7, state: speaking, reducedMotion: true });
  assert.equal(a.yaw, b.yaw);
});
