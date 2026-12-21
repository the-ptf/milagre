const assert = require("node:assert/strict");
const { test } = require("node:test");
const { MAX_ATTEMPTS, retryPublish } = require("./retry-publish.cjs");

const step = { name: "Build" };
const built = { name: "linux", conclusion: "success", runner_id: 7, steps: [step] };
const noRunner = { name: "macos / package-macos (arm64)", conclusion: "cancelled", runner_id: 0, steps: [] };
const brokenBuild = { name: "macos / package-macos (arm64)", conclusion: "failure", runner_id: 8, steps: [step] };
const publish = (conclusion) => ({ name: "publish", conclusion, runner_id: null, steps: [] });
const starved = { conclusion: "failure", jobs: [built, noRunner, publish("skipped")] };
const shipped = { conclusion: "success", jobs: [built, publish("success")] };

async function play(attempts, first = 1) {
  let attempt = first;
  let reruns = 0;
  let pending = 0;
  const current = () => attempts[Math.min(attempt - first, attempts.length - 1)];
  const run = await retryPublish({
    readRun: async () => ({ run_attempt: attempt, status: pending ? "queued" : "completed", conclusion: pending ? null : current().conclusion }),
    readJobs: async () => current().jobs,
    rerun: async () => {
      reruns++;
      attempt++;
      pending = 2;
    },
    wait: async () => {
      pending--;
    },
    log: () => {},
  });
  return { reruns, conclusion: run.conclusion };
}

test("a release whose macOS builds never got a runner is rerun until it ships", async () => {
  assert.deepEqual(await play([starved, starved, shipped]), { reruns: 2, conclusion: "success" });
});

test("retries stop at the attempt limit, counting reruns made by hand", async () => {
  assert.deepEqual(await play([starved]), { reruns: MAX_ATTEMPTS - 1, conclusion: "failure" });
  assert.deepEqual(await play([starved], MAX_ATTEMPTS), { reruns: 0, conclusion: "failure" });
});

test("a build that ran and failed is not retried", async () => {
  assert.equal((await play([{ conclusion: "failure", jobs: [built, brokenBuild, publish("skipped")] }])).reruns, 0);
});

test("a run someone cancelled is not retried", async () => {
  assert.equal((await play([{ ...starved, conclusion: "cancelled" }])).reruns, 0);
});

test("a beta that shipped without a platform is not retried, since its tag exists", async () => {
  assert.equal((await play([{ conclusion: "failure", jobs: [{ ...noRunner, name: "windows" }, publish("success")] }])).reruns, 0);
});
