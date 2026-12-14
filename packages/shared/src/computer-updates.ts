import { RESTART_GIVE_UP_MS, restartLost, type HostUpdate } from "./app-update.ts";
import { downloadPercent, type ProviderUpdate, type ProviderUpdateStatus } from "./provider-update-view.ts";
import { ipcErrorMessage } from "./result.mjs";

export const tools = { milagre: "Milagre", claude: "Claude CLI", antigravity: "Antigravity CLI" };
type Tool = keyof typeof tools;
export type InstallOutcome = { status: "pending" } | { status: "installed"; version?: string } | { status: "failed"; error?: string };
export type UpdateTarget = {
  id: string;
  name: string;
  local?: boolean;
  connection?: object | string;
  offline?: boolean;
  holdQuit?(pending: boolean): boolean;
  providers(): Promise<ProviderUpdate[]>;
  app(): Promise<HostUpdate>;
  check(): Promise<HostUpdate>;
  restart(version: string): Promise<unknown>;
  createRequestId?(): string;
  outcome(requestId: string): Promise<InstallOutcome | null>;
  install(
    provider: Exclude<Tool, "milagre">,
    version: string,
    requestId: string,
  ): Promise<{ ok: boolean; delivery?: "unknown"; version?: string; error?: string }>;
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
export const blocksInstall = (row: Offer) => running(row) && (row.tool !== "milagre" || row.retryDownload === true || row.percent == null);
export function updateAction(rows: Offer[]) {
  const pending = rows.filter(actionable);
  const busy = rows.some(blocksInstall);
  const retry = pending.length > 0 && pending.every((row) => row.status === "failed");
  const label = busy || !pending.length ? (rows.every((row) => row.status === "done") ? "Updated" : "Updating…") : retry ? "Retry Failed" : "Update All";
  return { pending, busy, retry, label };
}
export function groupUpdateAction(groups: UpdateGroup[]) {
  const online = groups.filter(({ target }) => !target.offline).flatMap(({ rows }) => rows);
  if (!online.length) return { pending: [], busy: true, retry: false, label: "Waiting for connection…" };
  return updateAction(online);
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

type Run = { row: Offer; requestId?: string; until?: number; restarting?: boolean; unconfirmed?: boolean; sending?: boolean };
type Read = { app: boolean; providers: boolean; promise: Promise<void>; followup?: Promise<void> };
type Snapshot = { app: HostUpdate; providers: ProviderUpdate[] };
export class ComputerUpdates {
  private snapshots = new Map<string, Snapshot>();
  private runs = new Map<string, Run>();
  private reads = new Map<string, Read>();
  private targets: UpdateTarget[] = [];
  private snoozes: Record<string, number> = {};
  private ready = false;
  private listeners = new Set<() => void>();
  private groups: UpdateGroup[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private loading?: Promise<void>;
  private quitHold?: UpdateTarget["holdQuit"];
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
    const reconnected = new Set<string>();
    for (const previous of this.targets) {
      const next = targets.find((t) => t.id === previous.id);
      const same = next && next.connection === previous.connection;
      if (same && next.offline === previous.offline) continue;
      this.reads.delete(previous.id);
      if (!same) this.snapshots.delete(previous.id);
      else if (!next.offline) reconnected.add(next.id);
      for (const [key, run] of this.runs) {
        if (run.row.host !== previous.id) continue;
        if (!same) this.runs.delete(key);
        else if (running(run.row) && !run.restarting && !run.requestId) run.until = next.offline ? this.now() + RESTART_GIVE_UP_MS : undefined;
      }
    }
    this.targets = targets;
    for (const target of targets) if (!target.offline && (!this.snapshots.has(target.id) || reconnected.has(target.id))) void this.refresh(target);
    this.publish();
  }
  stop = () => {
    this.targets = [];
    this.reads.clear();
    this.snapshots.clear();
    this.runs.clear();
    this.publish();
  };
  isSnoozed = (host: string, tool: string) => [snoozeKey(host), snoozeKey(host, tool)].some((key) => (this.snoozes[key] ?? 0) > this.now());
  snooze = (host: string, tool?: Tool) => {
    if (this.groups.find((g) => g.target.id === host)?.rows.some((row) => (!tool || row.tool === tool) && running(row))) return;
    this.snoozes[snoozeKey(host, tool)] = this.now() + SNOOZE_MS;
    const value = JSON.stringify(this.snoozes);
    this.writes = this.writes.then(() => this.storage.save(value)).catch(() => {});
    this.publish();
  };
  private pendingDispatch() {
    const localId = this.targets.find((target) => target.local)?.id;
    return [...this.runs.values()].some(
      ({ row, restarting, unconfirmed }) => running(row) && (!restarting || unconfirmed) && (row.host !== localId || row.tool !== "milagre"),
    );
  }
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
      else if (running(run.row)) {
        const name = this.targets.find((t) => t.id === run.row.host)?.name ?? "your computer";
        this.fail(
          run.row,
          run.restarting
            ? restartLost(name)
            : run.requestId
              ? `Could not confirm the installation on ${name}. Check for updates again.`
              : `Lost connection to ${name}. Check for updates when it reconnects.`,
        );
      } else this.runs.delete(id);
    }
    if (this.quitHold && !this.pendingDispatch()) {
      this.quitHold(false);
      this.quitHold = undefined;
    }
    if (next < Infinity && this.targets.length) this.timer = setTimeout(() => this.publish(), next - now);
    this.groups = this.targets.flatMap((target) => {
      const data = this.snapshots.get(target.id);
      const rows = offers(target.id, data?.app ?? null, data?.providers ?? []);
      for (const [key, { row }] of this.runs) {
        if (row.host !== target.id) continue;
        const i = rows.findIndex((r) => r.tool === row.tool);
        const current = rows[i];
        if (!current) rows.push(row);
        else if (row.status === "done" && (offerId(current) === key || current.version === row.version)) rows[i] = row;
        else if (running(row) && current.version !== row.version) rows[i] = row;
        else if (current.version === row.version && !(row.status === "failed" && running(current))) {
          rows[i] = { ...row, status: row.status === "queued" && current.status === "updating" ? "updating" : row.status, percent: current.percent };
        }
      }
      const order = Object.keys(tools);
      const visible = rows.filter((r) => running(r) || !this.isSnoozed(r.host, r.tool)).sort((a, b) => order.indexOf(a.tool) - order.indexOf(b.tool));
      return visible.length ? [{ target, rows: visible }] : [];
    });
    for (const listener of this.listeners) listener();
  }
  refreshHost(id: string) {
    const target = this.targets.find((t) => t.id === id);
    if (target) return this.refresh(target);
  }
  refreshAll = () => Promise.all(this.targets.map((target) => this.refresh(target)));
  follow = () => {
    for (const { target, rows } of this.groups) if (rows.some(running)) void this.refresh(target, true);
  };
  refresh(target: UpdateTarget, progressOnly = false): Promise<void> {
    const id = target.id;
    const active = this.reads.get(id);
    if (!this.targets.some((t) => t.id === id && t.connection === target.connection && !t.offline)) return Promise.resolve();
    const previous = this.snapshots.get(id);
    const busyTools = this.groups.find((group) => group.target.id === id)?.rows.filter(running) ?? [];
    const readApp = !progressOnly || busyTools.some((row) => row.tool === "milagre");
    const readProviders = !progressOnly || busyTools.some((row) => row.tool !== "milagre");
    if (active) {
      if ((!readApp || active.app) && (!readProviders || active.providers)) return active.promise;
      return (active.followup ??= active.promise.then(() => this.refresh(target)));
    }
    const read = Promise.allSettled([
      readApp ? target.app() : (previous?.app ?? null),
      readProviders ? target.providers() : (previous?.providers ?? []),
      this.readOutcomes(target),
    ]).then(([app, providers, outcomes]) => {
      if (this.reads.get(id)?.promise !== read) return;
      this.reads.delete(id);
      const freshApp = readApp && app.status === "fulfilled";
      const freshProviders = readProviders && providers.status === "fulfilled" && Array.isArray(providers.value);
      const data = {
        app: app.status === "fulfilled" ? app.value : null,
        providers: providers.status === "fulfilled" && Array.isArray(providers.value) ? providers.value : [],
      };
      this.snapshots.set(id, data);
      for (const [key, run] of this.runs) {
        const { row } = run;
        if (row.host !== id) continue;
        if (run.requestId) {
          const result = outcomes.status === "fulfilled" ? outcomes.value.get(run.requestId) : null;
          if (result?.status === "installed") this.finish(row, result.version);
          else if (result?.status === "failed") this.fail(row, result.error || "Update failed. Try again.");
          continue;
        }
        if (run.restarting && freshApp && data.app?.current === row.version) this.finish(row);
        else if (run.restarting && run.unconfirmed && freshApp && data.app?.status === "installing" && data.app.version === row.version)
          run.unconfirmed = false;
        else if (run.restarting && freshApp && data.app?.error) this.fail(row, data.app.error);
        else if (
          row.status === "failed" &&
          (row.tool === "milagre" ? freshApp : freshProviders) &&
          !offers(id, data.app, data.providers).some((item) => offerId(item) === key)
        )
          this.runs.delete(key);
      }
      return this.publish();
    });
    this.reads.set(id, { app: readApp, providers: readProviders, promise: read });
    return read;
  }
  private async readOutcomes(target: UpdateTarget) {
    const results = new Map<string, InstallOutcome | null>();
    const reads: Promise<void>[] = [];
    for (const { row, requestId } of this.runs.values()) {
      if (row.host !== target.id || !requestId) continue;
      reads.push(target.outcome(requestId).then((result) => void results.set(requestId, result)));
    }
    await Promise.allSettled(reads);
    return results;
  }
  private finish(row: Offer, installedVersion = row.version) {
    const data = this.snapshots.get(row.host);
    if (data && row.tool !== "milagre") data.providers = data.providers.filter((p) => p.provider !== row.tool || p.version !== row.version);
    this.runs.set(offerId(row), { row: { ...row, version: installedVersion || row.version, status: "done", error: undefined }, until: this.now() + 1200 });
  }
  private fail(row: Offer, error: string) {
    this.runs.set(offerId(row), { row: { ...row, status: "failed", error } });
  }
  private changed() {
    return new Promise<void>((resolve) => {
      const unsubscribe = this.subscribe(() => {
        unsubscribe();
        resolve();
      });
    });
  }
  private offline(target: UpdateTarget) {
    return this.targets.find((item) => item.id === target.id)?.offline;
  }
  private async retryDownload(target: UpdateTarget, row: Offer, current: () => boolean, deadline: number) {
    const checkDeadline = () => {
      if (this.now() >= deadline) throw new Error("Download is taking longer than expected. Check again later.");
    };
    checkDeadline();
    let state = await target.check();
    checkDeadline();
    while (state?.status === "checking" || state?.status === "downloading") {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      while (current() && this.offline(target)) await this.changed();
      if (!current()) throw new Error("Computer disconnected.");
      checkDeadline();
      state = await target.app();
      checkDeadline();
      if (state?.version && state.version !== row.version) throw new Error("A newer version is available. Check again.");
    }
    return state;
  }
  private async apply(target: UpdateTarget, run: Run, queued = false) {
    const row = run.row;
    const key = offerId(row);
    const current = () => this.runs.get(key) === run;
    while (current() && this.offline(target)) await this.changed();
    if (!current()) return;
    if (!queued) run.row = { ...row, status: "updating" };
    this.publish();
    try {
      if (row.tool !== "milagre") {
        const requestId = target.createRequestId?.() ?? crypto.randomUUID();
        const result = await target.install(row.tool, row.version, requestId);
        if (!current()) return;
        if (result.delivery === "unknown") {
          this.reads.delete(target.id);
          run.requestId = requestId;
          run.until = this.now() + RESTART_GIVE_UP_MS;
          this.publish();
          void this.refresh(target, true);
          while (current()) await this.changed();
          return;
        }
        if (!result.ok) throw new Error(result.error || "Update failed. Try again.");
        this.reads.delete(target.id);
        this.finish(row, result.version);
        for (const next of this.runs.values()) {
          if (next.row.host === row.host && next.row.tool !== "milagre" && next.row.status === "queued") next.row = { ...next.row, status: "updating" };
        }
      } else {
        await this.applyApp(target, run, current);
      }
    } catch (error) {
      if (!current()) return;
      this.fail(row, ipcErrorMessage(error));
    }
    this.publish();
  }
  private async applyApp(target: UpdateTarget, run: Run, current: () => boolean) {
    const { row } = run;
    const deadline = this.now() + RESTART_GIVE_UP_MS;
    let retry = row.retryDownload;
    while (current()) {
      if (this.offline(target)) {
        await this.changed();
        continue;
      }
      let state: HostUpdate;
      try {
        state = await (retry ? this.retryDownload(target, row, current, deadline) : target.app());
      } catch (error) {
        if (this.offline(target)) continue;
        throw error;
      }
      retry = false;
      if (!current() || this.offline(target)) continue;
      if (state?.current === row.version) return this.finish(row);
      if (state?.status !== "downloaded" || state.version !== row.version)
        throw new Error(state?.error || "Update is no longer ready. Check for updates again.");
      if (target.local) {
        while (current() && this.pendingDispatch()) await this.changed();
        if (!current()) return;
      }
      run.sending = true;
      if (target.local) this.publish();
      const result = await target.restart(row.version);
      if (!current()) return;
      const unconfirmed = typeof result === "object" && result !== null && "delivery" in result && result.delivery === "unknown";
      this.reads.delete(target.id);
      this.runs.set(offerId(row), { row, restarting: true, unconfirmed, until: this.now() + RESTART_GIVE_UP_MS });
      return;
    }
  }
  restartingLocally() {
    const local = this.targets.find((target) => target.local);
    return !!local && [...this.runs.values()].some((run) => run.row.host === local.id && (run.sending || run.restarting));
  }
  update = async (selection: Offer[]) => {
    if (this.restartingLocally()) return;
    const ids = new Set(selection.map(offerId));
    const batches = this.groups.flatMap(({ target, rows }) => {
      if (target.offline || rows.some(blocksInstall)) return [];
      const selected = rows.filter((r) => ids.has(offerId(r)) && actionable(r));
      if (!selected.length) return [];
      const runs = selected.map((row): Run => ({ row: { ...row, status: "queued", error: undefined } }));
      return [{ target, runs }];
    });
    if (!batches.length) return;
    const hold = this.targets.find((target) => target.local)?.holdQuit;
    if (hold && batches.some(({ target, runs }) => !target.local || runs.some(({ row }) => row.tool !== "milagre"))) {
      if (!hold(true)) return;
      this.quitHold = hold;
    }
    for (const { runs } of batches) for (const run of runs) this.runs.set(offerId(run.row), run);
    this.publish();
    await Promise.all(
      batches.map(async ({ target, runs }) => {
        const cli = runs.filter(({ row }) => row.tool !== "milagre");
        if (cli.every(({ row }) => row.hostQueue)) await Promise.all(cli.map((run, index) => this.apply(target, run, index > 0)));
        else for (const run of cli) await this.apply(target, run);
        const app = runs.find(({ row }) => row.tool === "milagre");
        if (app && !target.local) await this.apply(target, app);
      }),
    );
    for (const { target, runs } of batches) {
      const app = runs.find(({ row }) => row.tool === "milagre");
      if (target.local && app) await this.apply(target, app);
    }
  };
}
