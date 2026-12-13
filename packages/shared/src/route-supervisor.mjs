export const PROBE_TIMEOUT = 2_500;
/** An endpoint that answered its probe but would not open waits this long before it is tried again. */
export const HOLD_MS = 5 * 60_000;
const PRIMARY = { kind: "primary" };
const PRIORITY_GRACE_MS = 75;
const DIRECT_PROBE_HEAD_START_MS = 175;

async function* reachableRoutes(endpoints, probe) {
  const routes = [...new Set(endpoints)].map((endpoint) => {
    const route = { endpoint, answered: undefined };
    route.pending = Promise.resolve()
      .then(() => probe(endpoint))
      .catch(() => false)
      .then((answered) => (route.answered = !!answered));
    return route;
  });
  let headStartTimer;
  let headStartOver = false;
  const headStart = new Promise((resolve) => {
    headStartTimer = setTimeout(() => {
      headStartOver = true;
      resolve(undefined);
    }, DIRECT_PROBE_HEAD_START_MS);
  });
  try {
    while (routes.length) {
      let best = routes.findIndex((route) => route.answered);
      const pending = routes.filter((route) => route.answered === undefined);
      if (best < 0) {
        if (!pending.length || headStartOver) return;
        await Promise.race([headStart, ...pending.map((route) => route.pending)]);
        continue;
      }
      if (routes.slice(0, best).some((route) => route.answered === undefined)) {
        let timer;
        try {
          const grace = new Promise((resolve) => {
            timer = setTimeout(() => resolve(false), PRIORITY_GRACE_MS);
          });
          for (;;) {
            const preferred = routes.slice(0, best).filter((route) => route.answered === undefined);
            if (!preferred.length || !(await Promise.race([grace, ...preferred.map((route) => route.pending.then(() => true))]))) break;
            best = routes.findIndex((route) => route.answered);
          }
        } finally {
          clearTimeout(timer);
        }
      }
      const [selected] = routes.splice(
        routes.findIndex((route) => route.answered),
        1,
      );
      yield selected.endpoint;
    }
  } finally {
    clearTimeout(headStartTimer);
  }
}

/** Try reachable private routes with a short grace period for preferred addresses, then the saved fallback. */
export async function connectDeviceRoutes({ primary, direct = [], probe, connect, stopped = () => false, final = () => false }) {
  let primaryFailure;
  for await (const endpoint of reachableRoutes(direct, probe)) {
    if (stopped()) throw new Error("Connection cancelled");
    try {
      return { connection: await connect(endpoint), endpoint };
    } catch (error) {
      if (final(error) || stopped()) throw error;
      if (endpoint === primary) primaryFailure = error;
    }
  }
  if (stopped()) throw new Error("Connection cancelled");
  if (primaryFailure) throw primaryFailure;
  return { connection: await connect(primary), endpoint: primary };
}

function closeQuietly(transport) {
  try {
    transport.close();
  } catch {}
}

async function settled(run) {
  try {
    return (await run()) !== false;
  } catch {
    return false;
  }
}

export function createRouteSupervisor({ lan, probe, openLan, now = Date.now }) {
  let active = PRIMARY;
  let walking = null;
  let closed = false;
  let lastWorking;
  const held = new Map();
  const listeners = new Set();
  const retiring = new Set();

  function retireQuietly(transport) {
    if (!transport.closeWhenIdle) return closeQuietly(transport);
    retiring.add(transport);
    try {
      transport.closeWhenIdle(() => retiring.delete(transport));
    } catch {
      retiring.delete(transport);
      closeQuietly(transport);
    }
  }

  function set(next, retire = closeQuietly) {
    const previous = active;
    if (previous === next) return;
    active = next;
    // oxlint-disable-next-line unicorn/no-useless-spread -- a listener may (un)subscribe during notification; a live Set would revisit it.
    for (const listener of [...listeners]) {
      try {
        listener(next);
      } catch {}
    }
    if (previous.kind === "lan") retire(previous.transport);
  }

  function lost() {
    set(PRIMARY);
    if (!closed) void supervisor.check().catch(() => {});
  }

  async function walk() {
    const route = lan();
    if (active.kind === "lan") {
      const current = active;
      const { endpoint, transport } = current;
      const listed = route?.endpoints.includes(endpoint);
      const answered = listed && (await probe(endpoint, route.hostId).catch(() => false));
      if (closed) return active;
      if (active === current) {
        const working = answered ? await settled(() => transport.ready()) : listed && !!transport.alive && (await settled(() => transport.alive()));
        if (closed) return active;
        if (active === current) {
          if (working) return active;
          if (answered) held.set(endpoint, now() + HOLD_MS);
          set(PRIMARY, retireQuietly);
        }
      }
    }
    if (!route) return active;
    const candidates = route.endpoints.filter((endpoint) => (held.get(endpoint) ?? 0) <= now());
    if (lastWorking?.hostId === route.hostId && candidates.includes(lastWorking.endpoint)) candidates.unshift(lastWorking.endpoint);
    for await (const endpoint of reachableRoutes(candidates, (address) => probe(address, route.hostId))) {
      if (closed) return active;
      let opened;
      try {
        opened = await openLan(endpoint, route, () => {
          if (opened && active.kind === "lan" && active.transport === opened) lost();
        });
      } catch {
        held.set(endpoint, now() + HOLD_MS);
        continue;
      }
      if (closed) {
        closeQuietly(opened);
        return active;
      }
      lastWorking = { hostId: route.hostId, endpoint };
      set({ kind: "lan", endpoint, transport: opened });
      return active;
    }
    return active;
  }

  const supervisor = {
    current: () => active,
    check() {
      if (closed) return Promise.resolve(active);
      walking ??= walk().finally(() => {
        walking = null;
      });
      return walking;
    },
    suspend() {
      set(PRIMARY);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      closed = true;
      listeners.clear();
      const previous = active;
      active = PRIMARY;
      if (previous.kind === "lan") closeQuietly(previous.transport);
      for (const transport of retiring) closeQuietly(transport);
      retiring.clear();
    },
  };
  return supervisor;
}
