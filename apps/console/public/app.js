import { chart } from "./chart.js";
import { h, icon } from "./dom.js";
import { duration, gigabytes, platformName, when } from "./format.js";

const REFRESH = 10_000;
const LOAD_STALE = 2 * 60_000;
const GITHUB_TOKEN_HELP = "Check the GitHub token in the console's secrets.";
const RANGES = { hour: { name: "1 hour", span: 3_600_000, start: "1 hour ago" }, day: { name: "24 hours", span: 86_400_000, start: "24 hours ago" } };
const REPOSITORY = "the-ptf/milagre";
const STATES = {
  passed: { icon: "check", name: "Passed" },
  failed: { icon: "x", name: "Failed" },
  stopped: { icon: "minus", name: "Stopped" },
  waiting: { name: "Waiting" },
  approval: { name: "Needs approval" },
  running: { name: "Running" },
};
const PLATFORMS = {
  ios: { name: "iOS App Store build", icon: "apple" },
  android: { name: "Android build", icon: "bot" },
  both: { name: "iOS and Android build", icon: "layers" },
};
const PAGES = {
  overview: { name: "Overview", section: "Project", icon: "layout-grid", load: () => overviewData(), draw: overviewPage },
  runners: { name: "Runners", section: "Project", icon: "server", load: () => ask(`runners?range=${state.range}`), draw: runnersPage },
  builds: { name: "Builds", section: "Phone app", icon: "package", load: () => ask("builds"), draw: buildsPage },
  updates: { name: "Over-the-air updates", short: "Updates", section: "Phone app", icon: "cloud-download", load: () => ask("updates"), draw: updatesPage },
};

const pageNow = () => (location.hash.slice(1) in PAGES ? location.hash.slice(1) : "overview");
const dataKey = (page, range) => (page === "runners" ? `${page}-${range}` : page);
let updateTurns = 0;
const state = { page: pageNow(), range: "hour", platform: "all", builtOn: "all", status: "all", open: new Set(), data: {}, error: "", saving: false };

const mark = (name) =>
  name === "running"
    ? h("span", { class: "running", role: "img", "aria-label": "Running" })
    : h("span", { class: `dot ${name}`, role: "img", "aria-label": STATES[name].name }, STATES[name].icon && icon(STATES[name].icon));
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
      h(
        "button",
        {
          class: "button remove",
          "data-key": `remove-${name}`,
          "aria-label": `Remove ${name}`,
          title: `Remove ${name}`,
          disabled: state.saving,
          onclick: () => confirmRemove(name),
        },
        icon("trash-2"),
      ),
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
      h(
        "div",
        { class: "tools" },
        hasLoad && segments("Time range", { hour: RANGES.hour.name, day: RANGES.day.name }, state.range, chooseRange),
        h("button", { class: "button primary", "data-key": "add-computer", onclick: addComputer }, icon("plus"), "Add computer"),
      ),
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

const platformOf = (job) => (/\bboth\b/i.test(job.name) ? "both" : /\bandroid\b/i.test(job.name) ? "android" : "ios");
const meta = (...parts) => h("div", { class: "meta" }, ...parts.filter(Boolean).map((part) => (typeof part === "string" ? h("span", {}, part) : part)));
const select = (name, options, current, choose) =>
  h(
    "label",
    {},
    name,
    h(
      "span",
      { class: "pick" },
      h(
        "select",
        { "data-key": `filter-${name}`, onchange: (event) => choose(event.target.value) },
        Object.entries(options).map(([key, text]) => h("option", { value: key, selected: key === current }, text)),
      ),
      icon("chevron-down"),
    ),
  );
const builtOn = (job) =>
  h("div", { class: "who" }, h("span", { class: "tile" }, icon(job.runner ? "laptop" : "cloud")), h("span", { class: "clip" }, job.runner ?? "EAS"));

function buildJobs(builds) {
  return builds.flatMap((run) => run.jobs.map((job) => ({ ...job, run, platform: platformOf(job) })));
}

function buildRow(job, now) {
  const { name, icon: logo } = PLATFORMS[job.platform];
  return link(
    job.url,
    "trow",
    h(
      "div",
      { class: "lead" },
      mark(job.state),
      h(
        "div",
        { class: "grow" },
        h("div", { class: "title" }, icon(logo), h("span", {}, name)),
        meta(when(job.startedAt ?? job.run.createdAt, now), icon("clock"), tookOf(job, now)),
      ),
    ),
    h("div", { class: "mono clip wide-cell" }, job.run.commit),
    h("div", { class: "meta wide-cell" }, icon("git-branch"), h("span", { class: "clip" }, job.run.branch)),
    h("div", { class: "wide-cell" }, builtOn(job)),
  );
}

function buildsPage({ builds }) {
  const now = Date.now();
  const runners = [...new Set(buildJobs(builds).map((job) => job.runner ?? "EAS"))];
  const shown = buildJobs(builds).filter(
    (job) =>
      (state.platform === "all" || job.platform === state.platform || job.platform === "both") &&
      (state.builtOn === "all" || (job.runner ?? "EAS") === state.builtOn) &&
      (state.status === "all" || job.state === state.status),
  );
  return [
    h("div", { class: "top" }, h("h1", {}, "Builds")),
    h(
      "div",
      { class: "filters" },
      select("Platform", { all: "All", ios: "iOS", android: "Android" }, state.platform, (platform) => change({ platform })),
      select("Built on", { all: "All", ...Object.fromEntries(runners.map((name) => [name, name])) }, state.builtOn, (value) => change({ builtOn: value })),
      select(
        "Status",
        { all: "All", ...Object.fromEntries(["passed", "failed", "running", "stopped"].map((key) => [key, STATES[key].name])) },
        state.status,
        (status) => change({ status }),
      ),
    ),
    shown.length
      ? h(
          "div",
          { class: "table builds" },
          h("div", { class: "thead" }, h("span", {}, "Build"), h("span", {}, "Commit"), h("span", {}, "Branch"), h("span", {}, "Built on")),
          shown.map((job) => buildRow(job, now)),
        )
      : empty(builds.length ? "No builds match these filters." : "No builds yet."),
  ];
}

function updateRow(update, now) {
  const status = update.live ? h("span", { class: "pill good" }, "Live") : !update.enabled && h("span", { class: "pill" }, "Off");
  const flip = () => (update.enabled ? confirmOff(update) : void turn(update, true));
  return h(
    "div",
    { class: `trow${update.enabled ? "" : " off"}` },
    h(
      "div",
      { class: "lead" },
      mark(update.enabled ? "passed" : "stopped"),
      h(
        "div",
        { class: "grow" },
        h("div", { class: "title" }, h("span", {}, update.title), status),
        meta(when(update.createdAt, now), update.label && "·", update.label && `Update ${update.label}`),
      ),
    ),
    h("div", { class: "mono clip wide-cell" }, update.commit ?? ""),
    h("div", { class: "meta wide-cell" }, icon("fingerprint"), h("span", { class: "clip" }, update.nativeVersion)),
    h("div", { class: "meta wide-cell" }, icon("git-branch"), h("span", { class: "clip" }, update.branch ?? "")),
    h("div", { class: "wide-cell", title: platformName(update.platform) }, icon(PLATFORMS[update.platform].icon)),
    h("button", {
      class: "switch",
      role: "switch",
      "aria-checked": String(update.enabled),
      "aria-label": `${update.title}, ${update.enabled ? "on" : "off"}`,
      "data-key": `update-${update.id}`,
      disabled: state.saving,
      onclick: flip,
    }),
  );
}

function updatesPage({ updates }) {
  const now = Date.now();
  const shown = updates.filter((update) => state.platform === "all" || update.platform === state.platform);
  return [
    h("div", { class: "top" }, h("h1", {}, "Over-the-air updates")),
    h(
      "div",
      { class: "filters" },
      select("Platform", { all: "All", ios: "iOS", android: "Android" }, state.platform, (platform) => change({ platform })),
    ),
    shown.length
      ? h(
          "div",
          { class: "table updates" },
          h(
            "div",
            { class: "thead" },
            h("span", {}, "Update"),
            h("span", {}, "Commit"),
            h("span", {}, "Runtime"),
            h("span", {}, "Branch"),
            h("span", {}, "Platform"),
            h("span", {}),
          ),
          shown.map((update) => updateRow(update, now)),
        )
      : empty("No updates yet."),
  ];
}

async function overviewData() {
  const [runners, builds, updates] = await Promise.all([ask("runners?range=hour"), ask("builds"), ask("updates")]);
  return { runners, builds, updates };
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};

function speeds(builds) {
  const took = (job) => Date.parse(job.finishedAt) - Date.parse(job.startedAt);
  const passed = buildJobs(builds).filter((job) => job.state === "passed" && job.startedAt && job.finishedAt && job.platform !== "both");
  return ["ios", "android"].map((platform) => {
    const mine = passed.filter((job) => job.platform === platform);
    return {
      platform,
      local: median(mine.filter((job) => job.runner).map(took)),
      eas: median(mine.filter((job) => !job.runner).map(took)),
    };
  });
}

function speedCard({ platform, local, eas }) {
  const faster = local && eas ? `${(eas / local).toFixed(1)}× faster than EAS` : local ? "No EAS builds to compare" : "No passed build on your computers yet";
  return h(
    "div",
    { class: "card stat" },
    h("div", { class: "title" }, icon(PLATFORMS[platform].icon), h("span", {}, PLATFORMS[platform].name)),
    h("div", { class: "value" }, local ? duration(local) : "–", h("span", { class: "small" }, local ? " on your computers" : "")),
    h("div", { class: "small" }, eas ? `${faster} · EAS took ${duration(eas)}` : faster),
  );
}

const overviewCard = (title, logo, page, items, none) =>
  h(
    "div",
    { class: "card" },
    h("div", { class: "card-head" }, icon(logo), h("span", {}, title), h("a", { href: `#${page}` }, "View all")),
    items.length ? items : h("div", { class: "empty" }, none),
  );

function overviewPage({ runners, builds, updates }) {
  const now = Date.now();
  const computers = runners.computers.map((computer) =>
    h(
      "div",
      { class: "item" },
      h("span", { class: "tile" }, icon("laptop")),
      lines(computer.name, computer.job ? `Running ${computer.job.run.title}` : (computer.load?.latest.chip ?? "Not sending its load yet")),
      computer.online !== null && h("span", { class: `pill ${computer.online ? "good" : "bad"}` }, computer.online ? "Online" : "Offline"),
    ),
  );
  const recent = buildJobs(builds.builds)
    .slice(0, 3)
    .map((job) =>
      link(job.url, "item", mark(job.state), lines(PLATFORMS[job.platform].name, `${when(job.startedAt ?? job.run.createdAt, now)} · ${job.runner ?? "EAS"}`)),
    );
  const live = updates.updates
    .filter((update) => update.enabled)
    .slice(0, 3)
    .map((update) =>
      h(
        "a",
        { class: "item", href: "#updates" },
        mark("passed"),
        lines(update.title, `${platformName(update.platform)} · ${when(update.createdAt, now)}`),
        update.live && h("span", { class: "pill good" }, "Live"),
      ),
    );
  return [
    h(
      "div",
      { class: "overview-head" },
      h("img", { src: "/icon.png", alt: "" }),
      h("div", { class: "grow" }, h("h1", {}, "milagre"), h("div", { class: "small" }, REPOSITORY)),
      link(`https://github.com/${REPOSITORY}`, "outline", icon("workflow"), h("span", { class: "long" }, "Repository"), icon("arrow-up-right")),
    ),
    h("h2", { class: "heading" }, "Build & ship"),
    h(
      "div",
      { class: "grid" },
      overviewCard("Runners", "server", "runners", computers, "No computer runs jobs yet."),
      overviewCard("Builds", "package", "builds", recent, "No builds yet."),
      overviewCard("Updates", "cloud-download", "updates", live, "No updates turned on."),
    ),
    h("h2", { class: "heading" }, "Your computers vs EAS ", h("span", {}, "median of passed builds")),
    h("div", { class: "grid" }, speeds(builds.builds).map(speedCard)),
  ];
}

async function addComputer() {
  const code = h("textarea", { class: "code mono", readonly: true, rows: 3, "aria-label": "Join code" }, "Making a code…");
  const copy = h(
    "button",
    { class: "button secondary", disabled: true, onclick: () => navigator.clipboard.writeText(code.value).then(() => (copy.lastChild.textContent = "Copied")) },
    icon("copy"),
    h("span", {}, "Copy code"),
  );
  const until = h("p", { class: "small" });
  const dialog = h("dialog", { "aria-label": "Add a computer", onclose: () => dialog.remove() });
  dialog.append(
    h("h2", {}, "Add a computer"),
    h(
      "ol",
      { class: "steps" },
      h("li", {}, "On the new Mac, sign in as the user who will run the builds and keep it awake."),
      h("li", {}, "Clone ", h("span", { class: "mono" }, REPOSITORY), ", then run ", h("span", { class: "mono" }, "npm run runner:join"), " in it."),
      h("li", {}, "Paste this code when it asks. It works once."),
    ),
    code,
    until,
    h("div", { class: "actions" }, h("button", { class: "button secondary", onclick: () => dialog.close() }, "Done"), copy),
  );
  document.body.append(dialog);
  dialog.showModal();
  try {
    const answer = await ask("join", { method: "POST" });
    code.value = answer.code;
    until.textContent = `Use it before ${new Date(answer.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`;
    copy.disabled = false;
  } catch (error) {
    code.value = "";
    until.textContent = error.message;
    until.classList.add("failed");
  }
}

function confirmRemove(name) {
  const dialog = h("dialog", { "aria-label": `Remove ${name}?`, onclose: () => dialog.remove() });
  const remove = async () => {
    dialog.close();
    change({ saving: true });
    try {
      await ask(`computers/${encodeURIComponent(name)}`, { method: "DELETE" });
      state.error = "";
    } catch (error) {
      state.error = error.message;
    }
    change({ saving: false });
    void refresh();
  };
  dialog.append(
    h("h2", {}, `Remove ${name}?`),
    h(
      "p",
      {},
      "GitHub forgets its runner, so it takes no more builds, and the console forgets its load. On the Mac, run ",
      h("span", { class: "mono" }, "npm run runner:leave"),
      " to uninstall the runner, or it keeps reporting its load. Add it back any time with Add computer.",
    ),
    h(
      "div",
      { class: "actions" },
      h("button", { class: "button secondary", onclick: () => dialog.close() }, "Cancel"),
      h("button", { class: "button danger", onclick: remove }, "Remove"),
    ),
  );
  document.body.append(dialog);
  dialog.showModal();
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
  if (answer.status === 204) return null;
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
    const data = await PAGES[page].load();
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
      ...[
        h("div", { class: "brand" }, h("img", { src: "/icon.png", alt: "" }), "Milagre"),
        h(
          "div",
          { class: "project" },
          h("img", { src: "/icon.png", alt: "" }),
          h("div", { class: "grow" }, h("div", {}, "milagre"), h("div", { class: "small" }, REPOSITORY)),
        ),
        ...Object.entries(PAGES).flatMap(([key, item], index, all) => [
          all[index - 1]?.[1].section !== item.section && h("div", { class: "section" }, item.section),
          h(
            "a",
            { class: "tab", href: `#${key}`, "data-key": `tab-${key}`, "aria-current": key === state.page && "page" },
            icon(item.icon),
            h("span", { class: item.short ? "long" : "" }, item.name),
            item.short && h("span", { class: "short" }, item.short),
          ),
        ]),
        h("div", { class: "section links" }, "Links"),
        link(`https://github.com/${REPOSITORY}/actions`, "tab links", icon("workflow"), h("span", {}, "GitHub Actions"), icon("arrow-up-right", "out")),
        h("a", { class: "tab sign-out", href: "/cdn-cgi/access/logout" }, icon("log-out"), h("span", {}, "Sign out")),
      ].filter(Boolean),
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
