import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { generateKeyPair, SignJWT } from "jose";
import { memoryUsed, power } from "../agent/report-load.mjs";
import { decodeJoinCode } from "../../../scripts/runner-join/steps.mjs";
import { accessCheck, type Caller } from "./access.ts";
import { github } from "./github.ts";
import { loadStore, parseLoadReport, type LoadReport } from "./load.ts";
import { consoleService } from "./service.ts";
import { toUpdates, updates, type UpdateCore } from "./updates.ts";

const ORIGIN = "https://console.example";
const NOW = Date.UTC(2026, 11, 15, 12);
const GB = 1024 ** 3;
const report: LoadReport = {
  computer: "mbp",
  cpu: 40,
  memoryUsed: 20 * GB,
  memoryTotal: 36 * GB,
  diskFree: 200 * GB,
  diskTotal: 994 * GB,
  battery: 100,
  pluggedIn: true,
  chip: "Apple M4 Max",
};

function sqlite() {
  const database = new DatabaseSync(":memory:");
  return loadStore({ run: (query, ...values) => database.prepare(query).all(...values) as Record<string, string | number | null>[] });
}

const row = (id: number, extra: object = {}) => ({
  id: `00000000-0000-7000-8000-00000000000${id}`,
  revision: 1,
  scope_key: "ios-a",
  platform: "ios",
  enabled: true,
  message: `Fix ${id} (release/native-1 877f31cab)`,
  fingerprint_hash: "d069c6a3b05d",
  label: id,
  created_at_ms: NOW - id,
  ...extra,
});

const job = (extra: object) => ({
  name: "Release ios",
  status: "completed",
  conclusion: "success",
  started_at: "2026-12-15T11:40:00Z",
  completed_at: "2026-12-15T11:59:00Z",
  runner_name: "mbp",
  html_url: "https://github.com/job",
  steps: [],
  ...extra,
});
const run = (id: number, extra: object = {}) => ({
  id,
  name: "CI",
  display_title: `Run ${id}`,
  head_branch: "main",
  head_sha: "6ae483d9c0b1e2f3a4b5c6d7e8f90a1b2c3d4e5f",
  status: "in_progress",
  conclusion: null,
  created_at: "2026-12-15T11:40:00Z",
  html_url: "https://github.com/run",
  pull_requests: [],
  ...extra,
});

function setup(
  caller: Caller | null = { kind: "person" },
  loadToken: { clientId: string; clientSecret: string } | null = { clientId: "id.access", clientSecret: "secret" },
) {
  const asked: string[] = [];
  const turned: unknown[] = [];
  let time = NOW;
  const answers: Record<string, unknown> = {
    "runners?per_page=100": { runners: [{ id: 7, name: "mbp", status: "online", busy: true }] },
    "runs?per_page=50&status=in_progress": { workflow_runs: [run(1)] },
    "runs?per_page=50&status=queued": { workflow_runs: [] },
    "runs?per_page=50&status=pending": { workflow_runs: [] },
    "runs?per_page=50&status=waiting": { workflow_runs: [run(2, { status: "waiting", name: "Mobile release" })] },
    "runs/1/jobs?per_page=100": {
      jobs: [
        job({
          status: "in_progress",
          conclusion: null,
          completed_at: null,
          steps: [
            { name: "Install", status: "completed" },
            { name: "Archive", status: "in_progress" },
            { name: "Upload", status: "queued" },
          ],
        }),
        job({ name: "smoke", conclusion: "skipped", runner_name: null }),
        job({ name: "unit", runner_name: "GitHub Actions 12" }),
      ],
    },
    "runs/2/jobs?per_page=100": { jobs: [] },
    "workflows/mobile-release.yml/runs?per_page=8": {
      workflow_runs: [run(3, { status: "completed", conclusion: "success" }), run(4, { status: "completed", conclusion: "failure" })],
    },
    "runs/3/jobs?per_page=100": { jobs: [job({})] },
    "runs/4/jobs?per_page=100": { jobs: [] },
    "runners/registration-token": { token: "AREG123", expires_at: "2026-12-15T13:00:00Z" },
  };
  const core: UpdateCore = {
    listReleases: async () => [row(1)] as never,
    updateReleasePolicy: async (input) => {
      if (input.expectedRevision !== 1) throw Object.assign(new Error("stale"), { code: "VERSION_CONFLICT" });
      turned.push(input);
    },
  };
  const load = sqlite();
  const methods: string[] = [];
  const handle = consoleService({
    origin: ORIGIN,
    repository: "owner/repo",
    loadToken,
    identify: async () => caller,
    github: github("owner/repo", "token", async (url, init) => {
      const path = String(url).split("/actions/")[1]!;
      asked.push(path);
      methods.push(`${init?.method} ${path}`);
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      return path in answers ? Response.json(answers[path]) : new Response("", { status: 404 });
    }),
    load,
    updates: () => updates(core),
    page: async () => new Response("page"),
    now: () => time,
  });
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = { origin: ORIGIN }) =>
    handle(new Request(`${ORIGIN}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { call, load, asked, methods, turned, pass: (ms: number) => (time += ms), answers };
}

test("the Runners page joins each computer's runner, job, load and finished builds, and shows what waits for approval", async () => {
  const { call, load } = setup();
  load.save(report, NOW);
  load.save({ ...report, computer: "studio" }, NOW);
  const { computers, runs } = await (await call("GET", "/api/runners")).json();
  const [mbp, studio] = computers;
  assert.deepEqual([mbp.name, mbp.online, mbp.busy, mbp.load.latest.cpu, mbp.load.points.length], ["mbp", true, true, 40, 1]);
  assert.deepEqual(mbp.job.step, { name: "Archive", done: 1, total: 3 });
  assert.equal(mbp.job.run.title, "Run 1");
  assert.deepEqual(
    mbp.finished.map((item: { run: { title: string } }) => item.run.title),
    ["Run 3"],
  );
  assert.deepEqual([studio.name, studio.online], ["studio", null], "a computer that only reports its load is not a runner");
  assert.deepEqual(
    runs.map((item: { state: string }) => item.state),
    ["approval", "running"],
  );
  assert.deepEqual(
    runs[1].jobs.map((item: { name: string; runner: string | null }) => [item.name, item.runner]),
    [
      ["Release ios", "mbp"],
      ["unit", null],
    ],
  );
});

test("a queued run counts as running once one of its jobs has started", async () => {
  const { call, answers } = setup();
  answers["runs?per_page=50&status=queued"] = { workflow_runs: [run(4, { status: "queued" }), run(5, { status: "queued" })] };
  answers["runs/4/jobs?per_page=100"] = { jobs: [job({}), job({ status: "queued", conclusion: null })] };
  answers["runs/5/jobs?per_page=100"] = { jobs: [job({ status: "queued", conclusion: null })] };
  const { runs } = await (await call("GET", "/api/runners")).json();
  const states = new Map(runs.map((item: { id: number; state: string }) => [item.id, item.state]));
  assert.deepEqual([states.get(4), states.get(5)], ["running", "waiting"]);
});

test("runs that wait for approval never crowd out running ones, and a run held by another is waiting", async () => {
  const { call, answers } = setup();
  answers["runs?per_page=50&status=waiting"] = {
    workflow_runs: Array.from({ length: 15 }, (_, index) => run(100 + index, { status: "waiting" })).concat(run(1, { status: "waiting" })),
  };
  answers["runs?per_page=50&status=pending"] = { workflow_runs: [run(4, { status: "pending" })] };
  const { runs, more } = await (await call("GET", "/api/runners")).json();
  assert.deepEqual(
    runs.slice(15).map((item: { id: number; state: string }) => [item.id, item.state]),
    [
      [1, "running"],
      [4, "waiting"],
    ],
  );
  assert.equal(more, 0);
});

test("a cancelled build stays in Builds, without the jobs it skipped", async () => {
  const { call, answers } = setup();
  answers["workflows/mobile-release.yml/runs?per_page=8"] = { workflow_runs: [run(6, { status: "completed", conclusion: "cancelled" })] };
  answers["runs/6/jobs?per_page=100"] = { jobs: [job({ conclusion: "cancelled" }), job({ name: "Release android", conclusion: "skipped" })] };
  const { builds } = await (await call("GET", "/api/builds")).json();
  const stopped = builds.find((item: { id: number }) => item.id === 6);
  assert.deepEqual([stopped.state, stopped.jobs.map((item: { name: string }) => item.name)], ["stopped", ["Release ios"]]);
  assert.equal(stopped.commit, "6ae483d", "a build names its commit");
});

test("open pages share one read of GitHub until it is old, and a failed read is tried again", async () => {
  const { call, asked, pass, answers } = setup();
  await Promise.all([call("GET", "/api/runners"), call("GET", "/api/runners")]);
  const once = asked.length;
  await call("GET", "/api/runners");
  assert.equal(asked.length, once);
  pass(21_000);
  const runners = answers["runners?per_page=100"];
  delete answers["runners?per_page=100"];
  const failed = await call("GET", "/api/runners");
  assert.deepEqual([failed.status, await failed.json()], [502, { error: "GitHub answered 404." }]);
  answers["runners?per_page=100"] = runners;
  assert.equal((await call("GET", "/api/runners")).status, 200);
});

test("only a signed-in person sees the console, and a computer can only report its load", async () => {
  const stranger = setup(null);
  for (const path of ["/", "/app.js", "/api/runners", "/api/updates"]) assert.equal((await stranger.call("GET", path)).status, 403, path);
  const computer = setup({ kind: "computer" });
  assert.equal((await computer.call("GET", "/api/updates")).status, 403);
  assert.equal((await computer.call("POST", `/api/updates/${row(1).id}`, { enabled: false, revision: 1 })).status, 403);
  assert.equal((await computer.call("POST", "/api/load", report)).status, 204);
  assert.equal((await computer.call("POST", "/api/load", { ...report, cpu: 400 })).status, 400);
  assert.equal(computer.load.read("hour", NOW).get("mbp")?.latest.cpu, 40);
  const person = setup();
  const page = await person.call("GET", "/");
  assert.equal(await page.text(), "page");
  assert.match(page.headers.get("content-security-policy") ?? "", /script-src 'self'/);
  assert.equal((await person.call("POST", "/api/load", report)).status, 404);
});

test("an update turns off only from the console itself, at the revision that was shown", async () => {
  const { call, turned } = setup();
  const path = `/api/updates/${row(1).id}`;
  assert.equal((await call("POST", path, { enabled: false, revision: 1 }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await call("POST", path, { enabled: "no" })).status, 400);
  assert.equal((await call("POST", path, { enabled: false, revision: 9 })).status, 409);
  assert.deepEqual(turned, []);
  assert.equal((await call("POST", path, { enabled: false, revision: 1 })).status, 200);
  assert.deepEqual(turned, [{ releaseId: row(1).id, expectedRevision: 1, patch: { enabled: false } }]);
});

test("Add computer hands out a join code only from the console itself, with a fresh runner token and the load token", async () => {
  const { call, methods } = setup();
  assert.equal((await call("POST", "/api/join", undefined, { origin: "https://evil.example" })).status, 403);
  assert.equal((await setup({ kind: "computer" }).call("POST", "/api/join")).status, 403);
  assert.equal((await setup(undefined, null).call("POST", "/api/join")).status, 503);
  assert.deepEqual(methods, []);
  const answer = await call("POST", "/api/join");
  assert.equal(answer.status, 200);
  const { code, expiresAt } = (await answer.json()) as { code: string; expiresAt: string };
  assert.equal(expiresAt, "2026-12-15T13:00:00Z");
  assert.deepEqual(decodeJoinCode(code, NOW), {
    repository: "owner/repo",
    console: ORIGIN,
    runnerToken: "AREG123",
    expiresAt,
    clientId: "id.access",
    clientSecret: "secret",
  });
  assert.deepEqual(methods, ["POST runners/registration-token"]);
});

test("Remove takes a computer off GitHub and forgets its load, but never mid-build and only from the console", async () => {
  const { call, load, methods, answers } = setup();
  load.save(report, NOW);
  load.save({ ...report, computer: "old-mini" }, NOW);
  assert.equal((await call("DELETE", "/api/computers/mbp", undefined, { origin: "https://evil.example" })).status, 403);
  assert.equal((await setup({ kind: "computer" }).call("DELETE", "/api/computers/mbp")).status, 403);
  const busy = await call("DELETE", "/api/computers/mbp");
  assert.equal(busy.status, 409);
  assert.match(((await busy.json()) as { error: string }).error, /running a build/);
  answers["runners?per_page=100"] = { runners: [{ id: 7, name: "mbp", status: "offline", busy: false }] };
  assert.equal((await call("DELETE", "/api/computers/mbp")).status, 204);
  assert.equal((await call("DELETE", "/api/computers/old-mini")).status, 204);
  assert.deepEqual(
    methods.filter((method) => method.startsWith("DELETE")),
    ["DELETE runners/7"],
    "a computer that only reports its load has no runner to remove",
  );
  assert.deepEqual([...load.read("hour", NOW).keys()], []);
});

test("the live update is the newest one that is on, per native version", () => {
  const list = toUpdates([row(1, { enabled: false }), row(2), row(3), row(4, { scope_key: "ios-b", message: null })] as never);
  assert.deepEqual(
    list.map((update) => update.live),
    [false, true, false, true],
  );
  assert.deepEqual([list[0]?.title, list[0]?.branch, list[0]?.commit], ["Fix 1", "release/native-1", "877f31cab"]);
  assert.equal(list[3]?.title, "Update without a message");
});

test("load keeps every report for an hour and averages for a day", () => {
  const store = sqlite();
  const start = NOW - 26 * 3_600_000;
  for (let at = start; at <= NOW; at += 300_000) store.save({ ...report, cpu: at === NOW ? 100 : 10 }, at);
  const hour = store.read("hour", NOW).get("mbp")!;
  assert.equal(hour.points.length, 12);
  assert.equal(hour.points.at(-1)?.cpu, 100);
  const day = store.read("day", NOW).get("mbp")!;
  assert.equal(day.points.length, 96);
  assert.equal(day.points[0]?.cpu, 10);
  assert.equal(parseLoadReport({ ...report, computer: "<b>" }), null);
});

test("Cloudflare Access decides who is calling", async () => {
  const issuer = "https://team.cloudflareaccess.com";
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  const check = accessCheck({ issuer, audience: "console", loadClientId: "mbp.access" }, async () => publicKey);
  const ask = async (claims: Record<string, string>, { audience = "console", key = privateKey, expires = "5m" } = {}) => {
    const token = await new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(expires)
      .sign(key);
    return check(new Request(ORIGIN, { headers: { "cf-access-jwt-assertion": token } }));
  };
  assert.deepEqual(await ask({ email: "owner@example.com" }), { kind: "person" });
  assert.deepEqual(await ask({ common_name: "mbp.access" }), { kind: "computer" });
  assert.equal(await ask({ common_name: "other.access" }), null);
  assert.equal(await ask({ email: "owner@example.com" }, { audience: "another-app" }), null);
  assert.equal(await ask({ email: "owner@example.com" }, { key: other.privateKey }), null);
  assert.equal(await ask({ email: "owner@example.com" }, { expires: "-1m" }), null);
  assert.equal(await check(new Request(ORIGIN)), null);
});

test("a computer reads its memory and power from macOS", () => {
  const vmStat = `Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                 10.\nPages wired down:           200.\nPages purgeable:            50.\n"Translation faults":       9.\nAnonymous pages:            400.\nPages occupied by compressor: 100.\n`;
  assert.equal(memoryUsed(vmStat), 650 * 16384);
  assert.deepEqual(power("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t83%; charging"), { battery: 83, pluggedIn: true });
  assert.deepEqual(power("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t40%; discharging"), { battery: 40, pluggedIn: false });
  assert.deepEqual(power("Now drawing from 'AC Power'\n"), { battery: null, pluggedIn: true });
});

test("the page's colors are the ones in DESIGN.md", () => {
  const styles = readFileSync(new URL("../public/styles.css", import.meta.url), "utf8");
  const design = readFileSync(new URL("../../../DESIGN.md", import.meta.url), "utf8");
  const documented = new Map(
    [...design.matchAll(/^\| `([\w-]+)`\s*\| `(#[0-9a-f]+)`\s*\| `(#[0-9a-f]+)`/gm)].map(([, name, light, dark]) => [name, `${light}, ${dark}`]),
  );
  const used = [...styles.matchAll(/^ {2}--([\w-]+): light-dark\((#[0-9a-f]+, #[0-9a-f]+)\);/gm)];
  assert.ok(used.length > 15);
  for (const [, name, colors] of used) if (documented.has(name!)) assert.equal(colors, documented.get(name!), name);
  assert.ok(used.filter(([, name]) => documented.has(name!)).length > 15);
});
