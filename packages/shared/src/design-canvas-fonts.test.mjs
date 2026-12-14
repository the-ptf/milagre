import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { DESIGNS_CANVAS_SCRIPT, artifactDocument } from "./artifact-document.mjs";

const element = () => {
  const classes = new Set();
  return {
    style: { setProperty() {} },
    children: [],
    clientWidth: 390,
    clientHeight: 844,
    classes,
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      toggle: (name, on = !classes.has(name)) => (on ? classes.add(name) : classes.delete(name), classes.has(name)),
    },
    appendChild(child) {
      this.children.push(child);
    },
    insertBefore(child) {
      this.children.push(child);
    },
    attributes: {},
    setAttribute(name, value) {
      this.attributes = { ...this.attributes, [name]: String(value) };
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
    listeners: {},
    addEventListener(type, listener) {
      this.listeners[type] = listener;
    },
    setPointerCapture() {},
    remove() {},
  };
};

function page({ laidOut = true } = {}) {
  const nodes = { port: element(), world: element(), marks: element() };
  const posted = [];
  const timers = new Map();
  let nextTimer = 0;
  const window = { ReactNativeWebView: { postMessage: (data) => posted.push(JSON.parse(data)) } };
  const heard = {};
  vm.runInNewContext(DESIGNS_CANVAS_SCRIPT, {
    window,
    addEventListener: (type, listener) => (heard[type] = listener),
    performance: { timeOrigin: 0 },
    document: { getElementById: (id) => nodes[id], createElement: element, addEventListener() {}, elementFromPoint: () => null },
    matchMedia: () => ({ matches: true }),
    setTimeout: (callback) => {
      const id = ++nextTimer;
      timers.set(id, callback);
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    ResizeObserver: class {
      observe() {}
    },
  });
  const run = (message) => window.milagreCanvas.run(message);
  if (laidOut) run({ t: "set", rows: [{ designs: [{ id: "home", w: 390, h: 844 }] }] });
  const touch = (type, x, y, at) => nodes.port.listeners[type]({ type, pointerId: 1, clientX: x, clientY: y, timeStamp: at });
  const wait = () => {
    const due = [...timers.values()];
    timers.clear();
    for (const callback of due) callback();
  };
  const drag = (from, to, { hold = false } = {}) => {
    touch("pointerdown", from[0], from[1], 0);
    if (hold) wait();
    touch("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, 40);
    touch("pointermove", to[0], to[1], 80);
    touch("pointerup", to[0], to[1], 120);
  };
  const fromFrame = (source, data) => heard.message({ source, data: { milagreCanvas: 1, ...data } });
  return { run, posted, drag, touch, wait, fromFrame, marks: nodes.marks, world: nodes.world, frame: () => nodes.world.children[0].children[0] };
}

test("in comment mode a hold then drag on a design marks an area, a quick drag still pans and a tap pins; out of it the drag pans", () => {
  const p = page();
  const presses = () => p.posted.filter((message) => message.t === "press");
  p.drag([100, 200], [250, 300]);
  assert.equal(presses().length, 0, "a drag pans the canvas while comments are off");
  p.run({ t: "comment", on: true });
  p.drag([100, 200], [250, 300]);
  assert.equal(presses().length, 0, "a quick drag pans while commenting");
  p.drag([100, 200], [250, 300], { hold: true });
  assert.ok(
    p.posted.some((message) => message.t === "hold"),
    "the hold is announced before the drag",
  );
  const area = presses().at(-1);
  assert.equal(area.id, "home");
  assert.ok(area.w > 0.3 && area.w < 0.5 && area.h > 0.08 && area.h < 0.2, JSON.stringify(area));
  p.drag([250, 300], [100, 200], { hold: true });
  const back = presses().at(-1);
  assert.ok(Math.abs(back.x - area.x) < 0.01 && Math.abs(back.w - area.w) < 0.01, "an area drawn up and left is the same area");
  p.touch("pointerdown", 120, 220, 200);
  p.touch("pointerup", 120, 220, 260);
  assert.equal(presses().at(-1).w, undefined, "a tap pins a point");
  p.drag([100, 200], [104, 203], { hold: true });
  assert.equal(presses().at(-1).w, undefined, "a box too small for an area pins where it started");
  p.run({
    t: "pins",
    pins: [
      { k: "a", id: "home", x: 0.2, y: 0.2, w: 0.4, h: 0.1, line: "#00f", tint: true, n: 1 },
      { k: "b", id: "home", x: 0.5, y: 0.5, n: 2 },
    ],
  });
  const areas = p.marks.children.filter((child) => child.className === "area");
  assert.equal(areas.length, 1, "only a comment with an area draws one");
  assert.equal(areas[0].style.borderColor, "#00f");
  assert.equal(areas[0].style.display, "block");
});

test("canvas splices held fonts exactly, keeps full HTML unchanged, and updates font versions", () => {
  const p = page();
  const doc = artifactDocument("<!doctype html><html><head><style>body{color:red}</style></head><body>Hi</body></html>");
  const css = '@font-face{font-family:"Inter";src:url(data:font/ttf;base64,AAAA)}';
  p.run({ t: "fonts", key: "inter", css });
  p.run({ t: "html", id: "home", doc, font: "inter" });
  assert.equal(p.frame().srcdoc, doc.replace("</head>", `<style>${css}</style></head>`));
  p.run({ t: "fonts", key: "catalog", css: css + "/* catalog */" });
  p.run({ t: "html", id: "home", doc, font: "catalog" });
  assert.match(p.frame().srcdoc, /catalog/);
  p.run({ t: "html", id: "home", doc });
  assert.equal(p.frame().srcdoc, doc);
});

test("unknown fonts and malformed heads never replace a painted design or mount an unfonted frame", () => {
  const p = page();
  const doc = artifactDocument("<html><head></head><body>Hello</body></html>");
  p.run({ t: "html", id: "home", doc, font: "missing" });
  assert.equal(p.frame(), undefined);
  p.run({ t: "fonts", key: "held", css: "@font-face{}" });
  p.run({ t: "html", id: "home", doc, font: "held" });
  const painted = p.frame().srcdoc;
  p.run({ t: "html", id: "home", doc, font: "missing" });
  p.run({ t: "html", id: "home", doc: "no head", font: "held" });
  assert.equal(p.frame().srcdoc, painted);
  // A fresh page has no fonts until the native ready handler replays them.
  const fresh = page();
  fresh.run({ t: "html", id: "home", doc, font: "held" });
  assert.equal(fresh.frame(), undefined);
  fresh.run({ t: "fonts", key: "held", css: "@font-face{}" });
  fresh.run({ t: "html", id: "home", doc, font: "held" });
  assert.equal(fresh.frame().srcdoc, painted);
});

test("an interactive design's frame runs scripts, and Try hands it the touches; commenting keeps them only on the design in view", () => {
  const p = page();
  p.run({ t: "html", id: "home", doc: artifactDocument("<p>Layers</p>") });
  assert.equal(p.frame().getAttribute("sandbox"), "", "a layer design runs no script");
  p.run({ t: "play", id: "home" });
  assert.deepEqual(p.posted.at(-1), { t: "play", id: null }, "a layer design can't be tried");
  assert.equal(p.frame().style.pointerEvents, "none");
  p.run({ t: "html", id: "home", doc: artifactDocument("<button>Go</button>", { code: true }), run: true });
  assert.equal(p.frame().getAttribute("sandbox"), "allow-scripts");
  p.run({ t: "play", id: "home" });
  assert.deepEqual(p.posted.at(-1), { t: "play", id: "home" });
  assert.equal(p.frame().style.pointerEvents, "auto", "the design takes the touches on it");
  const told = [];
  p.frame().contentWindow = { postMessage: (message) => told.push(JSON.stringify(message)) };
  p.run({ t: "comment", on: true });
  assert.ok(
    p.posted.some((message) => message.t === "play" && message.id === null),
    "commenting stops Try",
  );
  assert.equal(p.frame().style.pointerEvents, "auto", "the design in view sorts its own touches while commenting");
  assert.deepEqual(told, [JSON.stringify({ milagreCanvas: 1, t: "comment", on: true })]);
  p.run({ t: "comment", on: false });
  assert.equal(p.frame().style.pointerEvents, "none");
  assert.equal(told.at(-1), JSON.stringify({ milagreCanvas: 1, t: "comment", on: false }));
});

test("the touch router goes in right after the design's policy, never inside the design's own markup or scripts", () => {
  const p = page();
  const design = '<p>Hi</p><script>const markup = "<head>Title</head>";</script>';
  const doc = artifactDocument(design, { code: true });
  p.run({ t: "html", id: "home", doc, run: true });
  const policy = doc.slice(0, doc.indexOf(">", doc.indexOf("Content-Security-Policy")) + 1);
  const srcdoc = p.frame().srcdoc;
  assert.ok(srcdoc.startsWith(policy + "<script data-milagre-router>"));
  assert.ok(srcdoc.endsWith(doc.slice(policy.length)), "the design's markup and scripts are untouched");
  const unwrapped = page();
  unwrapped.run({ t: "html", id: "home", doc: "<html><head></head><body>x</body></html>", run: true });
  assert.doesNotMatch(unwrapped.frame().srcdoc, /milagre-router/);
  unwrapped.run({ t: "comment", on: true });
  assert.equal(unwrapped.frame().style.pointerEvents, "none", "a frame without the router stays still while commenting");
});

test("while commenting, touches a design hands back pin and mark like the canvas's own, and a drag the design keeps never does", () => {
  const p = page();
  p.run({ t: "html", id: "home", doc: artifactDocument("<input type=range>", { code: true }), run: true });
  const win = { postMessage() {} };
  p.frame().contentWindow = win;
  const presses = () => p.posted.filter((message) => message.t === "press");
  const at = (x, y) => ({ x, y, sx: x, sy: y, at: 0 });
  p.fromFrame(win, { t: "down", id: 1, live: false, ...at(100, 200) });
  p.fromFrame(win, { t: "up", id: 1, live: false, ...at(100, 200) });
  assert.equal(presses().length, 0, "nothing reaches the canvas until commenting");
  p.run({ t: "comment", on: true });
  p.fromFrame({ postMessage() {} }, { t: "down", id: 1, live: false, ...at(100, 200) });
  p.fromFrame({ postMessage() {} }, { t: "up", id: 1, live: false, ...at(100, 200) });
  assert.equal(presses().length, 0, "only the design's own frame is heard");
  p.fromFrame(win, { t: "down", id: 1, live: false, ...at(100, 200) });
  p.fromFrame(win, { t: "up", id: 1, live: false, ...at(100, 200) });
  assert.equal(presses().length, 1, "a tap on plain content pins");
  assert.equal(presses().at(-1).w, undefined);
  p.fromFrame(win, { t: "down", id: 2, live: false, ...at(100, 200) });
  p.wait();
  p.fromFrame(win, { t: "move", id: 2, live: false, ...at(175, 250) });
  p.fromFrame(win, { t: "move", id: 2, live: false, ...at(250, 300) });
  p.fromFrame(win, { t: "up", id: 2, live: false, ...at(250, 300) });
  assert.ok(presses().at(-1).w > 0, "a hold then drag on plain content marks an area");
  const before = presses().length;
  p.fromFrame(win, { t: "down", id: 3, live: true, ...at(100, 200) });
  p.fromFrame(win, { t: "move", id: 3, live: true, ...at(160, 200) });
  p.fromFrame(win, { t: "up", id: 3, live: true, ...at(160, 200) });
  assert.equal(presses().length, before, "a drag on the slider stays with the design");
  p.fromFrame(win, { t: "down", id: 4, live: true, ...at(100, 200) });
  p.fromFrame(win, { t: "up", id: 4, live: true, ...at(100, 200) });
  assert.equal(presses().length, before + 1, "a tap on the slider still pins");
  const told = [];
  win.postMessage = (message) => told.push(JSON.stringify(message));
  p.fromFrame(win, { t: "down", id: 6, live: true, page: true, ...at(100, 200) });
  p.fromFrame(win, { t: "move", id: 6, live: true, ...at(100, 260) });
  p.wait();
  p.fromFrame(win, { t: "up", id: 6, live: true, ...at(100, 260) });
  assert.equal(presses().length, before + 1, "a swipe on a page that scrolls stays with the design");
  assert.deepEqual(told, []);
  p.fromFrame(win, { t: "down", id: 8, live: true, page: true, ...at(100, 200) });
  p.fromFrame(win, { t: "down", id: 9, live: true, ...at(200, 300) });
  p.wait();
  assert.deepEqual(told, [], "a finger resting on the page while another drags the slider stays with the design");
  p.fromFrame(win, { t: "up", id: 9, live: true, ...at(260, 300) });
  p.fromFrame(win, { t: "up", id: 8, live: true, ...at(100, 200) });
  p.fromFrame(win, { t: "down", id: 7, live: true, page: true, ...at(100, 200) });
  p.wait();
  assert.deepEqual(told, [JSON.stringify({ milagreCanvas: 1, t: "seize", id: 7 })], "a hold on a page that scrolls takes the touch back to mark");
  p.fromFrame(win, { t: "move", id: 7, live: true, ...at(175, 250) });
  p.fromFrame(win, { t: "move", id: 7, live: false, ...at(250, 300) });
  p.fromFrame(win, { t: "up", id: 7, live: false, ...at(250, 300) });
  assert.ok(presses().at(-1).w > 0, "and the drag marks an area");
  p.fromFrame(win, { t: "down", id: 5, live: false, ...at(100, 200) });
  p.run({ t: "set", rows: [{ designs: [{ id: "other", w: 390, h: 844 }] }] });
  const pinned = presses().length;
  p.touch("pointerdown", 120, 220, 300);
  p.touch("pointerup", 120, 220, 360);
  assert.equal(presses().length, pinned + 1, "a design removed mid-touch leaves no touch stuck on the canvas");
});

test("the chosen design is outlined and every other design keeps its look", () => {
  const p = page();
  p.run({
    t: "set",
    rows: [
      {
        group: "Today",
        designs: [
          { id: "a", w: 390, h: 844 },
          { id: "b", w: 390, h: 844 },
        ],
      },
      { designs: [{ id: "c", w: 390, h: 844 }] },
    ],
  });
  // The first board is the page()'s own "home", which the new rows replace.
  const board = (index) => p.world.children[index + 1];
  p.run({ t: "chosen", id: "b", ink: "#fff" });
  assert.deepEqual([...board(0).classes], [], "an option beside it keeps its look");
  assert.deepEqual([...board(1).classes], ["chosen"]);
  assert.deepEqual([...board(2).classes], [], "another row keeps its look");
  p.run({ t: "chosen", id: null });
  assert.deepEqual(
    [board(0), board(1)].map((b) => [...b.classes]),
    [[], []],
  );
});

test("a design that arrives before its layout is drawn once the layout makes its board", () => {
  // On a slow phone the document can land before the row it sits in (Android did): it waits instead of being dropped.
  const p = page({ laidOut: false });
  const doc = artifactDocument("<p>Early</p>");
  p.run({ t: "html", id: "home", doc });
  assert.equal(p.world.children.length, 0);
  p.run({ t: "set", rows: [{ designs: [{ id: "home", w: 390, h: 844 }] }] });
  assert.equal(p.frame().srcdoc, doc);
  // Laid out again, it is not drawn a second time from the held copy.
  const frame = p.frame();
  p.run({ t: "set", rows: [{ designs: [{ id: "home", w: 390, h: 844 }] }] });
  assert.equal(p.frame(), frame);
});
