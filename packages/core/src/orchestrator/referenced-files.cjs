const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MAX_PATHS = 20;
const MAX_WORDS = 40;
const MAX_CHARS = 1000;
const START = /(?:^|[\s"'`(<[])((?:~\/|\/)[^\s/])/g;
const TRAILING = /[\s.,;:!?)\]}>"'`]+$/;
const PATH_LIKE = /^(?:~\/\S|\/[^/\s]+\/\S)/;

/**
 * The absolute or home paths a prompt names, each as the text from where it starts to the end of its line: a path may
 * hold spaces ("Application Support"), so where it ends is only known on a computer that has it (`resolvePath`).
 */
function pathMentions(text) {
  const found = new Set();
  for (const line of String(text ?? "").split("\n")) {
    for (const match of line.matchAll(START)) {
      const at = match.index + match[0].length - match[1].length;
      const rest = line.slice(at, at + MAX_CHARS);
      if (!PATH_LIKE.test(rest)) continue;
      found.add(
        rest
          .split(/(?<=\S)(?=\s)/)
          .slice(0, MAX_WORDS)
          .join(""),
      );
      if (found.size === MAX_PATHS) return [...found];
    }
  }
  return [...found];
}

/** The longest start of a mention that exists on this computer, with trailing punctuation dropped, else null. */
function resolvePath(mention, { home = os.homedir(), exists = fs.existsSync } = {}) {
  const ends = [mention.length];
  for (let index = mention.length - 1; index > 0; index -= 1) if (/\s/.test(mention[index]) && !/\s/.test(mention[index - 1])) ends.push(index);
  for (const end of ends) {
    const written = mention.slice(0, end).replace(TRAILING, "");
    if (!PATH_LIKE.test(written)) continue;
    const full = written.startsWith("~/") ? path.join(home, written.slice(2)) : written;
    if (exists(full)) return full;
  }
  return null;
}

const inside = (file, folder) => Boolean(folder) && (file === folder || file.startsWith(`${folder.replace(/\/+$/, "")}/`));

/**
 * The files a task names that matter for where it runs, and whether each is on this computer. Files inside the task's
 * Project travel with Git, so they don't count.
 */
function referencedFiles(texts, projectPath, options) {
  const mentions = pathMentions(texts.filter((text) => typeof text === "string").join("\n"));
  return mentions
    .map((mention) => ({ mention, file: resolvePath(mention, options) }))
    .filter(({ file }) => !file || !inside(file, projectPath))
    .map(({ mention, file }) => ({ mention, here: Boolean(file) }));
}

/** Which of the mentions another computer sent exist here, in the order sent. */
function heldFiles(request, options) {
  const paths = request?.paths;
  if (!Array.isArray(paths) || paths.length > MAX_PATHS || !paths.every((entry) => typeof entry === "string" && entry.length <= MAX_CHARS))
    throw new Error("Send at most 20 paths.");
  return { held: paths.map((mention) => PATH_LIKE.test(mention) && resolvePath(mention, options) !== null) };
}

module.exports = { pathMentions, resolvePath, referencedFiles, heldFiles };
