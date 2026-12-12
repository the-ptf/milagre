const fs = require("node:fs/promises");
const path = require("node:path");
const { MAX_ATTACHMENT_BYTES } = require("@milagre/shared/limits");
const { ATTACHMENT_CHUNK_CHARS } = require("@milagre/shared/attachment-upload");
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
const RETENTION_MS = 30 * 60 * 1000;
const LIMITS = Object.freeze({ transfers: 64, perDevice: 16 });
const BUSY = "Too many uploads are under way on this computer. Try again when one finishes.";

function createQueues() {
  const tails = new Map();
  return {
    run(key, work) {
      const next = (tails.get(key) ?? Promise.resolve()).then(work);
      const tail = next.catch(() => {}).finally(() => tails.get(key) === tail && tails.delete(key));
      tails.set(key, tail);
      return next;
    },
    settled: () => Promise.all(tails.values()),
  };
}

function covering(ranges, start, end) {
  return ranges.find(([from, to]) => from <= start && end <= to);
}

function addRange(ranges, start, end) {
  ranges.push([start, end]);
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  ranges.splice(0, ranges.length, ...merged);
}

function readPart({ transferId, projectPath, name, base64, offset, totalBytes }) {
  if (!UUID.test(transferId) || typeof projectPath !== "string" || !projectPath || typeof name !== "string" || !name)
    throw failure("Invalid attachment transfer");
  if (!Number.isSafeInteger(totalBytes) || totalBytes < 1 || totalBytes > MAX_ATTACHMENT_BYTES)
    throw failure("Each attachment must be 50 MiB or smaller.", 413);
  if (typeof base64 !== "string" || base64.length > ATTACHMENT_CHUNK_CHARS || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw failure("Invalid attachment chunk");
  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length || bytes.toString("base64") !== base64) throw failure("Invalid attachment chunk");
  if (!Number.isSafeInteger(offset) || offset < 0 || offset + bytes.length > totalBytes) throw failure("Invalid attachment chunk offset");
  return bytes;
}

async function matches(file, bytes, offset) {
  const handle = await fs.open(file, "r");
  try {
    const previous = Buffer.alloc(bytes.length);
    const { bytesRead } = await handle.read(previous, 0, previous.length, offset);
    return bytesRead === bytes.length && previous.equals(bytes);
  } finally {
    await handle.close();
  }
}

async function writeAt(file, bytes, offset) {
  const handle = await fs.open(file, "r+");
  try {
    await handle.write(bytes, 0, bytes.length, offset);
  } finally {
    await handle.close();
  }
}

function createAttachmentTransfers({ dataDir, upload, limits = LIMITS }) {
  const pending = new Map();
  const underWay = (device) => [...pending.values()].filter((entry) => !entry.result && (device === undefined || entry.device === device)).length;
  const full = (device) => underWay() >= limits.transfers || underWay(device) >= limits.perDevice;
  const queues = createQueues();
  const everything = async (work) => {
    await queues.settled();
    return work();
  };
  async function remove(entry) {
    clearTimeout(entry.timer);
    if (entry.folder) {
      await fs.unlink(path.join(entry.folder, "data")).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      await fs.rmdir(entry.folder);
      entry.folder = null;
    }
  }
  function refresh(id, entry) {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      void queues
        .run(id, async () => {
          if (pending.get(id) === entry) pending.delete(id);
          await remove(entry);
        })
        .catch(() => {});
    }, RETENTION_MS);
    entry.timer.unref();
  }
  // A crash can leave a partial file behind. Delete only our old, single-file transfer folders.
  async function sweep() {
    const active = new Set([...pending.values()].map((entry) => entry.folder));
    for (const folder of await fs.readdir(dataDir, { withFileTypes: true })) {
      if (!folder.isDirectory() || !/^attachment-transfer-[A-Za-z0-9]{6}$/.test(folder.name)) continue;
      const directory = path.join(dataDir, folder.name);
      if (active.has(directory)) continue;
      const contents = await fs.readdir(directory, { withFileTypes: true });
      if (contents.length !== 1 || contents[0].name !== "data" || !contents[0].isFile()) continue;
      const file = path.join(directory, "data");
      if (Date.now() - (await fs.stat(file)).mtimeMs < RETENTION_MS) continue;
      await fs.unlink(file);
      await fs.rmdir(directory);
    }
  }
  async function withinQuota(quota, incoming = 0) {
    if (quota === undefined) return;
    if (!Number.isSafeInteger(quota) || quota < 0) throw failure("Invalid attachment quota");
    const staged = [...pending.values()].reduce((total, item) => total + (item.result ? 0 : item.received), 0);
    const stored = await require("./upload-bytes.cjs").folderBytes(path.join(dataDir, "mobile-attachments"));
    if (stored + staged + incoming > quota) throw failure("This demo computer is full.", 507);
  }
  async function start({ transferId, projectPath, name, totalBytes, quota }, device, incoming) {
    if (full(device)) throw failure(BUSY, 429);
    await withinQuota(quota, incoming);
    if (full(device)) throw failure(BUSY, 429);
    const entry = { projectPath, name, totalBytes, quota, device, received: 0, ranges: [], folder: null, result: null };
    pending.set(transferId, entry);
    refresh(transferId, entry);
    try {
      entry.folder = await fs.mkdtemp(path.join(dataDir, "attachment-transfer-"));
      await fs.writeFile(path.join(entry.folder, "data"), Buffer.alloc(0), { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (pending.get(transferId) === entry) pending.delete(transferId);
      await remove(entry).catch(() => {});
      throw error;
    }
    return entry;
  }
  async function receivePart(request, device) {
    const { transferId, projectPath, name, offset, totalBytes, quota } = request;
    const bytes = readPart(request);
    let entry = pending.get(transferId);
    if (!entry) {
      if (offset !== 0) throw failure("Attachment upload was interrupted. Restart it from offset 0.");
      entry = await start(request, device, bytes.length);
    }
    refresh(transferId, entry);
    if (entry.projectPath !== projectPath || entry.name !== name || entry.totalBytes !== totalBytes || entry.quota !== quota)
      throw failure("Attachment transfer scope and metadata must match");
    if (entry.result) return entry.result;
    const end = offset + bytes.length;
    const file = path.join(entry.folder, "data");
    if (covering(entry.ranges, offset, end)) {
      if (!(await matches(file, bytes, offset))) throw failure("Retried attachment chunk does not match");
    } else {
      if (entry.ranges.some(([from, to]) => from < end && offset < to)) throw failure("Attachment chunks arrived out of order or at an invalid offset");
      entry.received += bytes.length;
      try {
        await withinQuota(quota);
        await writeAt(file, bytes, offset);
      } catch (error) {
        entry.received -= bytes.length;
        throw error;
      }
      addRange(entry.ranges, offset, end);
    }
    if (entry.received !== totalBytes) return null;
    entry.result = await upload({ projectPath, name, ...(quota === undefined ? {} : { quota }) }, { file });
    await remove(entry);
    refresh(transferId, entry);
    return entry.result;
  }
  return {
    sweep: () => everything(sweep),
    receive: (request, device) => (request.transferId === undefined ? upload(request) : queues.run(request.transferId, () => receivePart(request, device))),
    close: () =>
      everything(async () => {
        for (const entry of pending.values()) await remove(entry);
        pending.clear();
      }),
  };
}
module.exports = { createAttachmentTransfers };
