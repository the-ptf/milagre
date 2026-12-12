const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MAX_FILES = 20;
const MAX_ENDS = 5;
const MAX_PATHS = MAX_FILES * MAX_ENDS;
const MAX_CHARS = 1000;
const START = /(?:^|[\s"'`(<[])((?:~[\\/]|[\\/]|[A-Za-z]:[\\/])[^\s\\/])/g;
const QUOTES = new Set(['"', "'", "`"]);
const CLOSING = { '"': '"', "'": "'", "`": "`", "(": ")", "<": ">", "[": "]" };
const TRAILING = /[\s.,;:!?)\]}>"'`]+$/;
const PATH_LIKE = /^(?:~[\\/]\S|[\\/][^\\/\s]+[\\/]\S|[A-Za-z]:[\\/]\S)/;
const SEPARATOR = /[\\/]/;

/**
 * Where a path written without quotes may end, up to the next path on its line: after any word with a separator, or
 * one word later ("New Folder.pdf"). A path may hold spaces, so only a computer that has it knows which end is right.
 * Its file is the longest end at a word with a separator, so two files in one spaced folder stay two.
 */
function possibleEnds(span) {
  const ends = [];
  let file = null;
  let written = "";
  let previous = "";
  for (const word of span.split(/(?<=\S)(?=\s)/)) {
    written += word;
    const candidate = written.replace(TRAILING, "");
    const separated = SEPARATOR.test(word);
    if (PATH_LIKE.test(candidate) && (separated || (SEPARATOR.test(previous) && !TRAILING.test(previous)))) {
      ends.unshift(candidate);
      if (separated) file = candidate;
    }
    previous = word;
  }
  return { ends: [...new Set(ends)].slice(0, MAX_ENDS), file };
}

/** The files a prompt names, each as the paths it could be (longest first); a path in quotes or backticks is exactly what's quoted. */
function fileMentions(text) {
  const found = new Map();
  for (const line of String(text ?? "").split("\n")) {
    const starts = [...line.matchAll(START)].map((match) => ({ at: match.index + match[0].length - match[1].length, opener: match[0][0] }));
    starts.forEach(({ at, opener }, index) => {
      const closed = CLOSING[opener] ? line.indexOf(CLOSING[opener], at) : -1;
      const end = Math.min(closed > at ? closed : line.length, starts[index + 1]?.at ?? line.length, at + MAX_CHARS);
      const span = line.slice(at, end);
      const quoted = QUOTES.has(opener) && end === closed;
      const { ends, file } = quoted ? { ends: PATH_LIKE.test(span) ? [span] : [], file: span } : possibleEnds(span);
      if (found.has(file)) found.set(file, [...new Set([...ends, ...found.get(file)])].slice(0, MAX_ENDS));
      else if (ends.length && found.size < MAX_FILES) found.set(file, ends);
    });
  }
  return [...found.values()];
}

const expand = (written, home) => (/^~[\\/]/.test(written) ? path.join(home, written.slice(2)) : written);

function exists(written, { home = os.homedir(), exists: check = fs.existsSync } = {}) {
  return PATH_LIKE.test(written) && check(expand(written, home));
}

/** The files a task names and whether each is on this computer. */
function referencedFiles(texts, options) {
  return fileMentions(texts.filter((text) => typeof text === "string").join("\n")).map((paths) => ({
    paths,
    here: paths.some((written) => exists(written, options)),
  }));
}

/** Which of the paths another computer sent exist here, in the order sent. */
function heldFiles(request, options) {
  const paths = request?.paths;
  if (!Array.isArray(paths) || paths.length > MAX_PATHS || !paths.every((entry) => typeof entry === "string" && entry.length <= MAX_CHARS))
    throw new Error(`Send at most ${MAX_PATHS} paths.`);
  return { held: paths.map((written) => exists(written, options)) };
}

module.exports = { fileMentions, referencedFiles, heldFiles };
