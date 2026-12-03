const path = require("node:path");
const { createHash } = require("node:crypto");

const DAY = 86_400_000;
const DORMANT_DAYS = 14;
const RECENT_DAYS = 7;
const MAX_STATS = 3000;
const STAT_BATCH = 200;
const BUILD_DIRS = ["node_modules", ".next", ".turbo", "target"];

/**
 * Build folders of a project (node_modules, .next, .turbo, and target beside a Cargo.toml) as a "Review first" item: offered
 * once nothing tracked has changed for 14 days, locked with the reason when it has local edits or commits not sent, and
 * locked as "Edited this week" under 7 days. Between 7 and 14 days it is neither offered nor shown.
 */
function createProjectRules({ files, git, size, now }) {
  const exists = (file) =>
    files.stat(file).then(
      () => true,
      () => false,
    );
  const isDirectory = (file) =>
    files.lstat(file).then(
      (stat) => stat.isDirectory(),
      () => false,
    );

  /** The newest change in a project's tracked files; an even sample of at most 3000 files, across all paths, is enough to tell it is in use. */
  async function newestChange(project, listed) {
    const all = listed.split("\0").filter(Boolean);
    const step = Math.max(1, Math.ceil(all.length / MAX_STATS));
    const names = all.filter((_, index) => index % step === 0);
    let newest = 0;
    for (let at = 0; at < names.length; at += STAT_BATCH) {
      const times = await Promise.all(
        names.slice(at, at + STAT_BATCH).map((name) =>
          files.stat(path.join(project, name)).then(
            (stat) => stat.mtimeMs,
            () => 0,
          ),
        ),
      );
      newest = Math.max(newest, ...times);
    }
    return newest;
  }

  async function item(project, folders, lock, age = null) {
    return {
      id: `review:project:${createHash("sha256").update(project).digest("hex").slice(0, 12)}`,
      group: "review",
      title: path.basename(project),
      detail: lock ? lock : `${folders.map((folder) => path.basename(folder)).join(", ")} · untouched ${Math.floor(age)} days`,
      paths: folders,
      mode: "remove",
      bytes: await size(folders),
      on: false,
      lock,
    };
  }

  async function projectItem(project) {
    const folders = [];
    for (const name of BUILD_DIRS) {
      const folder = path.join(project, name);
      const belongs = name !== "target" || (await exists(path.join(project, "Cargo.toml")));
      if (belongs && (await isDirectory(folder))) folders.push(folder);
    }
    if (!folders.length) return null;
    const listed = await git(project, ["ls-files", "-z"]);
    if (listed === null) return null;
    const age = (now() - (await newestChange(project, listed))) / DAY;
    if (age < RECENT_DAYS) return item(project, folders, "Edited this week");
    if (age < DORMANT_DAYS) return null;
    const status = await git(project, ["status", "--porcelain"]);
    if (status === null || status.trim()) return item(project, folders, status === null ? "Can't read its git status" : "Has local edits", age);
    // No upstream, or no answer, counts as work that was not sent: a repository only on this computer is the one to keep.
    if (((await git(project, ["rev-list", "--count", "@{upstream}..HEAD"])) ?? "").trim() !== "0")
      return item(project, folders, "Has commits that were not sent", age);
    return item(project, folders, null, age);
  }

  return { projectItem };
}

module.exports = { createProjectRules };
