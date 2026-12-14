const fs = require("node:fs");
const path = require("node:path");
const { ORCHESTRATOR_MAX_VIDEOS, normalizeOrchestratorVideos } = require("@milagre/shared/orchestrator");

/** Videos sent to Angelo, each a file the host saved under its uploads folder, so a client can't hand a task any other file. */
function checkedVideos(videos, root) {
  if (videos === undefined || videos === null) return [];
  if (!Array.isArray(videos)) throw new Error("Videos must be an array.");
  if (videos.length > ORCHESTRATOR_MAX_VIDEOS) throw new Error(`Attach at most ${ORCHESTRATOR_MAX_VIDEOS} videos.`);
  const checked = normalizeOrchestratorVideos(videos);
  if (checked.length !== videos.length) throw new Error("A video is missing its name or file. Record it again.");
  for (const video of checked) {
    const inside = typeof root === "string" && root && path.resolve(video.path) === video.path && video.path.startsWith(root + path.sep);
    if (!inside || !fs.statSync(video.path, { throwIfNoEntry: false })?.isFile())
      throw new Error(`${video.name} is no longer on this computer. Record it again.`);
  }
  return checked;
}

/** The prompt with the videos' paths after it, so routing keeps the task on the computer that has them and its Chat can open them. */
function withVideos(prompt, videos) {
  return videos.length ? `${prompt}\n\nAttached videos:\n${videos.map((video) => video.path).join("\n")}` : prompt;
}

module.exports = { checkedVideos, withVideos };
