import { execFileSync } from "node:child_process";
import { statfsSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const CPU_WINDOW = 2000;
const run = (command, ...args) => execFileSync(command, args, { encoding: "utf8", timeout: 5000 });

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const { times } of os.cpus()) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

async function cpuPercent() {
  const before = cpuTimes();
  await wait(CPU_WINDOW);
  const after = cpuTimes();
  const total = after.total - before.total;
  return total > 0 ? Math.round(1000 * (1 - (after.idle - before.idle) / total)) / 10 : 0;
}

export function memoryUsed(vmStat) {
  const page = Number(/page size of (\d+)/.exec(vmStat)?.[1] ?? 0);
  const pages = (label) => Number(new RegExp(`^"?${label}"?:\\s+(\\d+)`, "m").exec(vmStat)?.[1] ?? 0);
  return page * (pages("Anonymous pages") - pages("Pages purgeable") + pages("Pages wired down") + pages("Pages occupied by compressor"));
}

export function power(batteryStatus) {
  const percent = /(\d+)%/.exec(batteryStatus)?.[1];
  return { battery: percent === undefined ? null : Number(percent), pluggedIn: !/'Battery Power'/.test(batteryStatus) };
}

async function report() {
  process.loadEnvFile(join(os.homedir(), ".private_keys", "milagre-console.env"));
  const { CONSOLE_URL = "https://console.milagre.cloud", CONSOLE_COMPUTER, CONSOLE_CLIENT_ID, CONSOLE_CLIENT_SECRET } = process.env;
  const disk = statfsSync(os.homedir());
  const body = {
    computer: CONSOLE_COMPUTER,
    cpu: await cpuPercent(),
    memoryUsed: memoryUsed(run("/usr/bin/vm_stat")),
    memoryTotal: os.totalmem(),
    diskFree: disk.bavail * disk.bsize,
    diskTotal: disk.blocks * disk.bsize,
    chip: os.cpus()[0]?.model ?? "",
    ...power(run("/usr/bin/pmset", "-g", "batt")),
  };
  const answer = await fetch(new URL("/api/load", CONSOLE_URL), {
    method: "POST",
    headers: { "content-type": "application/json", "cf-access-client-id": CONSOLE_CLIENT_ID, "cf-access-client-secret": CONSOLE_CLIENT_SECRET },
    body: JSON.stringify(body),
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  if (answer.status !== 204) throw new Error(`The console answered ${answer.status}.`);
}

if (import.meta.main) await report();
