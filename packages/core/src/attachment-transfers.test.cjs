const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { createMobileUploads } = require("./mobile-uploads.cjs");
const { createAttachmentTransfers } = require("./attachment-transfers.cjs");
const { uploadAttachment } = require("@milagre/shared/attachment-upload");

async function fixture(t) {
  const dataDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "attachment-transfers-")));
  const uploads = createMobileUploads({ dataDir });
  const transfers = createAttachmentTransfers({ dataDir, upload: (request, staged) => uploads.upload(request, staged) });
  t.after(async () => {
    await transfers.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  return { dataDir, uploads, transfers };
}
test("50 MiB files cross bounded chunks and arrive byte-for-byte", async (t) => {
  const { transfers } = await fixture(t);
  const bytes = Buffer.alloc(50 * 1024 * 1024, 42);
  let largest = 0;
  const file = await uploadAttachment(
    async (request) => {
      largest = Math.max(largest, JSON.stringify(request).length);
      return transfers.receive(request);
    },
    { projectPath: "/project", name: "recording.bin", base64: bytes.toString("base64") },
  );
  assert.ok(largest < 1024 * 1024);
  assert.deepEqual(await fs.readFile(file.path), bytes);
});
test("a lost chunk or completion acknowledgement can be retried without duplicate bytes", async (t) => {
  const { transfers } = await fixture(t);
  const transferId = randomUUID();
  const first = { projectPath: "/p", name: "note.txt", transferId, offset: 0, totalBytes: 6, base64: Buffer.from("abc").toString("base64") };
  assert.equal(await transfers.receive(first), null);
  assert.equal(await transfers.receive(first), null);
  await assert.rejects(transfers.receive({ ...first, projectPath: "/other" }), /scope|match/);
  await assert.rejects(transfers.receive({ ...first, offset: 1 }), /offset|order/);
  const last = { ...first, offset: 3, base64: Buffer.from("def").toString("base64") };
  const file = await transfers.receive(last);
  assert.deepEqual(await transfers.receive(last), file);
  assert.equal(await fs.readFile(file.path, "utf8"), "abcdef");
});
test("oversize transfers and chunks fail before storage", async (t) => {
  const { transfers } = await fixture(t);
  const request = { projectPath: "/p", name: "x.bin", transferId: randomUUID(), offset: 0, totalBytes: 50 * 1024 * 1024 + 1, base64: "YWJj" };
  await assert.rejects(transfers.receive(request), /50 MiB/);
  await assert.rejects(transfers.receive({ ...request, totalBytes: 1024 * 1024, base64: Buffer.alloc(1024 * 1024).toString("base64") }), /chunk/);
});

test("uploaded images resolve only in their Project and must still match the saved bytes", async (t) => {
  const { uploads } = await fixture(t);
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const file = await uploads.upload({ projectPath: "/p", name: "image.png", base64: png.toString("base64") });
  const images = [{ id: "image", name: "image.png", path: file.path }];
  const resolved = await uploads.resolveImages("/p", images);
  assert.equal(resolved[0].dataUrl, `data:image/png;base64,${png.toString("base64")}`);
  await assert.rejects(uploads.resolveImages("/other", images), /missing or changed/);
  await fs.writeFile(file.path, "changed");
  await assert.rejects(uploads.resolveImages("/p", images), /missing or changed/);
});

test("partial uploads count against the confined computer's quota and close removes them", async (t) => {
  const { dataDir, transfers } = await fixture(t);
  const first = { projectPath: "/p", name: "x", transferId: randomUUID(), offset: 0, totalBytes: 6, base64: "YWJj", quota: 4 };
  await transfers.receive(first);
  await assert.rejects(transfers.receive({ ...first, transferId: randomUUID() }), /full/);
  const staged = async () => (await fs.readdir(dataDir)).filter((name) => name.startsWith("attachment-transfer-"));
  assert.equal((await staged()).length, 1, "a transfer refused for the quota leaves nothing on disk");
  await transfers.close();
  assert.deepEqual(
    (await fs.readdir(dataDir)).filter((name) => name.startsWith("attachment-transfer-")),
    [],
  );
});

test("uploads under way are capped per device and in all, and a finished one frees its place", async (t) => {
  const dataDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "attachment-transfers-")));
  const uploads = createMobileUploads({ dataDir });
  const transfers = createAttachmentTransfers({
    dataDir,
    upload: (request, staged) => uploads.upload(request, staged),
    limits: { transfers: 3, perDevice: 2 },
  });
  t.after(async () => {
    await transfers.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const part = (offset, text) => ({ projectPath: "/p", name: "x", offset, totalBytes: 6, base64: Buffer.from(text).toString("base64") });
  const started = [randomUUID(), randomUUID()];
  for (const transferId of started) assert.equal(await transfers.receive({ ...part(0, "abc"), transferId }, "phone"), null);
  await assert.rejects(transfers.receive({ ...part(0, "abc"), transferId: randomUUID() }, "phone"), { status: 429 });
  assert.equal(await transfers.receive({ ...part(0, "abc"), transferId: randomUUID() }, "laptop"), null, "another device has its own place");
  await assert.rejects(transfers.receive({ ...part(0, "abc"), transferId: randomUUID() }, "studio"), { status: 429 });
  assert.equal((await fs.readdir(dataDir)).filter((name) => name.startsWith("attachment-transfer-")).length, 3);
  assert.ok(await transfers.receive({ ...part(3, "def"), transferId: started[0] }, "phone"));
  assert.equal(await transfers.receive({ ...part(0, "abc"), transferId: randomUUID() }, "phone"), null);
});

test("cleanup removes stale crash leftovers while preserving unrelated files", async (t) => {
  const { dataDir, transfers } = await fixture(t);
  const folder = await fs.mkdtemp(path.join(dataDir, "attachment-transfer-"));
  const file = path.join(folder, "data");
  await fs.writeFile(file, "partial");
  await fs.utimes(file, 0, 0);
  const other = await fs.mkdtemp(path.join(dataDir, "attachment-transfer-"));
  await fs.writeFile(path.join(other, "keep"), "unrelated");
  await transfers.sweep();
  await assert.rejects(fs.stat(folder), { code: "ENOENT" });
  assert.equal(await fs.readFile(path.join(other, "keep"), "utf8"), "unrelated");
});
test("progress follows each acknowledged chunk and ends at the file size", async (t) => {
  const { transfers } = await fixture(t);
  const bytes = Buffer.alloc(1024 * 1024 + 7, 9);
  const progress = [];
  await uploadAttachment(
    (request) => transfers.receive(request),
    { projectPath: "/project", name: "archive.zip", base64: bytes.toString("base64") },
    undefined,
    (sent, total) => progress.push([sent, total]),
  );
  assert.deepEqual(progress[0], [0, bytes.length]);
  assert.deepEqual(progress.at(-1), [bytes.length, bytes.length]);
  assert.ok(progress.every(([sent], i) => i === 0 || sent > progress[i - 1][0]));
});

test("parts may arrive out of order, a retried part must match, and the file arrives whole", async (t) => {
  const { transfers } = await fixture(t);
  const transferId = randomUUID();
  const part = (offset, text) => ({ projectPath: "/p", name: "parts.txt", transferId, offset, totalBytes: 9, base64: Buffer.from(text).toString("base64") });
  assert.equal(await transfers.receive(part(0, "abc")), null);
  assert.equal(await transfers.receive(part(6, "ghi")), null);
  await assert.rejects(transfers.receive(part(6, "xyz")), /does not match/);
  await assert.rejects(transfers.receive(part(5, "fgh")), /offset|order/);
  const file = await transfers.receive(part(3, "def"));
  assert.equal(await fs.readFile(file.path, "utf8"), "abcdefghi");
  assert.deepEqual(await transfers.receive(part(6, "ghi")), file);
});

test("two parts go at once after the first, and the file arrives byte for byte", async (t) => {
  const { transfers } = await fixture(t);
  const bytes = Buffer.from(Array.from({ length: 2 * 1024 * 1024 + 11 }, (_, i) => i % 251));
  let open = 0;
  let most = 0;
  const arrived = [];
  const file = await uploadAttachment(
    async (request) => {
      open += 1;
      most = Math.max(most, open);
      const late = (request.offset / (384 * 1024)) % 2 === 1;
      for (let tick = 0; tick < (late ? 5 : 0); tick++) await new Promise(setImmediate);
      arrived.push(request.offset);
      try {
        return await transfers.receive(request);
      } finally {
        open -= 1;
      }
    },
    { projectPath: "/project", name: "video.mov", base64: bytes.toString("base64") },
    undefined,
    undefined,
    2,
  );
  assert.equal(most, 2);
  assert.equal(arrived[0], 0);
  assert.notDeepEqual(
    arrived,
    [...arrived].sort((a, b) => a - b),
  );
  assert.deepEqual(await fs.readFile(file.path), bytes);
});

test("a transfer waiting on its last step doesn't hold up another device's transfer", { timeout: 5000 }, async (t) => {
  const dataDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "attachment-transfers-")));
  const uploads = createMobileUploads({ dataDir });
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const transfers = createAttachmentTransfers({
    dataDir,
    upload: async (request, staged) => {
      if (request.name === "slow.bin") await held;
      return uploads.upload(request, staged);
    },
  });
  t.after(async () => {
    release();
    await transfers.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const slow = transfers.receive({ projectPath: "/p", name: "slow.bin", transferId: randomUUID(), offset: 0, totalBytes: 3, base64: "YWJj" });
  const other = { projectPath: "/p", name: "other.bin", transferId: randomUUID(), totalBytes: 6, base64: "YWJj" };
  assert.equal(await transfers.receive({ ...other, offset: 0 }), null);
  const file = await transfers.receive({ ...other, offset: 3 });
  assert.equal(await fs.readFile(file.path, "utf8"), "abcabc");
  release();
  assert.equal(await fs.readFile((await slow).path, "utf8"), "abc");
});

test("a finished transfer hands over its file instead of re-encoding it", async (t) => {
  const dataDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "attachment-transfers-")));
  const uploads = createMobileUploads({ dataDir });
  const handed = [];
  const transfers = createAttachmentTransfers({
    dataDir,
    upload: (request, staged) => {
      handed.push({ base64: request.base64, file: staged?.file });
      return uploads.upload(request, staged);
    },
  });
  t.after(async () => {
    await transfers.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const request = { projectPath: "/p", name: "a.bin", transferId: randomUUID(), totalBytes: 6 };
  await transfers.receive({ ...request, offset: 0, base64: "YWJj" });
  const file = await transfers.receive({ ...request, offset: 3, base64: "ZGVm" });
  assert.equal(handed.length, 1);
  assert.equal(handed[0].base64, undefined);
  assert.match(handed[0].file, /attachment-transfer-/);
  assert.equal(await fs.readFile(file.path, "utf8"), "abcdef");
  assert.equal((await fs.stat(file.path)).mode & 0o777, 0o600);
  assert.deepEqual(
    (await fs.readdir(dataDir)).filter((name) => name.startsWith("attachment-transfer-")),
    [],
  );
});
