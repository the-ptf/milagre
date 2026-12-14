const fs = require("node:fs/promises");
const path = require("node:path");
const { isLinkScopeKey, scopeKey, validLinkId } = require("@milagre/shared/chat-scopes");
const { scopeRootsVia } = require("./media-access.cjs");

const ATTACHED = new Set(["chat:send", "chat:edit", "link:send"]);
const inside = (root, target) => target === root || target.startsWith(root + path.sep);
const refused = (message) => Object.assign(new Error(message), { status: 403, code: "NOT_AVAILABLE_REMOTELY" });
const OUTSIDE = "Attach a file from this Chat's Worktrees or upload it first.";
const KEPT_OPERATIONS = 512;
const carriesFiles = (request) => Boolean(request?.files?.length || request?.images?.some?.((image) => image?.path !== undefined));

function operationOf(method, request) {
  if (method === "link:send" && typeof request?.operationId === "string" && request.operationId) return `link\0${request.linkId}\0${request.operationId}`;
  if (method === "chat:send" && typeof request?.clientMessageId === "string" && request.clientMessageId)
    return `chat\0${request.projectPath}\0${request.clientMessageId}`;
  return null;
}

function scopeOf(method, request) {
  if (method !== "link:send") return request?.projectPath;
  return validLinkId(request?.linkId) ? scopeKey({ kind: "link", linkId: request.linkId }) : null;
}

/**
 * Where a file another device attaches may be: an open Worktree of the Chat's Project or Link, its Chat images, or
 * the folder uploads land in. The device can't name any other file on this computer. The request goes on with each
 * file's real path, so the Chat's grant names the file that passed, not a link someone can point elsewhere later.
 * A send this caller already got accepted goes on as it was accepted, so its retry answers even after a file is gone.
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
  const accepted = new Map();
  const keyOf = (method, request, caller) => {
    const operation = operationOf(method, request);
    return operation && `${caller}\0${operation}`;
  };
  const targetOf = (method, request) => JSON.stringify([scopeOf(method, request), request?.sessionId ?? null]);
  const fits = (sent, method, request) =>
    sent.target === targetOf(method, request) &&
    sent.files.length === (request?.files ?? []).length &&
    sent.images.length === (request?.images ?? []).length &&
    sent.images.every((file, index) => (file === null) === (request.images[index]?.path === undefined));
  const replay = (sent, request) => {
    const replayed = { ...request };
    if (request.files) replayed.files = [...sent.files];
    if (request.images) replayed.images = request.images.map((image, index) => (sent.images[index] === null ? image : { ...image, path: sent.images[index] }));
    return replayed;
  };
  async function check(method, args, caller = "") {
    if (!ATTACHED.has(method)) return args;
    const request = args?.[0];
    const sent = accepted.get(keyOf(method, request, caller));
    if (sent && fits(sent, method, request)) return [replay(sent, request), ...args.slice(1)];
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
  }
  check.accepted = (method, args, caller = "") => {
    const key = keyOf(method, args?.[0], caller);
    if (!key || !ATTACHED.has(method) || !carriesFiles(args[0])) return;
    accepted.delete(key);
    accepted.set(key, {
      target: targetOf(method, args[0]),
      files: [...(args[0].files ?? [])],
      images: (args[0].images ?? []).map((image) => (image?.path === undefined ? null : image.path)),
    });
    if (accepted.size > KEPT_OPERATIONS) accepted.delete(accepted.keys().next().value);
  };
  check.settled = async (method, args, caller = "") => {
    const request = args?.[0];
    if (method !== "chat:send" || !accepted.has(keyOf(method, request, caller))) return null;
    return call("chat:send-status", [request.projectPath, request.clientMessageId]).catch(() => null);
  };
  return check;
}

module.exports = { createAttachmentCheck };
