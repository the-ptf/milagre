import assert from "node:assert/strict";
import test from "node:test";
import {
  isSimulatorCommentImage,
  parseSimulatorComments,
  simulatorCaptureBox,
  simulatorCommentArea,
  simulatorCommentImageName,
  simulatorCommentsInOrder,
  simulatorCommentsMessage,
} from "./simulator-comments.mjs";

const phone = { width: 300, height: 600 };
const rounded = (area: { x: number; y: number; w: number; h: number }) =>
  Object.fromEntries(Object.entries(area).map(([key, value]) => [key, Math.round(value * 1e6) / 1e6]));

test("a click captures the same standard square wherever it lands, slid back inside the screen at the edges", () => {
  assert.deepEqual(rounded(simulatorCommentArea({ x: 0.5, y: 0.5 }, phone)), { x: 0.3, y: 0.4, w: 0.4, h: 0.2 });
  assert.deepEqual(rounded(simulatorCommentArea({ x: 0.02, y: 0.98 }, phone)), { x: 0, y: 0.8, w: 0.4, h: 0.2 });
  const big = simulatorCommentArea({ x: 0.5, y: 0.5 }, { width: 600, height: 1200 });
  assert.deepEqual(rounded(big), { x: 0.3, y: 0.4, w: 0.4, h: 0.2 }, "the square follows the screen, not the viewer's zoom");
  const sideways = simulatorCommentArea({ x: 0.9, y: 0.1 }, { width: 600, height: 300 });
  assert.deepEqual(rounded(sideways), { x: 0.8, y: 0, w: 0.2, h: 0.4 });
});

test("a drag captures exactly the box drawn, cut to the screen", () => {
  assert.deepEqual(simulatorCommentArea({ x: 0.1, y: 0.2 }, phone, { x: 0.1, y: 0.2, w: 0.5, h: 0.1 }), { x: 0.1, y: 0.2, w: 0.5, h: 0.1 });
  assert.deepEqual(rounded(simulatorCommentArea({ x: 0.8, y: 0.9 }, phone, { x: 0.8, y: 0.9, w: 0.5, h: 0.5 })), { x: 0.8, y: 0.9, w: 0.2, h: 0.1 });
});

test("the capture box uses the frame's own resolution, scales down past 1600 pixels and refuses an empty area", () => {
  const geometry = { width: 276, height: 552, rawWidth: 276 };
  assert.deepEqual(simulatorCaptureBox(geometry, { width: 1104, height: 2208 }, { x: 0.25, y: 0.5, w: 0.5, h: 0.25 }), {
    screenWidth: 1104,
    screenHeight: 2208,
    x: 276,
    y: 1104,
    width: 552,
    height: 552,
    scale: 1,
    outputWidth: 552,
    outputHeight: 552,
  });
  const whole = simulatorCaptureBox(geometry, { width: 1600, height: 3200 }, { x: 0, y: 0, w: 1, h: 1 });
  assert.equal(whole?.scale, 0.5);
  assert.deepEqual([whole?.outputWidth, whole?.outputHeight], [800, 1600]);
  const sideways = simulatorCaptureBox({ width: 552, height: 276, rawWidth: 276 }, { width: 1104, height: 2208 }, { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual([sideways?.screenWidth, sideways?.screenHeight], [2208, 1104], "a rotated frame is captured upright");
  assert.equal(simulatorCaptureBox(geometry, { width: 1104, height: 2208 }, { x: 0.5, y: 0.5, w: 0, h: 0.2 }), null);
  assert.equal(simulatorCaptureBox(null, { width: 1104, height: 2208 }, { x: 0, y: 0, w: 1, h: 1 }), null);
  assert.equal(simulatorCaptureBox(geometry, { width: 0, height: 0 }, { x: 0, y: 0, w: 1, h: 1 }), null);
});

test("the message gives each comment's place and capture, and reads back as a card", () => {
  const device = { name: 'iPhone "QA"', runtime: "iOS 26.0" };
  const body = simulatorCommentsMessage([
    {
      id: "a1b2c3d4",
      device,
      point: { x: 0.523, y: 0.4 },
      area: { x: 0.323, y: 0.3, w: 0.4, h: 0.2 },
      drawn: false,
      text: "Wrong color,\nuse the brand green.",
    },
    { id: "e5f6a7b8", device, point: { x: 0.1, y: 0.2 }, area: { x: 0.1, y: 0.2, w: 0.31, h: 0.18 }, drawn: true, text: "Too much padding" },
  ]);
  assert.equal(
    body,
    [
      `2 comments on the simulator "iPhone 'QA'" (iOS 26.0):`,
      "",
      "1. (comment a1b2c3d4) Tap at x 0.52, y 0.4",
      "   Comment: Wrong color,",
      "     use the brand green.",
      "   Capture: 0.4×0.2 of the screen at x 0.32, y 0.3, around the tap",
      "",
      "2. (comment e5f6a7b8) Area at x 0.1, y 0.2, 0.31×0.18 of the screen",
      "   Comment: Too much padding",
      "   Capture: the area drawn",
      "",
      "Coordinates are fractions of the simulator screen, from its top-left corner. Each comment's capture of the screen is attached, in order; the screen may have changed since.",
    ].join("\n"),
  );
  assert.deepEqual(parseSimulatorComments(body), [
    {
      id: "a1b2c3d4",
      number: 1,
      device: { name: "iPhone 'QA'", runtime: "iOS 26.0" },
      where: "Tap at x 0.52, y 0.4",
      drawn: false,
      text: "Wrong color,\nuse the brand green.",
    },
    {
      id: "e5f6a7b8",
      number: 2,
      device: { name: "iPhone 'QA'", runtime: "iOS 26.0" },
      where: "Area at x 0.1, y 0.2, 0.31×0.18 of the screen",
      drawn: true,
      text: "Too much padding",
    },
  ]);
  assert.equal(parseSimulatorComments("Look at the simulator"), null);
  assert.equal(parseSimulatorComments(`Hi\n\n${body.split("\n").at(-1)}`), null, "a message ending like it still needs its comments");
});

test("comments on several simulators are numbered device by device, the order their captures are attached in", () => {
  const on = (id: string, name: string) => ({
    id,
    device: { name },
    point: { x: 0.5, y: 0.5 },
    area: { x: 0.3, y: 0.4, w: 0.4, h: 0.2 },
    drawn: false,
    text: id,
  });
  const ordered = simulatorCommentsInOrder([on("a1aaaaaa", "A"), on("b1bbbbbb", "B"), on("a2aaaaaa", "A")]);
  assert.deepEqual(
    ordered.map((comment) => comment.id),
    ["a1aaaaaa", "a2aaaaaa", "b1bbbbbb"],
  );
  assert.deepEqual(
    parseSimulatorComments(simulatorCommentsMessage(ordered))?.map((comment) => [comment.number, comment.id]),
    [
      [1, "a1aaaaaa"],
      [2, "a2aaaaaa"],
      [3, "b1bbbbbb"],
    ],
  );
});

test("captures travel as images named after their comment", () => {
  assert.equal(simulatorCommentImageName("a1b2c3d4"), "simulator-comment-a1b2c3d4.png");
  assert.equal(isSimulatorCommentImage("simulator-comment-a1b2c3d4.png"), true);
  assert.equal(isSimulatorCommentImage("page-comment-a1b2c3d4.png"), false);
});
