const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const native = path.join(__dirname, "..", "apps", "desktop", "electron", "native");
function prepareHaptics({ platform = process.platform, run = execFileSync } = {}) {
  if (platform !== "darwin") return false;
  const source = path.join(native, "haptics.m");
  const target = path.join(native, "haptics.node");
  if (fs.existsSync(target) && fs.statSync(target).mtimeMs >= fs.statSync(source).mtimeMs) return true;
  run(
    "clang",
    [
      "-bundle",
      "-fobjc-arc",
      "-O2",
      "-arch",
      "arm64",
      "-arch",
      "x86_64",
      "-mmacosx-version-min=11.0",
      "-framework",
      "AppKit",
      "-undefined",
      "dynamic_lookup",
      "-o",
      target,
      source,
    ],
    { stdio: "inherit" },
  );
  return true;
}
module.exports = { prepareHaptics };
if (require.main === module) prepareHaptics();
