// Rasterize the Chat header's and Chats list's Hugeicons to local PNG assets the native iOS header buttons can load
// synchronously, so they keep one shared capsule instead of each sitting in its own glass circle.
// Run: node apps/mobile/scripts/generate-header-icons.cjs
const { Buffer } = require("node:buffer");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { GitPullRequestIcon, PaintBoardIcon, File01Icon, Globe02Icon, MoreHorizontalIcon, FilterIcon } = require("@hugeicons/core-free-icons");

const ICONS = {
  pr: GitPullRequestIcon,
  designs: PaintBoardIcon,
  artifact: File01Icon,
  browser: Globe02Icon,
  ellipsis: MoreHorizontalIcon,
  filter: FilterIcon,
};

const SIZES = [
  [1, 24],
  [2, 48],
  [3, 72],
];

function svgFor(icon, size) {
  const paths = icon
    .map(([tag, attributes]) => {
      const props = { ...attributes, strokeWidth: 1.8 };
      delete props.key;
      return `<${tag} ${Object.entries(props)
        .map(([key, value]) => `${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}="${value}"`)
        .join(" ")}/>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" color="#000000">${paths}</svg>`;
}

async function generate() {
  const { app, BrowserWindow } = require("electron");
  await app.whenReady();
  const window = new BrowserWindow({ show: false });
  try {
    await window.loadURL("about:blank");
    const outDir = path.join(__dirname, "../assets/header-icons");
    fs.mkdirSync(outDir, { recursive: true });
    for (const [name, icon] of Object.entries(ICONS)) {
      for (const [scale, size] of SIZES) {
        const svg = svgFor(icon, size);
        const dataUrl = await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
          const image = new Image();
          image.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = ${size};
            canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size});
            resolve(canvas.toDataURL('image/png'));
          };
          image.onerror = reject;
          image.src = ${JSON.stringify("data:image/svg+xml;base64," + Buffer.from(svg).toString("base64"))};
        })`);
        const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
        const suffix = scale === 1 ? "" : `@${scale}x`;
        fs.writeFileSync(path.join(outDir, `${name}${suffix}.png`), Buffer.from(base64, "base64"));
      }
    }
  } finally {
    window.destroy();
    app.quit();
  }
}

if (process.versions.electron)
  void generate().catch((error) => {
    console.error(error);
    process.exit(1);
  });
else {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require("electron"), [__filename], { env, stdio: "inherit" });
  process.exitCode = result.status ?? 1;
}
