const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { z } = require("zod");

const COMMENTS = "comments";
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PAGE_ANCHOR =
  /^(?:#[A-Za-z][\w-]{0,63}|[A-Za-z][A-Za-z0-9-]{0,40}:\d{1,5})(?:\/[A-Za-z][A-Za-z0-9-]{0,40}:\d{1,5}){0,40}@(?:0|1|0?\.\d{1,4}),(?:0|1|0?\.\d{1,4})$/;
const MAX_COMMENTS = 2000;
const MAX_REPLIES = 100;
const MAX_QUOTE = 400;
const COMMENT_ID = /^[a-f0-9]{8}$/;
const LAYER_ID = /^[a-zA-Z][a-zA-Z0-9_.-]{0,95}$/;
const FORMAT_MISMATCH = "Artifacts and Designs use separate formats. Create a new id instead of changing formats.";

const oneLine = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const fraction = (value) => (typeof value === "number" && value >= 0 && value <= 1 ? value : undefined);
const commentText = (value) => (typeof value === "string" ? value.trim().slice(0, 4000) : "");

function area(comment, x, y) {
  const w = fraction(comment.w);
  const h = fraction(comment.h);
  if (x === undefined || y === undefined || !w || !h) return {};
  const fit = (size, at) => Math.round(Math.min(size, 1 - at) * 1e4) / 1e4;
  return { w: fit(w, x), h: fit(h, y) };
}

function incomingComment(comment) {
  const design = comment?.design;
  if (!design || typeof design.id !== "string" || !ID.test(design.id) || !Number.isInteger(design.version)) throw Error("A comment names its design.");
  const text = commentText(comment.text);
  if (!text) throw Error("A comment needs its text.");
  if (comment.nodeId !== undefined && (typeof comment.nodeId !== "string" || !LAYER_ID.test(comment.nodeId)))
    throw Error("A comment's layer id must use letters, numbers, dots, underscores or dashes and start with a letter.");
  const near = oneLine(typeof comment.near === "string" ? comment.near.replace(/"/g, " ") : "", 120);
  const quote = oneLine(comment.quote, MAX_QUOTE);
  const anchor = typeof comment.anchor === "string" && PAGE_ANCHOR.test(comment.anchor) ? comment.anchor : "";
  const tab =
    typeof comment.tab?.id === "string" && ID.test(comment.tab.id)
      ? {
          id: comment.tab.id,
          title:
            String(comment.tab.title ?? comment.tab.id)
              .trim()
              .slice(0, 60) || comment.tab.id,
        }
      : null;
  const x = fraction(comment.x);
  const y = fraction(comment.y);
  const placed = x !== undefined && y !== undefined;
  return {
    id: typeof comment.id === "string" && COMMENT_ID.test(comment.id) ? comment.id : randomUUID().replace(/-/g, "").slice(0, 8),
    design: { id: design.id, version: design.version, title: String(design.title ?? design.id).slice(0, 120) },
    ...(comment.nodeId === undefined ? {} : { nodeId: comment.nodeId }),
    ...(placed ? { x, y, ...area(comment, x, y) } : {}),
    ...(near ? { near } : {}),
    ...(quote ? { quote } : {}),
    ...(anchor ? { anchor } : {}),
    ...(tab ? { tab } : {}),
    text,
    createdAt: Date.now(),
  };
}

/**
 * The comments the user left on a Chat's designs and Artifact page, kept in one `comments` file beside the designs:
 * what the user sent, the replies on each (the user's and the agent's) and whether it is resolved. A deleted one stays
 * as an empty tombstone with `deletedAt`, so a viewer still showing it from the Chat's messages knows to drop it.
 */
function createCommentStore({ chat, serial, load, formatOf, checkFormat }) {
  const store = {
    addComments: (request) =>
      serial(async () => {
        const folder = await chat(request?.chatId);
        const incoming = Array.isArray(request?.comments) ? request.comments : [];
        if (!incoming.length || incoming.length > 50) throw Error("Send between 1 and 50 comments at once.");
        const added = incoming.map(incomingComment);
        for (const comment of added) await commentDesign(folder, comment, { retained: true });
        const kept = await readComments(folder);
        const seen = new Set(kept.map((comment) => comment.id));
        const fresh = added.filter((comment) => {
          if (seen.has(comment.id)) return false;
          seen.add(comment.id);
          return true;
        });
        await writeComments(folder, [...kept, ...fresh].slice(-MAX_COMMENTS));
        return added;
      }),
    comments: (request) =>
      serial(async () => {
        const folder = await chat(request?.chatId);
        checkFormat(request.format);
        const comments = await readComments(folder);
        const visible = await Promise.all(
          comments.map((comment) =>
            commentDesign(folder, comment, { format: request.format }).then(
              () => true,
              () => false,
            ),
          ),
        );
        return comments.filter((_comment, index) => visible[index]);
      }),
    resolveComment: (request, { assertActive } = {}) =>
      change(request, assertActive, (comment) => {
        const note = typeof request?.note === "string" ? request.note.trim().slice(0, 2000) : "";
        if (!note) throw Error("Say how the comment was resolved.");
        const at = Date.now();
        comment.resolved = { note, at };
        reply(comment, { from: "agent", text: note, at });
      }),
    replyComment: (request, { assertActive, from = "agent" } = {}) =>
      change(request, assertActive, (comment) => {
        const text = commentText(request?.text);
        if (!text) throw Error("A reply needs its text.");
        reply(comment, { from, text, at: Date.now() });
        if (from === "user") delete comment.resolved;
      }),
    updateComment: (request) =>
      change(request, undefined, (comment) => {
        if (request?.text !== undefined) {
          const text = commentText(request.text);
          if (!text) throw Error("A comment needs its text.");
          comment.text = text;
          comment.editedAt = Date.now();
        }
        if (request?.resolved === true && !comment.resolved) comment.resolved = { note: "", at: Date.now(), by: "user" };
        if (request?.resolved === false) delete comment.resolved;
      }),
    deleteComment: (request) =>
      serial(async () => {
        const folder = await chat(request?.chatId);
        const all = await readComments(folder);
        const comment = all.find((item) => item.id === request?.id && !item.deletedAt);
        if (!comment) throw Error(`No comment ${request?.id} in this Chat.`);
        comment.deletedAt = Date.now();
        comment.text = "";
        delete comment.replies;
        await writeComments(folder, all);
        return { id: comment.id };
      }),
    async forgetDesign(folder, id) {
      const comments = await readComments(folder);
      const kept = comments.filter((comment) => comment.design?.id !== id);
      if (kept.length !== comments.length) await writeComments(folder, kept);
    },
  };
  return store;

  function reply(comment, entry) {
    comment.replies = [...(Array.isArray(comment.replies) ? comment.replies : []), entry].slice(-MAX_REPLIES);
  }
  function change(request, assertActive, edit) {
    return serial(async () => {
      await assertActive?.();
      const folder = await chat(request?.chatId);
      const all = await readComments(folder);
      const comment = all.find((item) => item.id === request?.id && !item.deletedAt);
      if (!comment) throw Error(`No comment ${request?.id} in this Chat. List them with artifact_comments.`);
      await commentDesign(folder, comment, { format: request.format });
      edit(comment);
      await writeComments(folder, all, assertActive);
      return comment;
    });
  }
  async function commentDesign(folder, comment, { retained = false, format } = {}) {
    const artifact = await load(folder, comment.design.id);
    if (!artifact) throw Error("This comment's design is no longer available.");
    checkFormat(format);
    if (format && formatOf(artifact.versions.at(-1)) !== format) throw Error(FORMAT_MISMATCH);
    if (!Number.isSafeInteger(comment.design.version) || comment.design.version < 1 || comment.design.version > artifact.versions.at(-1).version)
      throw Error("This comment's design version is not available.");
    if (formatOf(artifact.versions.at(-1)) === "html") return;
    const version = artifact.versions.find((item) => item.version === comment.design.version);
    if (!version && (retained || comment.design.version >= artifact.versions[0].version)) throw Error("This comment's design version is no longer kept.");
  }
  async function readComments(folder) {
    try {
      const saved = JSON.parse(await fs.readFile(path.join(folder, COMMENTS), "utf8"));
      return Array.isArray(saved) ? saved : [];
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }
  async function writeComments(folder, comments, assertActive) {
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    const file = path.join(folder, COMMENTS);
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, JSON.stringify(comments), { mode: 0o600 });
      await assertActive?.();
      await fs.rename(temporary, file);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }
}

const COMMENT_TOOLS = ["artifact_comments", "artifact_reply_comment", "artifact_resolve_comment"];

function artifactCommentToolDefinitions(chatId, api, authorization) {
  return [
    {
      name: "artifact_comments",
      description:
        "List the comments the user left on this Chat's designs and HTML artifacts, the open ones unless you ask for all. Each has an id, its original design version, optional nodeId identifying its layer, where on it the user pinned it (x and y as fractions of the design's screen; w and h when they marked an area), the text they highlighted (quote, on an artifact page), its text and the replies on it, the user's and yours. Comments remain available after their old preview is pruned. Read the latest design before editing the named layer; the pin coordinates describe the original version, not the current layout.",
      input: { all: z.boolean().optional() },
      readOnly: true,
      run: async ({ all }) => JSON.stringify((await api.comments({ chatId })).filter((comment) => !comment.deletedAt && (all || !comment.resolved))),
    },
    {
      name: "artifact_reply_comment",
      description:
        "Reply on one of the user's comments on a design or HTML artifact without resolving it: answer their question, or say what you are about to change. The reply shows under their comment. To close it once addressed, use artifact_resolve_comment instead.",
      input: { id: z.string().regex(COMMENT_ID), text: z.string().min(1).max(4000) },
      readOnly: false,
      run: async (args) => JSON.stringify(await api.replyComment({ chatId, ...args }, authorization)),
    },
    {
      name: "artifact_resolve_comment",
      description:
        "Mark one of the user's comments on a design or HTML artifact resolved once you have addressed it (usually after showing a revised version), with a short note on what you changed. The note shows as your reply under the comment, and the pin leaves the canvas. The comment's id is in the user's message, or from artifact_comments.",
      input: { id: z.string().regex(COMMENT_ID), note: z.string().min(1).max(2000) },
      readOnly: false,
      run: async (args) => JSON.stringify(await api.resolveComment({ chatId, ...args }, authorization)),
    },
  ];
}

module.exports = { createCommentStore, artifactCommentToolDefinitions, COMMENTS, COMMENT_TOOLS };
