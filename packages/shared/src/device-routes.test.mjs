import { test } from "node:test";
import assert from "node:assert/strict";
import { connectDeviceRoutes } from "./route-supervisor.mjs";

test("device connections prefer LAN, then Tailscale, then the saved remote fallback", async () => {
  const dialed = [];
  const result = await connectDeviceRoutes({
    primary: "remote",
    direct: ["lan", "tailscale"],
    probe: async () => true,
    connect: async (endpoint) => {
      dialed.push(endpoint);
      if (endpoint === "lan") throw new Error("gone");
      return endpoint;
    },
  });
  assert.equal(result.connection, "tailscale");
  assert.deepEqual(dialed, ["lan", "tailscale"]);
  const fallback = await connectDeviceRoutes({
    primary: "remote",
    direct: ["lan"],
    probe: async () => false,
    connect: async (endpoint) => endpoint,
  });
  assert.equal(fallback.connection, "remote");
});

test("unanswered private probes release the primary dial after the LAN head start", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const dialed = [];
  const selected = connectDeviceRoutes({
    primary: "remote",
    direct: ["lan", "tailscale"],
    probe: () => new Promise(() => {}),
    connect: async (endpoint) => {
      dialed.push(endpoint);
      return endpoint;
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(dialed, []);
  t.mock.timers.tick(174);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(dialed, []);
  t.mock.timers.tick(1);
  assert.equal((await selected).endpoint, "remote");
  assert.deepEqual(dialed, ["remote"]);
});

test("a rejected pinned identity never retries another route", async () => {
  const refusal = new Error("wrong key");
  const dialed = [];
  await assert.rejects(
    connectDeviceRoutes({
      primary: "remote",
      direct: ["lan", "tailscale"],
      probe: async () => true,
      connect: async (endpoint) => {
        dialed.push(endpoint);
        throw refusal;
      },
      final: (error) => error === refusal,
    }),
    refusal,
  );
  assert.deepEqual(dialed, ["lan"]);
});

test("a responsive route gets a chance while a preferred probe is still pending", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const selected = connectDeviceRoutes({
    primary: "remote",
    direct: ["lan", "tailscale"],
    probe: (endpoint) => (endpoint === "lan" ? new Promise(() => {}) : Promise.resolve(true)),
    connect: async (endpoint) => endpoint,
  });
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.runAll();
  assert.equal((await selected).endpoint, "tailscale");
});

test("the preferred probe can answer within the grace period", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let answer;
  const preferred = new Promise((resolve) => (answer = resolve));
  const selected = connectDeviceRoutes({
    primary: "remote",
    direct: ["lan", "tailscale"],
    probe: (endpoint) => (endpoint === "lan" ? preferred : Promise.resolve(true)),
    connect: async (endpoint) => endpoint,
  });
  await new Promise((resolve) => setImmediate(resolve));
  answer(true);
  assert.equal((await selected).endpoint, "lan");
});

test("closing during probes never opens a socket, and private pairing never adds a public route", async () => {
  let cancel = false;
  const dialed = [];
  await assert.rejects(
    connectDeviceRoutes({
      primary: "lan",
      direct: ["lan", "tailscale"],
      probe: async () => {
        cancel = true;
        return true;
      },
      stopped: () => cancel,
      connect: async (endpoint) => dialed.push(endpoint),
    }),
    /cancelled/,
  );
  assert.deepEqual(dialed, []);
  await assert.rejects(
    connectDeviceRoutes({
      primary: "lan",
      direct: ["lan", "tailscale"],
      probe: async () => true,
      connect: async (endpoint) => {
        dialed.push(endpoint);
        throw new Error("offline");
      },
    }),
    /offline/,
  );
  assert.deepEqual(dialed, ["lan", "tailscale"]);
});
