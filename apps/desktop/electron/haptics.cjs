const path = require("node:path");
function loadHaptics({ platform = process.platform, load = require } = {}) {
  if (platform !== "darwin") return null;
  try {
    return load(path.join(__dirname, "native", "haptics.node"));
  } catch {
    return null;
  }
}
function registerHaptics(ipcMain, haptics = loadHaptics()) {
  ipcMain.on("haptics:tap", () => haptics?.tap());
}
module.exports = { loadHaptics, registerHaptics };
