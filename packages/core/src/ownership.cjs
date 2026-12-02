const { powershell, powershellEnvironment } = require("./private-files.cjs");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");

function processStartTime(pid, { platform = process.platform, execFileSyncImpl = execFileSync } = {}) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  try {
    if (platform === "win32") {
      const script = `[Console]::Write((Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o'))`;
      const started = execFileSyncImpl(
        powershell(),
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
        { env: powershellEnvironment(), encoding: "utf8", timeout: 5000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
      ).trim();
      const time = Date.parse(started);
      return Number.isNaN(time) ? null : time;
    }
    const started = execFileSyncImpl("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C" },
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const time = Date.parse(started);
    return Number.isNaN(time) ? null : time;
  } catch {
    return null;
  }
}
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}

function run(command, args, execFileSyncImpl) {
  try {
    return execFileSyncImpl(command, args, { encoding: "utf8", timeout: 5000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}

function readMachineId({ platform = process.platform, execFileSyncImpl = execFileSync, readFileSyncImpl = fs.readFileSync } = {}) {
  if (platform === "darwin") return run("ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], execFileSyncImpl).match(/"IOPlatformUUID" = "([^"]+)"/)?.[1] ?? null;
  if (platform === "win32")
    return (
      run("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"], execFileSyncImpl).match(/MachineGuid\s+REG_SZ\s+(\S+)/)?.[1] ?? null
    );
  for (const file of ["/etc/machine-id", "/var/lib/dbus/machine-id"]) {
    try {
      const id = String(readFileSyncImpl(file, "utf8")).trim();
      if (id) return id;
    } catch {}
  }
  return null;
}

const MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/;
const PLACEHOLDER_MACS = new Set(["00:00:00:00:00:00", "02:00:00:00:00:00"]);
function normalName(name) {
  const trimmed = String(name).trim().toLowerCase();
  return MAC.test(trimmed) ? trimmed.replaceAll("-", ":") : trimmed.replace(/\.$/, "").replace(/\.local$/, "");
}

/** This computer's hardware id and every name an older owner record may carry for it: hostnames, which change with the network, and interface addresses. */
function readMachine({ platform = process.platform, execFileSyncImpl = execFileSync, networkInterfaces = os.networkInterfaces, hostname = os.hostname } = {}) {
  const names = new Set([normalName(hostname())]);
  if (platform === "darwin")
    for (const key of ["LocalHostName", "ComputerName", "HostName"]) {
      const name = run("scutil", ["--get", key], execFileSyncImpl).trim();
      if (name) names.add(normalName(name));
    }
  for (const address of Object.values(networkInterfaces()).flat()) if (address?.mac && !PLACEHOLDER_MACS.has(address.mac)) names.add(normalName(address.mac));
  return { id: readMachineId({ platform, execFileSyncImpl }), names };
}

let machine;
const thisMachine = () => (machine ??= readMachine());

function sameMachine(owner, current = thisMachine()) {
  if (owner.host === undefined && owner.machine === undefined) return true;
  if (owner.machine) return Boolean(current.id) && owner.machine === current.id;
  return owner.host !== undefined && current.names.has(normalName(owner.host));
}

function staleOwner(lockPath, { machine: current } = {}) {
  let owner;
  try {
    owner = JSON.parse(fs.readFileSync(path.join(lockPath, "owner.json"), "utf8"));
  } catch {
    return null;
  }
  if (!owner || !Number.isSafeInteger(owner.pid) || owner.pid <= 0) return null;
  if (!sameMachine(owner, current)) return null;
  const startedAt = Date.parse(owner.processStartedAt ?? owner.startedAt);
  if (Number.isNaN(startedAt)) return null;
  if (alive(owner.pid)) {
    const running = processStartTime(owner.pid);
    if (running === null || running <= startedAt) return null;
  }
  return owner;
}

// An owner writes its record right after making the lock, so an empty lock older than a minute was left by a crash
function abandoned(lockPath) {
  try {
    return fs.readdirSync(lockPath).length === 0 && Date.now() - fs.statSync(lockPath).mtimeMs > 60_000;
  } catch {
    return false;
  }
}

// lock stale can't remove the one the other has just taken. A takeover left behind by a crash expires after a minute.
function clearStale(lockPath) {
  const takeover = `${lockPath}.takeover`;
  try {
    fs.mkdirSync(takeover, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    try {
      if (Date.now() - fs.statSync(takeover).mtimeMs > 60_000) fs.rmdirSync(takeover);
    } catch {}
    return false;
  }
  try {
    if (!staleOwner(lockPath) && !abandoned(lockPath)) return false;
    fs.rmSync(lockPath, { recursive: true, force: true });
    return true;
  } finally {
    fs.rmdirSync(takeover);
  }
}

function acquireOwnership(lockPath) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o700 });
  try {
    fs.mkdirSync(lockPath, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (!clearStale(lockPath))
      throw new Error(
        `Milagre state is already owned. Close its other runtime. If it crashed, verify the process in ${path.join(lockPath, "owner.json")} has exited before removing ${lockPath}.`,
        { cause: error },
      );
    return acquireOwnership(lockPath);
  }
  const owner = {
    pid: process.pid,
    token: randomUUID(),
    startedAt: new Date().toISOString(),
    processStartedAt: new Date(performance.timeOrigin).toISOString(),
    host: os.hostname(),
    ...(thisMachine().id ? { machine: thisMachine().id } : {}),
  };
  const file = path.join(lockPath, "owner.json");
  try {
    fs.writeFileSync(file, JSON.stringify(owner, null, 2), { mode: 0o600, flag: "wx" });
  } catch (error) {
    fs.rmSync(lockPath, { recursive: true, force: true });
    throw error;
  }
  let released = false;
  return {
    path: lockPath,
    release() {
      if (released) return;
      let current;
      try {
        current = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        released = true;
        return;
      }
      if (current.token !== owner.token) throw new Error(`Milagre ownership changed: ${lockPath}`);
      fs.unlinkSync(file);
      fs.rmdirSync(lockPath);
      released = true;
    },
  };
}

module.exports = { acquireOwnership, staleOwner, processStartTime, readMachine };
