/** A click captures a square this share of the screen's shorter side, centred on the click and kept on the screen. */
export const SIMULATOR_CLICK_CAPTURE = 0.4;
/** A drag shorter than this many CSS pixels on either side is a click. */
export const SIMULATOR_MIN_DRAG = 8;

const FOOTER =
  "Coordinates are fractions of the simulator screen, from its top-left corner. Each comment's capture of the screen is attached, in order; the screen may have changed since.";
const HEADING = /^(A comment|\d+ comments) on the simulator "(.*)"(?: \((.*)\))?:$/;
const ITEM = /^(\d+)\. \(comment ([a-f0-9]{8})\) (Tap at x [\d.]+, y [\d.]+|Area at x [\d.]+, y [\d.]+, [\d.]+×[\d.]+ of the screen)$/;
const CONTINUED = "     ";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const fraction = (value) => String(Math.round(clamp(value, 0, 1) * 100) / 100);
const oneLine = (text, max) => text.replace(/\s+/g, " ").trim().slice(0, max);

/**
 * The part of the screen a comment captures, as fractions of it: the box the user drew, or for a click a square of the
 * standard size around it, slid back inside the screen at its edges. `screen` is the screen's size on the viewer.
 */
export function simulatorCommentArea(point, screen, drawn) {
  if (drawn) {
    const x = clamp(drawn.x, 0, 1);
    const y = clamp(drawn.y, 0, 1);
    return { x, y, w: clamp(drawn.w, 0, 1 - x), h: clamp(drawn.h, 0, 1 - y) };
  }
  const side = Math.min(screen.width, screen.height) * SIMULATOR_CLICK_CAPTURE;
  const w = Math.min(1, side / screen.width);
  const h = Math.min(1, side / screen.height);
  return { x: clamp(point.x - w / 2, 0, 1 - w), y: clamp(point.y - h / 2, 0, 1 - h), w, h };
}

export const simulatorCommentImageName = (id) => `simulator-comment-${id}.png`;
export const isSimulatorCommentImage = (name) => /^simulator-comment-[a-f0-9]{8}\.png$/.test(name);

const where = ({ point, area, drawn }) =>
  drawn
    ? `Area at x ${fraction(area.x)}, y ${fraction(area.y)}, ${fraction(area.w)}×${fraction(area.h)} of the screen`
    : `Tap at x ${fraction(point.x)}, y ${fraction(point.y)}`;

const byDevice = (comments) => {
  const devices = new Map();
  for (const comment of comments) {
    const key = `${comment.device.name}\u0000${comment.device.runtime ?? ""}`;
    devices.set(key, [...(devices.get(key) ?? []), comment]);
  }
  return devices;
};

/** Comments in the order simulatorCommentsMessage numbers them, grouped by device: attach their captures in this order. */
export const simulatorCommentsInOrder = (comments) => [...byDevice(comments).values()].flat();

/** The agent's message for comments on a simulator, one block per device; parseSimulatorComments reads it back. */
export function simulatorCommentsMessage(comments) {
  const devices = byDevice(comments);
  let number = 0;
  const blocks = [...devices.values()].map((list) => {
    const { name, runtime } = list[0].device;
    const lines = list.map((comment) => {
      number += 1;
      const text = comment.text
        .trim()
        .split(/\r?\n/)
        .map((line, index) => (index ? `${CONTINUED}${line.trimEnd()}` : line.trimEnd()))
        .join("\n");
      const capture = comment.drawn
        ? "   Capture: the area drawn"
        : `   Capture: ${fraction(comment.area.w)}×${fraction(comment.area.h)} of the screen at x ${fraction(comment.area.x)}, y ${fraction(comment.area.y)}, around the tap`;
      return [`${number}. (comment ${comment.id}) ${where(comment)}`, `   Comment: ${text}`, capture].join("\n");
    });
    const heading = `${list.length === 1 ? "A comment" : `${list.length} comments`} on the simulator "${oneLine(name, 120).replace(/"/g, "'")}"${runtime ? ` (${oneLine(runtime, 60).replace(/[()]/g, "")})` : ""}:`;
    return `${heading}\n\n${lines.join("\n\n")}`;
  });
  return [...blocks, FOOTER].join("\n\n");
}

/** The comments a simulatorCommentsMessage message carries, to show it as a card; null for any other message. */
export function parseSimulatorComments(body) {
  const lines = body.split("\n");
  if (lines.at(-1) !== FOOTER) return null;
  const comments = [];
  let device = null;
  let current = null;
  let inText = false;
  for (const line of lines.slice(0, -1)) {
    const heading = HEADING.exec(line);
    if (heading) {
      device = { name: heading[2], ...(heading[3] ? { runtime: heading[3] } : {}) };
      current = null;
      continue;
    }
    const item = ITEM.exec(line);
    if (item && device) {
      current = { id: item[2], number: Number(item[1]), device, where: item[3], drawn: item[3].startsWith("Area"), text: "" };
      comments.push(current);
      inText = false;
      continue;
    }
    if (current && line.startsWith("   Comment: ")) {
      current.text = line.slice("   Comment: ".length);
      inText = true;
    } else if (current && inText && line.startsWith(CONTINUED)) current.text += `\n${line.slice(CONTINUED.length)}`;
    else if (current && line.startsWith("   Capture: ")) inText = false;
    else if (line.trim()) return null;
    else inText = false;
  }
  return comments.length ? comments : null;
}

/**
 * Where to cut a capture from the frame on screen: the screen drawn upright at the frame's own resolution, the area's box
 * in it and the size of the image, at most 1600 pixels on its longer side. Null without a frame or an area.
 * Serialized into the simulator receiver, so it must not close over module state.
 */
export function simulatorCaptureBox(geometry, natural, area) {
  if (!geometry || !(natural.width > 0) || !(natural.height > 0) || !(area.w > 0) || !(area.h > 0)) return null;
  const density = natural.width / geometry.rawWidth;
  const screenWidth = geometry.width * density,
    screenHeight = geometry.height * density;
  const x = Math.max(0, Math.min(1, area.x)) * screenWidth,
    y = Math.max(0, Math.min(1, area.y)) * screenHeight;
  const width = Math.min(area.w * screenWidth, screenWidth - x),
    height = Math.min(area.h * screenHeight, screenHeight - y);
  if (!(width >= 1) || !(height >= 1)) return null;
  const scale = Math.min(1, 1600 / Math.max(width, height));
  return {
    screenWidth,
    screenHeight,
    x,
    y,
    width,
    height,
    scale,
    outputWidth: Math.max(1, Math.round(width * scale)),
    outputHeight: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * The receiver's side of comments: it reports where the screen sits so a viewer can lay comments over it, and cuts a
 * comment's capture from the frame on screen, drawn upright, so it shows what the user saw. A phone whose frames are
 * local files sends the frame along as `source`, which a canvas can read. Serialized into the receiver.
 */
export function simulatorScreenComments({ post, stage, geometry, showing, media }, captureBoxFor) {
  let reported = "";
  window.addEventListener("message", (event) => {
    if (event.source === window.parent && event.data?.channel === "milagre-simulator-capture") window.simulatorCapture(event.data);
  });
  const capture = async (request) => {
    const g = geometry();
    if (!g || !showing()) throw new Error("The simulator screen isn't showing yet.");
    const drawnOn = request.screen;
    if (drawnOn && (Math.abs(drawnOn.width - g.width) > 1 || Math.abs(drawnOn.height - g.height) > 1)) {
      throw new Error("The simulator screen changed. Comment again.");
    }
    let picture = media.find((item) => !item.hidden) ?? media.at(-1);
    if (typeof request.source === "string" && /^data:image\/(png|jpeg);base64,/.test(request.source)) {
      picture = new Image();
      picture.src = request.source;
      await picture.decode();
    }
    const natural = {
      width: picture.videoWidth || picture.naturalWidth || picture.width,
      height: picture.videoHeight || picture.naturalHeight || picture.height,
    };
    if (Math.abs(natural.width * g.rawHeight - natural.height * g.rawWidth) > 0.02 * natural.width * g.rawHeight) {
      throw new Error("The simulator screen is still turning. Try again.");
    }
    const box = captureBoxFor(g, natural, request.area || {});
    if (!box) throw new Error("Nothing to capture there.");
    const out = document.createElement("canvas");
    out.width = box.outputWidth;
    out.height = box.outputHeight;
    const context = out.getContext("2d");
    context.scale(box.scale, box.scale);
    context.translate(box.screenWidth / 2 - box.x, box.screenHeight / 2 - box.y);
    context.rotate((g.rotation * Math.PI) / 180);
    context.drawImage(picture, -natural.width / 2, -natural.height / 2, natural.width, natural.height);
    return { image: out.toDataURL("image/png"), width: out.width, height: out.height };
  };
  window.simulatorCapture = (request) => {
    if (!request || typeof request.id !== "string") return;
    capture(request).then(
      (result) => post({ channel: "milagre-simulator", event: "capture", id: request.id, ...result }),
      (error) => post({ channel: "milagre-simulator", event: "capture", id: request.id, error: error?.message || "Could not capture the screen." }),
    );
  };
  return {
    report(g) {
      const box = stage.getBoundingClientRect();
      const rect = g ? { left: box.left + g.left, top: box.top + g.top, width: g.width, height: g.height } : null;
      const key = JSON.stringify(rect);
      if (key === reported) return;
      reported = key;
      post({ channel: "milagre-simulator", event: "screen", rect });
    },
  };
}
