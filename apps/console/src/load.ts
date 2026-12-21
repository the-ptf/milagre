export interface LoadReport {
  computer: string;
  cpu: number;
  memoryUsed: number;
  memoryTotal: number;
  diskFree: number;
  diskTotal: number;
  battery: number | null;
  pluggedIn: boolean;
  chip: string;
}
export type LoadPoint = { at: number; cpu: number; memoryUsed: number; diskFree: number };
export type ComputerLoad = { latest: LoadReport & { at: number }; points: LoadPoint[] };
export type LoadRange = "hour" | "day";

type Value = string | number | null;

export interface Sql {
  run(query: string, ...values: Value[]): Record<string, Value>[];
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SLOT = DAY / 96;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isPercent = (value: unknown): value is number => isAmount(value) && value <= 100;

export function parseLoadReport(value: unknown): LoadReport | null {
  if (typeof value !== "object" || value === null) return null;
  const { computer, cpu, memoryUsed, memoryTotal, diskFree, diskTotal, battery = null, pluggedIn, chip } = value as Record<string, unknown>;
  if (typeof computer !== "string" || !NAME.test(computer) || !isPercent(cpu)) return null;
  if (!isAmount(memoryUsed) || !isAmount(memoryTotal) || !isAmount(diskFree) || !isAmount(diskTotal)) return null;
  if (battery !== null && !isPercent(battery)) return null;
  if (typeof pluggedIn !== "boolean" || typeof chip !== "string" || chip.length > 64) return null;
  return { computer, cpu, memoryUsed, memoryTotal, diskFree, diskTotal, battery, pluggedIn, chip };
}

export function loadStore(sql: Sql) {
  sql.run("CREATE TABLE IF NOT EXISTS computers (name TEXT PRIMARY KEY, at INTEGER NOT NULL, report TEXT NOT NULL)");
  for (const table of ["load_hour", "load_day"])
    sql.run(
      `CREATE TABLE IF NOT EXISTS ${table} (name TEXT NOT NULL, at INTEGER NOT NULL, reports INTEGER NOT NULL, cpu REAL NOT NULL, memory REAL NOT NULL, disk REAL NOT NULL, PRIMARY KEY (name, at)) WITHOUT ROWID`,
    );
  const add = (table: string, at: number, { computer, cpu, memoryUsed, diskFree }: LoadReport) =>
    sql.run(
      `INSERT INTO ${table} VALUES (?, ?, 1, ?, ?, ?) ON CONFLICT (name, at) DO UPDATE SET reports = reports + 1, cpu = cpu + excluded.cpu, memory = memory + excluded.memory, disk = disk + excluded.disk`,
      computer,
      at,
      cpu,
      memoryUsed,
      diskFree,
    );
  const pointsOf = (name: string, range: LoadRange, now: number): LoadPoint[] =>
    sql
      .run(
        `SELECT at, cpu / reports AS cpu, memory / reports AS memory, disk / reports AS disk FROM load_${range} WHERE name = ? AND at > ? ORDER BY at`,
        name,
        now - (range === "hour" ? HOUR : DAY),
      )
      .map((row) => ({ at: Number(row.at), cpu: Number(row.cpu), memoryUsed: Number(row.memory), diskFree: Number(row.disk) }));
  return {
    save(report: LoadReport, now: number) {
      sql.run("INSERT OR REPLACE INTO computers VALUES (?, ?, ?)", report.computer, now, JSON.stringify(report));
      add("load_hour", now, report);
      add("load_day", Math.floor(now / SLOT) * SLOT, report);
      sql.run("DELETE FROM load_hour WHERE name = ? AND at <= ?", report.computer, now - HOUR);
      sql.run("DELETE FROM load_day WHERE name = ? AND at <= ?", report.computer, now - DAY);
    },
    forget(name: string) {
      for (const table of ["computers", "load_hour", "load_day"]) sql.run(`DELETE FROM ${table} WHERE name = ?`, name);
    },
    read(range: LoadRange, now: number): Map<string, ComputerLoad> {
      const rows = sql.run("SELECT name, at, report FROM computers ORDER BY name");
      return new Map(
        rows.map((row) => {
          const name = String(row.name);
          const latest = { ...(JSON.parse(String(row.report)) as LoadReport), at: Number(row.at) };
          return [name, { latest, points: pointsOf(name, range, now) }];
        }),
      );
    },
  };
}
export type LoadStore = ReturnType<typeof loadStore>;
