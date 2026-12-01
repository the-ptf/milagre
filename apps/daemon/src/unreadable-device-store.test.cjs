const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createDevices } = require("./devices.cjs");

test("an unreadable device store rejects loading and preserves its file until repaired", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "unreadable-devices-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "devices.json");
  await createDevices(dir).add("saved-phone");
  const backup = await fs.readFile(file);
  const incomplete = '{"devices":';
  await fs.writeFile(file, incomplete);

  const devices = createDevices(dir);
  await assert.rejects(devices.load(), /devices\.json/);
  await assert.rejects(devices.clear(), /devices\.json/);
  assert.equal(await fs.readFile(file, "utf8"), incomplete);

  if (process.platform !== "win32") {
    await fs.writeFile(file, backup);
    await fs.chmod(file, 0o644);
    await assert.rejects(devices.load(), /devices\.json/);
    assert.deepEqual(await fs.readFile(file), backup);
    await fs.chmod(file, 0o600);
  } else {
    await fs.writeFile(file, backup);
  }

  await devices.takeNotices();
  assert.equal(devices.isKnown("saved-phone"), true);
});
