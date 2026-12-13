const fs = require("node:fs/promises");
const path = require("node:path");
const { isLinkScopeKey } = require("@milagre/shared/chat-scopes");
const { scopeRootsVia } = require("./media-access.cjs");

const ATTACHED = new Set(["chat:send", "chat:edit"]);
const inside = (root, target) => target === root || target.startsWith(root + path.sep);
const refused = (message) => Object.assign(new Error(message), { status: 403, code: "NOT_AVAILABLE_REMOTELY" });
const OUTSIDE = "Attach a file from this Chat's Worktrees or upload it first.";

/**
 * Where a file another device attaches may be: an open Worktree of the Chat's Project or Link, its Chat images, or
 * the folder uploads land in. The device can't name any other file on this computer.
 */
function createAttachmentCheck({ dataDir, call }) {
  const worktrees = scopeRootsVia({ dataDir, call });
  async function roots(scope, fresh) {
    const found = await (fresh ? worktrees.fresh(scope) : worktrees(scope));
    const own = isLinkScopeKey(scope) ? [] : [scope, path.join(scope, ".milagre", "images")];
    const candidates = [...found, ...own, path.join(dataDir, "mobile-attachments")].filter((root) => typeof root === "string" && path.isAbsolute(root));
    return (await Promise.all(candidates.map((root) => fs.realpath(root).catch(() => null)))).filter(Boolean);
  }
  async function allowed(scope, file) {
    if (typeof file !== "string" || !path.isAbsolute(file) || file.includes("\0")) return false;
    const real = await fs.realpath(file).catch(() => null);
    if (!real) return false;
    if ((await roots(scope, false)).some((root) => inside(root, real))) return true;
    return (await roots(scope, true)).some((root) => inside(root, real));
  }
  return async function check(method, args) {
    if (!ATTACHED.has(method)) return;
    const request = args?.[0];
    const files = Array.isArray(request?.files) ? request.files : [];
    const images = (Array.isArray(request?.images) ? request.images : []).filter((image) => image?.path !== undefined).map((image) => image.path);
    if (!files.length && !images.length) return;
    const scope = request?.projectPath;
    if (typeof scope !== "string" || !(isLinkScopeKey(scope) || path.isAbsolute(scope))) throw refused(OUTSIDE);
    for (const file of [...files, ...images]) if (!(await allowed(scope, file))) throw refused(OUTSIDE);
  };
}

module.exports = { createAttachmentCheck };
