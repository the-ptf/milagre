import { chart } from "./chart.js";
import { h, icon } from "./dom.js";
import { buildTitle, duration, gigabytes, platformName, when } from "./format.js";

const REFRESH = 10_000;
const LOAD_STALE = 2 * 60_000;
const GITHUB_TOKEN_HELP = "Check the GitHub token in the console's secrets.";
const RANGES = { hour: { name: "1 hour", span: 3_600_000, start: "1 hour ago" }, day: { name: "24 hours", span: 86_400_000, start: "24 hours ago" } };
const STATES = {
  passed: { icon: "circle-check", name: "Passed", pill: "good" },
  failed: { icon: "circle-x", name: "Failed", pill: "bad" },
  stopped: { icon: "circle-slash", name: "Stopped", pill: "" },
  waiting: { icon: "clock", name: "Waiting", pill: "" },
  approval: { icon: "circle-alert", name: "Needs approval", pill: "" },
  running: { name: "Running", pill: "" },
};
const PAGES = {
  runners: { name: "Runners", icon: "server", path: () => `runners?range=${state.range}`, draw: runnersPage },
  updates: { name: "Updates", icon: "cloud-download", path: () => "updates", draw: updatesPage },
  builds: { name: "Builds", icon: "package", path: () => "builds", draw: buildsPage },
};

const pageNow = () => (location.hash.slice(1) in PAGES ? location.hash.slice(1) : "runners");
const dataKey = (page, range) => (page === "runners" ? `${page}-${range}` : page);
let updateTurns = 0;
const state = { page: pageNow(), range: "hour", platform: "all", open: new Set(), data: {}, error: "", saving: false };

const mark = (name) =>
  name === "running"
    ? h("span", { class: "running", role: "img", "aria-label": "Running" })
    : h("span", { role: "img", "aria-label": STATES[name].name }, icon(STATES[name].icon, name));
const link = (href, className, ...children) =>
  h("a", { href, class: className, "data-key": `${className} ${href}`, target: "_blank", rel: "noreferrer" }, ...children);
const lines = (title, detail, className = "clip") =>
  h("div", { class: "grow" }, h("div", { class: className }, title), h("div", { class: "small clip" }, detail));
const label = (title, detail = "") => h("div", { class: "label" }, h("span", {}, title), h("span", {}, detail));
const empty = (text) => h("div", { class: "card" }, h("div", { class: "empty" }, text));
const segments = (name, options, current, choose) =>
  h(
    "div",
    { class: "segments", role: "group", "aria-label": name },
    Object.entries(options).map(([key, text]) =>
      h("button", { "data-key": `${name}-${key}`, "aria-pressed": String(key === current), onclick: () => choose(key) }, text),
    ),
  );
const tookOf = ({ startedAt, finishedAt }, now) => (startedAt ? duration((finishedAt ? Date.parse(finishedAt) : now) - Date.parse(startedAt)) : "Waiting");
const toggle = (key) => () => {
  if (!state.open.delete(key)) state.open.add(key);
  draw();
};
const expandable = (key, ...children) =>
  h(
    "button",
    { class: "row", "data-key": key, "aria-expanded": String(state.open.has(key)), onclick: toggle(key) },
    ...children,
    icon("chevron-right", "chevron"),
  );

function meters({ latest, points }, now) {
  const { span, name, start } = RANGES[state.range];
  const all = [
    { title: "CPU", value: latest.cpu.toFixed(0), unit: "%", max: 100, read: (point) => point.cpu, text: (amount) => `${amount.toFixed(0)}%` },
    {
      title: "Memory",
      value: gigabytes(latest.memoryUsed),
      unit: `of ${gigabytes(latest.memoryTotal)} GB`,
      max: latest.memoryTotal,
      read: (point) => point.memoryUsed,
      text: (amount) => `${gigabytes(amount)} GB`,
    },
    {
      title: "Disk",
      value: gigabytes(latest.diskFree),
      unit: "GB free",
      max: latest.diskTotal,
      read: (point) => latest.diskTotal - point.diskFree,
      text: (amount) => `${gigabytes(latest.diskTotal - amount)} GB free`,
    },
  ];
  return h(
    "div",
    { class: "load" },
    all.map(({ title, value, unit, max, read, text }) =>
      h(
        "div",
        { class: "meter" },
        h("div", { class: "small" }, title),
        h("div", { class: "value" }, `${value} `, h("span", {}, unit)),
        chart({
          label: `${title}, last ${name}`,
          points,
          value: read,
          max,
          from: now - span,
          to: now,
          describe: (point) => `${text(read(point))}, ${now - point.at < 60_000 ? "now" : `${duration(now - point.at)} ago`}`,
        }),
        h("div", { class: "axis" }, h("span", {}, start), h("span", {}, "Now")),
      ),
    ),
  );
}

function jobCard(job, now) {
  const { step } = job;
  return h(
    "div",
    { class: "job" },
    h(
      "div",
      { class: "job-title" },
      mark("running"),
      lines(`${job.run.title}: ${job.name}`, [job.run.branch, `${tookOf(job, now)} in`, step?.name].filter(Boolean).join(" · ")),
      link(job.url, "button secondary", "Open log"),
    ),
    step && trackOf(step),
  );
}

function trackOf({ done, total }) {
  const bar = h("div");
  bar.style.width = `${(done / total) * 100}%`;
  return h("div", { class: "track", role: "progressbar", "aria-label": "Steps", "aria-valuenow": done, "aria-valuemin": 0, "aria-valuemax": total }, bar);
}

function computerCard({ name, online, load, job }, now) {
  const quiet = load ? now - load.latest.at > LOAD_STALE : false;
  const power = load && (load.latest.pluggedIn ? "plugged in" : `on battery, ${load.latest.battery}%`);
  const detail = !load
    ? "Not sending its load yet"
    : quiet
      ? `Last load ${duration(now - load.latest.at)} ago.${online ? "" : " It may be asleep or offline."}`
      : [load.latest.chip, power].filter(Boolean).join(" · ");
  return h(
    "div",
    { class: "card" },
    h(
      "div",
      { class: "computer" },
      h("span", { class: "tile" }, icon("laptop")),
      h("div", { class: "grow" }, h("h2", {}, name), h("div", { class: "small" }, detail)),
      online !== null && h("span", { class: `pill ${online ? "good" : "bad"}` }, online ? "Online" : "Offline"),
    ),
    job && jobCard(job, now),
    load && meters(load, now),
  );
}

function approvalNotice(run) {
  return h(
    "div",
    { class: "notice" },
    mark("approval"),
    lines(`${run.workflow} needs your approval`, `${run.branch} · waiting ${duration(Date.now() - Date.parse(run.createdAt))}`),
    link(run.url, "button primary", "Approve on GitHub"),
  );
}

function cellsOf(jobs) {
  const kind = { passed: "passed", failed: "failed", running: "busy" };
  return h(
    "span",
    { class: "cells wide", "aria-hidden": "true" },
    jobs.map((job) => h("i", { class: kind[job.state] })),
  );
}

function runRows(run, now) {
  const key = `run-${run.id}`;
  const done = run.jobs.filter((job) => job.state !== "running" && job.state !== "waiting").length;
  return [
    expandable(
      key,
      mark(run.state),
      lines(run.title, [run.workflow, run.pullRequest ? `#${run.pullRequest}` : run.branch].join(" · ")),
      cellsOf(run.jobs),
      h("span", { class: "number" }, run.jobs.length ? `${done} of ${run.jobs.length}` : ""),
      h("span", { class: "number wide" }, duration(now - Date.parse(run.createdAt))),
    ),
    state.open.has(key) &&
      h(
        "div",
        { class: "details" },
        run.jobs.length
          ? h(
              "div",
              { class: "jobs" },
              run.jobs.map((job) =>
                link(job.url, "", mark(job.state), h("span", { class: "grow clip" }, job.name), h("span", { class: "small" }, tookOf(job, now))),
              ),
            )
          : link(run.url, "small", "No jobs yet. Open on GitHub"),
      ),
  ];
}

const finishedRow = (job, now) =>
  link(
    job.url,
    "row",
    mark(job.state),
    lines(job.run.title, job.run.branch),
    h("span", { class: "number wide" }, when(job.finishedAt, now)),
    h("span", { class: "number" }, tookOf(job, now)),
  );

function runnersPage({ computers, runs, more, at }) {
  const now = Math.max(at, Date.now());
  const running = runs.filter((run) => run.state === "running");
  const waiting = runs.filter((run) => run.state === "waiting");
  const jobs = running.flatMap((run) => run.jobs);
  const count = (name) => jobs.filter((job) => job.state === name).length;
  const hasLoad = computers.some((computer) => computer.load);
  return [
    h(
      "div",
      { class: "top" },
      h("h1", {}, "Runners"),
      hasLoad && segments("Time range", { hour: RANGES.hour.name, day: RANGES.day.name }, state.range, chooseRange),
    ),
    ...runs.filter((run) => run.state === "approval").map(approvalNotice),
    label("Your computers"),
    ...(computers.length ? computers.map((computer) => computerCard(computer, now)) : [empty("No computer runs jobs yet.")]),
    label("Running now", running.length ? `${count("running")} running, ${count("waiting")} waiting` : ""),
    running.length
      ? h(
          "div",
          { class: "card" },
          running.flatMap((run) => runRows(run, now)),
        )
      : empty("Nothing is running."),
    ...(waiting.length
      ? [
          label("Waiting to start"),
          h(
            "div",
            { class: "card" },
            waiting.flatMap((run) => runRows(run, now)),
          ),
        ]
      : []),
    more > 0 && h("div", { class: "small" }, `${more} more on GitHub`),
    ...computers
      .filter((computer) => computer.finished.length)
      .flatMap((computer) => [
        label(`Finished on ${computer.name}`),
        h(
          "div",
          { class: "card" },
          computer.finished.map((job) => finishedRow(job, now)),
        ),
      ]),
  ];
}

function updateRows(update) {
  const key = `update-${update.id}`;
  const pill = update.live ? h("span", { class: "pill good" }, "Live") : !update.enabled && h("span", { class: "pill" }, "Off");
  return [
    expandable(
      key,
      lines(update.title, `${platformName(update.platform)} ${update.label ?? ""} · ${when(update.createdAt, Date.now())}`, "clip two-lines"),
      pill,
    ),
    state.open.has(key) &&
      h(
        "div",
        { class: "details" },
        h(
          "dl",
          {},
          ...facts({
            "Built from": [update.branch, update.commit].filter(Boolean).join(" "),
            Reaches: `${platformName(update.platform)} builds with native version ${update.nativeVersion}`,
          }),
        ),
        update.enabled
          ? h("button", { class: "button danger-ghost", "data-key": `${key}-off`, disabled: state.saving, onclick: () => confirmOff(update) }, "Turn off")
          : h("button", { class: "button secondary", "data-key": `${key}-on`, disabled: state.saving, onclick: () => turn(update, true) }, "Turn on"),
      ),
  ];
}

const facts = (pairs) => Object.entries(pairs).flatMap(([name, value]) => (value ? [h("dt", {}, name), h("dd", {}, value)] : []));

function updatesPage({ updates }) {
  const shown = updates.filter((update) => state.platform === "all" || update.platform === state.platform);
  return [
    h(
      "div",
      { class: "top" },
      h("h1", {}, "Updates"),
      segments("Platform", { all: "All", ios: "iOS", android: "Android" }, state.platform, (platform) => change({ platform })),
    ),
    shown.length ? h("div", { class: "card" }, shown.flatMap(updateRows)) : empty("No updates yet."),
  ];
}

function buildsPage({ builds }) {
  const now = Date.now();
  const row = (run) => {
    const runner = run.jobs.find((job) => job.runner)?.runner;
    const first =
      run.jobs
        .map((job) => job.startedAt)
        .filter(Boolean)
        .sort()[0] ?? null;
    const last =
      run.jobs
        .map((job) => job.finishedAt)
        .filter(Boolean)
        .sort()
        .at(-1) ?? null;
    const took = first ? tookOf({ startedAt: first, finishedAt: run.state === "running" ? null : last }, now) : "";
    const { name, pill } = STATES[run.state];
    return link(
      run.url,
      "row",
      mark(run.state),
      lines(buildTitle(run.jobs), [when(run.createdAt, now), runner ? `Built on ${runner}` : "Built on EAS", run.branch].join(" · ")),
      h("span", { class: `pill ${pill}` }, name),
      h("span", { class: "number wide" }, took),
    );
  };
  return [h("div", { class: "top" }, h("h1", {}, "Builds")), builds.length ? h("div", { class: "card" }, builds.map(row)) : empty("No builds yet.")];
}

function confirmOff(update) {
  const dialog = h("dialog", { "aria-label": "Turn this update off?", onclose: () => dialog.remove() });
  const off = () => {
    dialog.close();
    void turn(update, false);
  };
  dialog.append(
    h("h2", {}, "Turn this update off?"),
    h("p", {}, "Phones that have it go back to the update before it, or to the app as installed, the next time Milagre opens."),
    h(
      "div",
      { class: "actions" },
      h("button", { class: "button secondary", onclick: () => dialog.close() }, "Cancel"),
      h("button", { class: "button danger", onclick: off }, "Turn off"),
    ),
  );
  document.body.append(dialog);
  dialog.showModal();
}

async function ask(path, options) {
  const answer = await fetch(`/api/${path}`, { redirect: "manual", ...options });
  if (answer.type === "opaqueredirect") {
    location.reload();
    throw new Error("Signing in again…");
  }
  const body = await answer.json();
  if (!answer.ok) throw new Error(answer.status === 502 ? `${body.error} ${GITHUB_TOKEN_HELP}` : body.error);
  return body;
}

async function turn(update, enabled) {
  document.querySelector(`[data-key="update-${update.id}"]`)?.focus({ preventScroll: true });
  updateTurns += 1;
  change({ saving: true });
  try {
    const data = await ask(`updates/${update.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled, revision: update.revision }),
    });
    state.data.updates = data;
    state.error = "";
  } catch (error) {
    state.error = error.message;
  }
  updateTurns += 1;
  change({ saving: false });
}

async function refresh() {
  const { page, range } = state;
  const turns = updateTurns;
  try {
    const data = await ask(PAGES[page].path());
    if (page === "updates" && turns !== updateTurns) return;
    state.data[dataKey(page, range)] = data;
    if (page === state.page) state.error = "";
  } catch (error) {
    if (page === state.page) state.error = error instanceof TypeError ? "Can't reach the console. Check your connection." : error.message;
  }
  draw();
}

function change(next) {
  Object.assign(state, next);
  draw();
}

function chooseRange(range) {
  change({ range });
  void refresh();
}

function draw() {
  const focused = document.activeElement?.dataset?.key;
  const main = document.querySelector("main");
  const { scrollTop } = main;
  const { name, draw: page } = PAGES[state.page];
  const data = state.data[dataKey(state.page, state.range)];
  document.title = `${name} · Milagre console`;
  document
    .querySelector("nav")
    .replaceChildren(
      h("div", { class: "brand" }, "Milagre console"),
      ...Object.entries(PAGES).map(([key, item]) =>
        h(
          "a",
          { class: "tab", href: `#${key}`, "data-key": `tab-${key}`, "aria-current": key === state.page && "page" },
          icon(item.icon),
          h("span", {}, item.name),
        ),
      ),
      h("a", { class: "tab sign-out", href: "/cdn-cgi/access/logout" }, icon("log-out"), h("span", {}, "Sign out")),
    );
  const error = state.error && h("div", { class: "notice error", role: "alert" }, icon("circle-x", "failed"), h("div", { class: "grow" }, state.error));
  const content = data
    ? page(data)
    : [h("div", { class: "top" }, h("h1", {}, name)), !state.error && h("div", { class: "card" }, h("div", { class: "row" }, mark("running"), "Loading…"))];
  main.replaceChildren(h("div", { class: "page" }, ...[error, ...content].filter(Boolean)));
  main.scrollTop = scrollTop;
  if (focused) document.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

window.addEventListener("hashchange", () => {
  change({ page: pageNow(), error: "" });
  document.querySelector("main").scrollTop = 0;
  void refresh();
});
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void refresh());
setInterval(() => document.visibilityState === "visible" && !document.querySelector("dialog, .tip") && void refresh(), REFRESH);
draw();
void refresh();
