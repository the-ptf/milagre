const net = require("node:net");
const { performance } = require("node:perf_hooks");

const PROFILES = {
  lan: { rttMs: 4, downBps: Number.POSITIVE_INFINITY, upBps: Number.POSITIVE_INFINITY, jitterMs: 0 },
  good: { rttMs: 60, downBps: 20_000_000, upBps: 10_000_000, jitterMs: 10 },
  poor: { rttMs: 400, downBps: 1_500_000, upBps: 500_000, jitterMs: 100 },
  bad: { rttMs: 800, downBps: 400_000, upBps: 200_000, jitterMs: 250 },
};

function resolveProfile(profile) {
  if (typeof profile === "string") {
    const found = PROFILES[profile];
    if (!found) throw new Error(`Unknown throttle profile ${profile}. Use ${Object.keys(PROFILES).join(", ")}.`);
    return found;
  }
  return profile;
}

function bytesPerMs(bps) {
  return bps === Number.POSITIVE_INFINITY ? Number.POSITIVE_INFINITY : bps / 8000;
}

function startThrottleProxy({ targetHost = "127.0.0.1", targetPort, profile = "good", random = Math.random }) {
  const state = {
    profile: resolveProfile(profile),
    downBytes: 0,
    upBytes: 0,
    lastDeliveredAt: { down: 0, up: 0 },
  };
  const sockets = new Set();
  const timers = new Set();

  function trackSocket(socket) {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  }

  function pipeDirection(source, dest, direction) {
    const queue = [];
    let timer = null;

    function clearTimer() {
      if (timer === null) return;
      clearTimeout(timer);
      timers.delete(timer);
      timer = null;
    }

    function schedule() {
      if (timer !== null || !queue.length || dest.destroyed) return;
      const wait = Math.max(0, Math.ceil(queue[0].deliverAt - performance.now()));
      const handle = setTimeout(() => {
        timers.delete(handle);
        timer = null;
        drain();
      }, wait);
      timer = handle;
      timers.add(handle);
    }

    function drain() {
      const now = performance.now();
      while (queue.length && queue[0].deliverAt <= now + 0.5) {
        const item = queue.shift();
        if (dest.destroyed) return;
        if (item.end) {
          dest.end();
        } else {
          if (direction === "down") state.downBytes += item.chunk.length;
          else state.upBytes += item.chunk.length;
          dest.write(item.chunk);
        }
      }
      schedule();
    }

    source.on("data", (chunk) => {
      const now = performance.now();
      const active = state.profile;
      const rate = bytesPerMs(direction === "down" ? active.downBps : active.upBps);
      const serializationMs = rate === Number.POSITIVE_INFINITY ? 0 : chunk.length / rate;
      const jitter = active.jitterMs > 0 ? random() * active.jitterMs : 0;
      const deliverAt = Math.max(now + active.rttMs / 2 + jitter, state.lastDeliveredAt[direction]) + serializationMs;
      state.lastDeliveredAt[direction] = deliverAt;
      queue.push({ chunk, deliverAt });
      schedule();
    });

    source.on("end", () => {
      const now = performance.now();
      const deliverAt = Math.max(now + state.profile.rttMs / 2, state.lastDeliveredAt[direction]);
      state.lastDeliveredAt[direction] = deliverAt;
      queue.push({ end: true, deliverAt });
      schedule();
    });

    const abort = () => {
      clearTimer();
      queue.length = 0;
      if (!dest.destroyed) dest.destroy();
    };
    source.on("error", abort);
    dest.on("error", abort);
    dest.on("close", () => {
      clearTimer();
      queue.length = 0;
      if (!source.destroyed) source.destroy();
    });
  }

  const server = net.createServer((client) => {
    const upstream = net.connect({ host: targetHost, port: targetPort });
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    trackSocket(client);
    trackSocket(upstream);
    pipeDirection(client, upstream, "up");
    pipeDirection(upstream, client, "down");
  });

  function dropConnections() {
    for (const handle of timers) clearTimeout(handle);
    timers.clear();
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    state.lastDeliveredAt.down = 0;
    state.lastDeliveredAt.up = 0;
  }

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      const { port } = server.address();
      resolve({
        port,
        url: `ws://127.0.0.1:${port}`,
        setProfile(next) {
          state.profile = resolveProfile(next);
          state.lastDeliveredAt.down = 0;
          state.lastDeliveredAt.up = 0;
        },
        counters() {
          return { down: state.downBytes, up: state.upBytes };
        },
        resetCounters() {
          state.downBytes = 0;
          state.upBytes = 0;
          state.lastDeliveredAt.down = 0;
          state.lastDeliveredAt.up = 0;
        },
        dropConnections,
        activeConnections() {
          return sockets.size;
        },
        close() {
          dropConnections();
          return new Promise((done) => server.close(() => done()));
        },
      });
    });
  });
}

module.exports = { PROFILES, resolveProfile, startThrottleProxy };
