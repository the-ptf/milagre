const path = require("node:path");
const fs = require("node:fs/promises");
const { createReadStream } = require("node:fs");
const { Readable } = require("node:stream");
const { pathToFileURL } = require("node:url");
const { assetType, byteRange } = require("@milagre/shared/artifact-assets");
const EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp", ".svg", ".mp4", ".mov", ".webm", ".m4v", ".ogv"]);

// cannot expose another kind of file. Electron file fetch ignores Range, so stream those ranges here.
function createMediaHandler(fetch) {
  return async (request) => {
    try {
      const url = new URL(request.url);
      const file = url.searchParams.get("path");
      if (
        request.method !== "GET" ||
        url.protocol !== "milagre-media:" ||
        url.host !== "file" ||
        url.pathname !== "/" ||
        !file ||
        !path.isAbsolute(file) ||
        !EXTENSIONS.has(path.extname(file).toLowerCase())
      )
        return new Response(null, { status: 404 });
      const real = await fs.realpath(file);
      const ext = path.extname(real).toLowerCase();
      const stat = await fs.stat(real);
      if (!EXTENSIONS.has(ext) || !stat.isFile()) return new Response(null, { status: 404 });
      const range = request.headers.get("range");
      if (!range) return await fetch(pathToFileURL(real).href);
      const invalid = () => new Response(null, { status: 416, headers: { "Content-Range": `bytes */${stat.size}` } });
      const result = byteRange(range, stat.size);
      if (!result || result === "unsatisfiable") return invalid();
      const start = result.offset;
      const end = start + (result.length - 1);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return invalid();
      return new Response(/** @type {ReadableStream<Uint8Array>} */ (/** @type {unknown} */ (Readable.toWeb(createReadStream(real, { start, end })))), {
        status: 206,
        headers: {
          "Content-Range": `bytes ${start}-${end}/${stat.size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": String(end - start + 1),
          "Content-Type": assetType(real),
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  };
}
module.exports = { createMediaHandler };
