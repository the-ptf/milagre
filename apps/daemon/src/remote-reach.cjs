const fs = require("node:fs/promises");
const path = require("node:path");
const { isLinkScopeKey, scopeKey, validLinkId } = require("@milagre/shared/chat-scopes");
const { scopeRootsVia } = require("./media-access.cjs");

const ATTACHED = new Set(["chat:send", "chat:edit", "link:send"]);
const inside = (root, target) => target === root || target.startsWith(root + path.sep);
const refused = (message) => Object.assign(new Error(message), { status: 403, code: "NOT_AVAILABLE_REMOTELY" });
const OUTSIDE = "Attach a file from this Chat's Worktrees or upload it first.";

function scopeOf(method, request) {
  if (method !== "link:send") return request?.projectPath;
  return validLinkId(request?.linkId) ? scopeKey({ kind: "link", linkId: request.linkId }) : null;
}

/**
 * Where a file another device attaches may be: an open Worktree of the Chat's Project or Link, its Chat images, or
 * the folder uploads land in. The device can't name any other file on this computer. The request goes on with each
 * file's real path, so the Chat's grant names the file that passed, not a link someone can point elsewhere later.
 */
function createAttachmentCheck({ dataDir, call }) {
  const worktrees = scopeRootsVia({ dataDir, call });
  async function roots(scope, fresh) {
    const found = await (fresh ? worktrees.fresh(scope) : worktrees(scope));
    const own = isLinkScopeKey(scope) ? [] : [scope, path.join(scope, ".milagre", "images")];
    const candidates = [...found, ...own, path.join(dataDir, "mobile-attachments")].filter((root) => typeof root === "string" && path.isAbsolute(root));
    return (await Promise.all(candidates.map((root) => fs.realpath(root).catch(() => null)))).filter(Boolean);
  }
  async function realInside(scope, file) {
    if (typeof file !== "string" || !path.isAbsolute(file) || file.includes("\0")) throw refused(OUTSIDE);
    const real = await fs.realpath(file).catch(() => null);
    if (!real) throw refused(OUTSIDE);
    if ((await roots(scope, false)).some((root) => inside(root, real))) return real;
    if ((await roots(scope, true)).some((root) => inside(root, real))) return real;
    throw refused(OUTSIDE);
  }
  return async function check(method, args) {
    if (!ATTACHED.has(method)) return args;
    const request = args?.[0];
    if ((request?.files != null && !Array.isArray(request.files)) || (request?.images != null && !Array.isArray(request.images))) throw refused(OUTSIDE);
    const files = request?.files ?? [];
    const images = request?.images ?? [];
    if (!files.length && !images.some((image) => image?.path !== undefined)) return args;
    const scope = scopeOf(method, request);
    if (typeof scope !== "string" || !(isLinkScopeKey(scope) || path.isAbsolute(scope))) throw refused(OUTSIDE);
    const checked = { ...request };
    if (request.files) {
      checked.files = [];
      for (const file of files) checked.files.push(await realInside(scope, file));
    }
    if (request.images) {
      checked.images = [];
      for (const image of images) checked.images.push(image?.path === undefined ? image : { ...image, path: await realInside(scope, image.path) });
    }
    return [checked, ...args.slice(1)];
  };
}

module.exports = { createAttachmentCheck };
