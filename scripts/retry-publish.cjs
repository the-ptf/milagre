const { execFileSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");

const MAX_ATTEMPTS = 5;
const POLL_MS = 60_000;

const neverGotRunner = (job) => ["cancelled", "failure"].includes(job.conclusion) && !job.runner_id && job.steps.length === 0;

/** Retries only a release that shipped nothing because GitHub assigned no runner to one of its builds. */
function shouldRetry(run, jobs) {
  if (run.status !== "completed" || run.conclusion !== "failure" || run.run_attempt >= MAX_ATTEMPTS) return false;
  return jobs.find((job) => job.name === "publish")?.conclusion === "skipped" && jobs.some(neverGotRunner);
}

async function retryPublish({ readRun, readJobs, rerun, wait, log }) {
  let run = await readRun();
  while (shouldRetry(run, await readJobs())) {
    const attempt = run.run_attempt;
    log(`Attempt ${attempt} of ${MAX_ATTEMPTS} got no runner; rerunning the failed jobs.`);
    await rerun();
    do {
      await wait();
      run = await readRun();
    } while (run.run_attempt === attempt || run.status !== "completed");
  }
  log(`Attempt ${run.run_attempt} ended as ${run.conclusion}; nothing to retry.`);
  return run;
}

module.exports = { MAX_ATTEMPTS, retryPublish, shouldRetry };

if (require.main === module) {
  const runPath = `repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.RUN_ID}`;
  const gh = (...args) => execFileSync("gh", ["api", ...args], { encoding: "utf8" });
  retryPublish({
    readRun: () => JSON.parse(gh(runPath)),
    readJobs: () => JSON.parse(gh(`${runPath}/jobs?per_page=100`)).jobs,
    rerun: () => gh("--method", "POST", `${runPath}/rerun-failed-jobs`),
    wait: () => delay(POLL_MS),
    log: console.log,
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
