const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const LIMIT = 256 * 1024;

const under = (target, roots) => roots.some((root) => root && (target === root || target.startsWith(root + path.sep)));
const canonical = (roots) => Promise.all(roots.map((root) => fs.realpath(root).catch(() => null)));

async function inside(real, roots) {
  return under(real, await canonical(roots));
}

async function insideRoots(file, roots) {
  if (typeof file !== "string" || !path.isAbsolute(file)) return false;
  const real = await fs.realpath(file).catch(() => null);
  return real !== null && (await inside(real, roots));
}

async function openAttachment(file, roots, attached = []) {
  if (typeof file !== "string" || !path.isAbsolute(file)) throw new Error("Choose an attached file or a file in an open Worktree.");
  const real = await fs.realpath(file);
  const canonicalRoots = await canonical(roots);
  const granted = attached.includes(file) && !under(path.resolve(file), [...roots, ...canonicalRoots]);
  if (!under(real, canonicalRoots) && !granted) throw new Error("Choose an attached file or a file in an open Worktree.");
  if (!(await fs.stat(real)).isFile()) throw new Error("Only a regular file can be previewed.");
  const handle = await fs.open(real, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Only a regular file can be previewed.");
    return { handle, stat };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function readAttachment(file, roots, attached = []) {
  const { handle, stat } = await openAttachment(file, roots, attached);
  try {
    const buffer = Buffer.alloc(Math.min(stat.size, LIMIT + 1));
    let count = 0;
    while (count < buffer.length) {
      const { bytesRead } = await handle.read(buffer, count, buffer.length - count, count);
      if (!bytesRead) break;
      count += bytesRead;
    }
    const content = buffer.subarray(0, Math.min(count, LIMIT));
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(content, { stream: count > LIMIT });
    } catch {
      return { text: "", binary: true, truncated: false };
    }
    if (content.includes(0)) return { text: "", binary: true, truncated: false };
    return { text, binary: false, truncated: count > LIMIT };
  } finally {
    await handle.close();
  }
}
module.exports = { readAttachment, openAttachment, insideRoots };
