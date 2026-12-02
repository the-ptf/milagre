const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { normalizeComputerSettings } = require("@milagre/shared/computer-settings");

function read(file) {
  try {
    return normalizeComputerSettings(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return normalizeComputerSettings(null);
  }
}

function createComputerSettings({ file, emit = () => {} }) {
  function save(patch) {
    if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
      throw new Error("Computer settings must be an object");
    }
    const value = normalizeComputerSettings({ ...read(file), ...patch });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(value));
    fs.renameSync(temp, file);
    emit("computer:settings", value);
    return value;
  }
  return { read: () => read(file), save, saved: () => fs.existsSync(file) };
}

module.exports = { createComputerSettings };
