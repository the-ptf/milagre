import { RESTART_GIVE_UP_MS, restartLost, type HostUpdate } from "./app-update.ts";
import { downloadPercent, type ProviderUpdate, type ProviderUpdateStatus } from "./provider-update-view.ts";
import { ipcErrorMessage } from "./result.mjs";

export const tools = { milagre: "Milagre", claude: "Claude CLI", antigravity: "Antigravity CLI" };
type Tool = keyof typeof tools;
export type UpdateTarget = {
  id: string;
  name: string;
  local?: boolean;
  connection?: object;
  providers(): Promise<ProviderUpdate[]>;
  app(): Promise<HostUpdate>;
  check(): Promise<HostUpdate>;
  restart(): Promise<unknown>;
  install(provider: Exclude<Tool, "milagre">, version: string): Promise<{ ok: boolean; error?: string }>;
};
export type Offer = {
  host: string;
  tool: Tool;
  from: string;
  version: string;
  status: ProviderUpdateStatus;
  percent?: number | null;
  error?: string;
  retryDownload?: boolean;
  hostQueue?: boolean;
};
export type UpdateGroup = { target: UpdateTarget; rows: Offer[] };
export const actionable = (row: Offer) => row.status === "available" || row.status === "failed";
export const running = (row: Offer) => row.status === "queued" || row.status === "updating";
export const blocksInstall = (row: Offer) => running(row) && (row.tool !== "milagre" || row.percent == null);
export function updateAction(rows: Offer[]) {
  const pending = rows.filter(actionable);
  const busy = rows.some(blocksInstall);
  const retry = pending.length > 0 && pending.every((row) => row.status === "failed");
  const label = busy || !pending.length ? (rows.every((row) => row.status === "done") ? "Updated" : "Updating…") : retry ? "Retry Failed" : "Update All";
  return { pending, busy, retry, label };
}
export const offerId = (row: Offer) => JSON.stringify([row.host, row.tool, row.version]);
export const snoozeKey = (host: string, tool?: string) => JSON.stringify([host, tool]);
export const SNOOZE_MS = 48 * 60 * 60 * 1000;

export function offers(host: string, app: HostUpdate, providers: ProviderUpdate[]) {
  const rows: Offer[] = [];
  if (app?.version && app.version !== app.current && ["downloaded", "downloading", "installing", "error"].includes(app.status)) {
    const failed = app.status === "error" || !!app.error;
    rows.push({
      host,
      tool: "milagre",
      from: app.current,
      version: app.version,
      status: failed ? "failed" : app.status === "downloaded" ? "available" : "updating",
      percent: app.status === "downloading" ? Math.round(app.progress) : null,
      error: app.error,
      retryDownload: app.status === "error",
    });
  }
  for (const tool of ["claude", "antigravity"] as const) {
    const item = providers.find((p) => p.provider === tool);
    if (item)
      rows.push({
        host,
        tool,
        from: item.installedVersion,
        hostQueue: !!item.queueState,
        version: item.version,
        status: item.progress ? "updating" : (item.queueState ?? "available"),
        percent: downloadPercent(item.progress),
        error: item.error,
      });
  }
  return rows;
}

export function readSnoozes(value: string | null, now: number): Record<string, number> {
  try {
    const saved = JSON.parse(value || "{}");
    return Object.fromEntries(
      Object.entries(saved).filter((entry): entry is [string, number] => typeof entry[1] === "number" && entry[1] > now && entry[1] <= now + SNOOZE_MS),
    );
  } catch {
    return {};
  }
}

type Run = { row: Offer; until?: number; restarting?: boolean };
type Snapshot = { app: HostUpdate; providers: ProviderUpdate[] };
export class ComputerUpdates {
  private snapshots = new Map<string, Snapshot>();
  private runs = new Map<string, Run>();
  private reads = new Map<string, Promise<void>>();
  private targets: UpdateTarget[] = [];
  private snoozes: Record<string, number> = {};
  private ready = false;
  private listeners = new Set<() => void>();
  private groups: UpdateGroup[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private loading?: Promise<void>;
  private writes = Promise.resolve();
  private storage: { load(): Promise<string | null>; save(value: string): Promise<void> };
  private now: () => number;
  constructor(storage: ComputerUpdates["storage"], now = Date.now) {
    this.storage = storage;
    this.now = now;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.groups;
  load = () => (this.loading ??= this.readStorage());
  private async readStorage() {
    this.snoozes = readSnoozes(await this.storage.load().catch(() => null), this.now());
    this.ready = true;
    this.publish();
  }
  setTargets(targets: UpdateTarget[]) {
    for (const previous of this.targets) {
      const next = targets.find((t) => t.id === previous.id);
      if (next && next.connection === previous.connection) continue;
      this.reads.delete(previous.id);
      this.snapshots.delete(previous.id);
    }
    this.targets = targets;
    for (const target of targets) if (!this.snapshots.has(target.id)) void this.refresh(target);
    this.publish();
  }
  stop = () => {
    this.targets = [];
    this.reads.clear();
    clearTimeout(this.timer);
  };
  isSnoozed = (host: string, tool: string) => [snoozeKey(host), snoozeKey(host, tool)].some((key) => (this.snoozes[key] ?? 0) > this.now());
  snooze = (host: string, tool?: Tool) => {
    this.snoozes[snoozeKey(host, tool)] = this.now() + SNOOZE_MS;
    const value = JSON.stringify(this.snoozes);
    this.writes = this.writes.then(() => this.storage.save(value)).catch(() => {});
    this.publish();
  };
  private publish() {
    if (!this.ready) return;
    clearTimeout(this.timer);
    const now = this.now();
    let next = Infinity;
    for (const [key, until] of Object.entries(this.snoozes)) {
      if (until <= now) delete this.snoozes[key];
      else next = Math.min(next, until);
    }
    for (const [id, run] of this.runs) {
      if (!run.until) continue;
      if (run.until > now) next = Math.min(next, run.until);
      else if (run.restarting) {
        const name = this.targets.find((t) => t.id === run.row.host)?.name ?? "your computer";
        this.runs.set(id, { row: { ...run.row, status: "failed", error: restartLost(name) } });
      } else this.runs.delete(id);
    }
    if (next < Infinity && this.targets.length) this.timer = setTimeout(() => this.publish(), next - now);
    this.groups = this.targets.flatMap((target) => {
      const data = this.snapshots.get(target.id);
      const rows = offers(target.id, data?.app ?? null, data?.providers ?? []);
      for (const { row } of this.runs.values()) {
        if (row.host !== target.id) continue;
        const i = rows.findIndex((r) => r.tool === row.tool);
        const current = rows[i];
        if (!current) rows.push(row);
        else if (current.version === row.version && !(row.status === "failed" && running(current))) {
          rows[i] = { ...row, status: row.status === "queued" && current.status === "updating" ? "updating" : row.status, percent: current.percent };
        }
      }
      const order = Object.keys(tools);
      const visible = rows.filter((r) => !this.isSnoozed(r.host, r.tool)).sort((a, b) => order.indexOf(a.tool) - order.indexOf(b.tool));
      return visible.length ? [{ target, rows: visible }] : [];
    });
    for (const listener of this.listeners) listener();
  }
  refreshAll = () => Promise.all(this.targets.map((target) => this.refresh(target)));
  follow = () => {
    for (const { target, rows } of this.groups) if (rows.some(running)) void this.refresh(target, true);
  };
  refresh(target: UpdateTarget, progressOnly = false) {
    const id = target.id;
    const active = this.reads.get(id);
    if (active) return active;
    const previous = this.snapshots.get(id);
    const busyTools = this.groups.find((group) => group.target.id === id)?.rows.filter(running);
    const readApp = !progressOnly || busyTools?.some((row) => row.tool === "milagre");
    const readProviders = !progressOnly || busyTools?.some((row) => row.tool !== "milagre");
    const read = Promise.allSettled([readApp ? target.app() : (previous?.app ?? null), readProviders ? target.providers() : (previous?.providers ?? [])]).then(
      ([app, providers]) => {
        if (this.reads.get(id) !== read) return;
        this.reads.delete(id);
        if (!this.targets.some((t) => t.id === id)) return;
        const data = {
          app: app.status === "fulfilled" ? app.value : null,
          providers: providers.status === "fulfilled" && Array.isArray(providers.value) ? providers.value : [],
        };
        this.snapshots.set(id, data);
        for (const [key, run] of this.runs) {
          const { row } = run;
          if (row.host !== id) continue;
          if (run.restarting && data.app?.current === row.version) this.finish(row);
          else if (run.restarting && data.app?.error && app.status === "fulfilled") this.fail(row, data.app.error);
          else if (
            row.status === "failed" &&
            (row.tool === "milagre" ? app : providers).status === "fulfilled" &&
            !offers(id, data.app, data.providers).some((item) => offerId(item) === key)
          )
            this.runs.delete(key);
        }
        return this.publish();
      },
    );
    this.reads.set(id, read);
    return read;
  }
  private finish(row: Offer) {
    const data = this.snapshots.get(row.host);
    if (data && row.tool !== "milagre") data.providers = data.providers.filter((p) => p.provider !== row.tool || p.version !== row.version);
    this.runs.set(offerId(row), { row: { ...row, status: "done", error: undefined }, until: this.now() + 1200 });
  }
  private fail(row: Offer, error: string) {
    this.runs.set(offerId(row), { row: { ...row, status: "failed", error } });
  }
  private async retryDownload(target: UpdateTarget, row: Offer) {
    let state = await target.check();
    const deadline = this.now() + RESTART_GIVE_UP_MS;
    while (state?.status === "checking" || state?.status === "downloading") {
      if (this.now() >= deadline) throw new Error("Download is taking longer than expected. Check again later.");
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (!this.targets.some((t) => t.id === target.id && t.connection === target.connection)) throw new Error("Computer disconnected.");
      state = await target.app();
      if (state?.version && state.version !== row.version) throw new Error("A newer version is available. Check again.");
    }
    return state;
  }
  private async apply(target: UpdateTarget, row: Offer, queued = false) {
    if (!this.targets.some((t) => t.id === target.id && t.connection === target.connection)) {
      this.fail(row, "Computer disconnected. Try again.");
      this.publish();
      return;
    }
    const key = offerId(row);
    if (!queued) this.runs.set(key, { row: { ...row, status: "updating", error: undefined } });
    this.publish();
    try {
      if (row.tool !== "milagre") {
        const result = await target.install(row.tool, row.version);
        if (!result.ok) throw new Error(result.error || "Update failed. Try again.");
        this.reads.delete(target.id);
        this.finish(row);
        for (const run of this.runs.values()) {
          if (run.row.host === row.host && run.row.tool !== "milagre" && run.row.status === "queued") run.row = { ...run.row, status: "updating" };
        }
      } else {
        const state = await (row.retryDownload ? this.retryDownload(target, row) : target.app());
        if (state?.current === row.version) this.finish(row);
        else {
          if (state?.status !== "downloaded" || state.version !== row.version)
            throw new Error(state?.error || "Update is no longer ready. Check for updates again.");
          await target.restart();
          this.runs.set(key, { row: { ...row, status: "updating", error: undefined }, restarting: true, until: this.now() + RESTART_GIVE_UP_MS });
        }
      }
    } catch (error) {
      this.fail(row, ipcErrorMessage(error));
    }
    this.publish();
  }
  update = async (selection: Offer[]) => {
    const ids = new Set(selection.map(offerId));
    const batches = this.groups
      .map(({ target, rows }) => ({ target, rows: rows.filter((r) => ids.has(offerId(r)) && actionable(r)) }))
      .filter((b) => b.rows.length);
    if (!batches.length || this.groups.some((group) => group.rows.some(blocksInstall))) return;
    for (const { rows } of batches) for (const row of rows) this.runs.set(offerId(row), { row: { ...row, status: "queued", error: undefined } });
    this.publish();
    await Promise.all(
      batches.map(async ({ target, rows }) => {
        const cli = rows.filter((row) => row.tool !== "milagre");
        if (cli.every((row) => row.hostQueue)) await Promise.all(cli.map((row, index) => this.apply(target, row, index > 0)));
        else for (const row of cli) await this.apply(target, row);
      }),
    );
    for (const local of [false, true])
      await Promise.all(
        batches.map(async ({ target, rows }) => {
          const app = rows.find((r) => r.tool === "milagre");
          if (app && !!target.local === local) await this.apply(target, app);
        }),
      );
  };
}
