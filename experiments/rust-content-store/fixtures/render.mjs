import { designHtml, designLayout, validateDesignDocument, loadDesignFonts, DESIGN_CATALOG_FAMILIES } from "../../../packages/shared/src/design.mjs";
const text = (id, parentId, content, options = {}) => ({
  id,
  type: "text",
  ...(parentId ? { parentId } : {}),
  width: 180,
  height: 50,
  text: content,
  ...options,
});
const frame = (id, parentId, options = {}) => ({ id, type: "frame", ...(parentId ? { parentId } : {}), width: 320, height: 240, ...options });
const documents = [
  {
    name: "free",
    nodes: [
      frame("panel", null, { x: 10, y: 20, stroke: "#000", strokeWidth: 3, radius: 12, fill: "#fff" }),
      text("title", "panel", "Hello Rust renderer", { x: 14, y: 16, fill: "#202720", fontWeight: 600 }),
      { id: "icon", type: "icon", parentId: "panel", width: 24, height: 24, x: 24, y: 80, icon: "heart", fill: "rebeccapurple" },
    ],
  },
  { name: "unicode", nodes: [text("text", null, "Café a\u0301 💚 👩‍💻 日本語 中文\nनमस्ते\tשלום", { width: 73, height: 200, fontSize: 17, heightMode: "hug" })] },
  {
    name: "escapes",
    nodes: [
      text("text", null, '<script>alert("x")</script> & </style>\ud800', { width: 130, height: 140 }),
      {
        id: "image",
        type: "image",
        width: 20,
        height: 20,
        x: 200,
        src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      },
    ],
  },
  {
    name: "catalog",
    nodes: [
      text("heading", null, "An editorial heading", { fontFamily: "Newsreader", fontWeight: 550, widthMode: "hug", heightMode: "hug", fontSize: 28 }),
      text("body", null, "The same measured letters", { fontFamily: "Work Sans", fontWeight: 500, y: 70, fontSize: 18, heightMode: "hug" }),
    ],
  },
  {
    name: "fallbacks",
    nodes: [
      text("serif", null, "Georgia & serif fallback", { fontFamily: "Georgia, serif", heightMode: "hug", width: 93 }),
      text("mono", null, "mono wraps exactly", { fontFamily: "Courier New, monospace", y: 100, width: 99, heightMode: "hug" }),
      text("times", null, "Times New Roman", { fontFamily: "Times New Roman", y: 180, widthMode: "hug", heightMode: "hug" }),
    ],
  },
  { name: "hidden", nodes: [frame("hidden", null, { hidden: true }), text("child", "hidden", "invisible"), text("visible", null, "visible")] },
];
for (const direction of ["horizontal", "vertical", "free"])
  for (const mode of ["fixed", "hug", "fill"])
    for (const align of ["start", "center", "end"]) {
      documents.push({
        name: `layout-${direction}-${mode}-${align}`,
        nodes: [
          frame("root", null, {
            layout: direction,
            widthMode: mode,
            heightMode: mode,
            align,
            justify: align === "end" ? "space-between" : align,
            gap: 7,
            padding: 11,
            minWidth: 80,
            minHeight: 60,
          }),
          text("first", "root", "one two three four five", { width: 89, height: 25, widthMode: "fill", heightMode: "hug", minWidth: 40 }),
          frame("second", "root", {
            layout: "vertical",
            width: 70,
            height: 88,
            widthMode: "fill",
            heightMode: "fill",
            minHeight: 33,
            minWidth: 55,
            padding: 4,
            gap: 2,
          }),
          text("nested", "second", "Nested", { width: 50, height: 20, widthMode: "fill", heightMode: "hug" }),
          { id: "box", type: "ellipse", parentId: "root", width: 19, height: 31, fill: "#f00", stroke: "#000", strokeWidth: 1.5 },
        ],
      });
    }
for (const family of DESIGN_CATALOG_FAMILIES)
  documents.push({
    name: "font-" + family,
    nodes: [text("sample", null, "Aa àç€ — measured wrapping", { fontFamily: family, fontWeight: 650, width: 121, heightMode: "hug", fontSize: 21 })],
  });
documents.push({
  name: "render-byte-budget",
  nodes: Array.from({ length: 8 }, (_, index) => text("huge" + index, null, "W".repeat(20000), { width: 1, height: 16000, fontSize: 1, lineHeight: 0.5 })),
});
documents.push(
  {
    name: "paths",
    nodes: [
      { id: "blob", type: "path", width: 120, height: 80, path: "M0 0 L120 0 L60 80 Z", fill: "#3a7" },
      {
        id: "glyph",
        type: "path",
        y: 100,
        width: 48,
        height: 48,
        viewBox: [0, 0, 24, 24],
        path: "M4 12h16M12 4v16",
        stroke: "#123",
        strokeWidth: 2.5,
        strokeCap: "round",
        strokeJoin: "round",
        strokeDash: [4, 2],
      },
      { id: "ring", type: "path", x: 150, width: 90, height: 90, arc: { start: -30, sweep: 240 }, fill: "#e33", strokeWidth: 9, strokeCap: "round", opacity: 0.8 },
      { id: "full", type: "path", x: 150, y: 120, width: 60, height: 40, arc: { sweep: 360 }, stroke: "#00f" },
      { id: "plain", type: "path", y: 200, width: 30, height: 30, path: "M0 0h30v30z" },
    ],
  },
  {
    name: "mode-tokens",
    tokens: { ink: { light: "#101010", dark: "#f0f0f0" }, accent: { light: "#3366ff", dark: "#88aaff", contrast: "#0000cc" }, surface: "#fafafa" },
    background: "$surface",
    nodes: [
      frame("card", null, { fill: "$accent/0.5", stroke: "$ink", strokeWidth: 2, radius: 8 }),
      text("label", "card", "Mode aware", { fill: "$ink", x: 10, y: 10 }),
      { id: "mix", type: "rectangle", y: 260, width: 60, height: 60, fill: "color-mix(in srgb, $accent 40%, $ink)" },
      { id: "glyph", type: "icon", y: 340, width: 24, height: 24, icon: "star", fill: "$accent" },
    ],
  },
  {
    name: "single-mode-tokens",
    tokens: { brand: "#ff8800", dim: "#00000080" },
    nodes: [
      { id: "box", type: "rectangle", width: 80, height: 80, fill: "$brand/40%" },
      { id: "mixed", type: "rectangle", x: 100, width: 80, height: 80, fill: "color-mix(in srgb, $brand 25%, white)" },
      { id: "dim", type: "rectangle", x: 200, width: 80, height: 80, fill: "$dim" },
    ],
  },
  {
    name: "letter-spacing",
    nodes: [
      text("wide", null, "WIDE TRACKING", { letterSpacing: 3.5, widthMode: "hug", heightMode: "hug" }),
      text("tight", null, "tight tracking wraps sooner than you think", { letterSpacing: -0.6, y: 60, width: 140, heightMode: "hug" }),
    ],
  },
  {
    name: "sf-symbols",
    nodes: [
      { id: "heart", type: "icon", width: 24, height: 24, icon: "sf:heart.fill", fill: "#e33" },
      { id: "gear", type: "icon", x: 40, width: 24, height: 24, icon: "sf:gearshape", strokeWidth: 1.5 },
      { id: "unknown", type: "icon", x: 80, width: 24, height: 24, icon: "sf:made.up.symbol" },
      { id: "lucide", type: "icon", x: 120, width: 24, height: 24, icon: "chevron-left", strokeWidth: 3 },
    ],
  },
  {
    name: "apple-families",
    nodes: [
      text("pro", null, "SF Pro becomes Inter", { fontFamily: "SF Pro", fontWeight: 590, heightMode: "hug" }),
      text("mono", null, "SF Mono becomes Courier", { fontFamily: "SF Mono, monospace", y: 80, heightMode: "hug" }),
      text("serif", null, "New York becomes Source Serif", { fontFamily: "New York", y: 160, heightMode: "hug", fontSize: 20 }),
      text("rounded", null, "Rounded", { fontFamily: "SF Pro Rounded", y: 240, widthMode: "hug", heightMode: "hug" }),
    ],
  },
);
const cases = [];
for (const fixture of documents) {
  const document = validateDesignDocument({
    schemaVersion: 1,
    width: 390,
    height: 844,
    background: fixture.background ?? "#fafafa",
    ...(fixture.tokens ? { tokens: fixture.tokens } : {}),
    nodes: fixture.nodes,
  });
  await loadDesignFonts(document);
  try {
    cases.push({
      name: fixture.name,
      document,
      html: designHtml(document),
      bounds: Object.fromEntries(designLayout(document)),
    });
  } catch (error) {
    cases.push({ name: fixture.name, document, error: error.message });
  }
}
process.stdout.write(JSON.stringify(cases));
