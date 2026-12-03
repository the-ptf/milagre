/**
 * The host side of a viewer receiver (simulator or browser): one viewer at a time, only `methods`, only to the viewer it
 * opened. A receiver cannot address another viewer or call arbitrary RPC. `transform` may rewrite a result before it is
 * sent (mobile swaps frame bytes for a local file); it does not run once the bridge is disposed.
 */
export function createViewerBridge({ channel, noun, methods }, call, respond, transform = (_method, result) => result) {
  const viewers = new Set();
  const openings = new Map();
  let disposed = false;
  const close = (viewerId) =>
    Promise.resolve()
      .then(() => call("close", { viewerId }))
      .catch(() => {});
  return {
    async receive(message) {
      if (disposed || !message || message.channel !== channel || !Number.isSafeInteger(message.id)) return;
      const { id, method, args } = message;
      if (message.event === "cancel") {
        const opening = openings.get(id);
        if (opening) {
          opening.cancelled = true;
          if (opening.viewerId) {
            viewers.delete(opening.viewerId);
            await close(opening.viewerId);
            openings.delete(id);
          }
        }
        return;
      }
      const reply = (value) => {
        if (!disposed) respond({ channel, id, ...value });
      };
      try {
        if (!methods.includes(method)) throw new Error(`Unknown ${noun} command.`);
        if (!args || typeof args !== "object") throw new Error(`Invalid ${noun} request.`);
        if (method === "open") {
          if ([...openings.values()].some((value) => !value.cancelled) || viewers.size) throw new Error("Close the current viewer before opening another.");
          const opening = { cancelled: false, viewerId: null };
          openings.set(id, opening);
          let result;
          try {
            result = await call(method, args);
          } catch (error) {
            openings.delete(id);
            throw error;
          }
          if (disposed || opening.cancelled) {
            if (result?.viewerId) await close(result.viewerId);
            openings.delete(id);
            return;
          }
          opening.viewerId = result.viewerId;
          viewers.add(result.viewerId);
          reply({ result });
        } else {
          if (!viewers.has(args.viewerId)) throw new Error(`This ${noun} viewer is closed.`);
          // Keep ownership until close finishes, so disposal can still close an in-flight request.
          let result;
          try {
            result = await call(method, args);
          } finally {
            // A network failure must not bind Retry to a dead capability. The host also expires disconnected viewers.
            if (method === "close") {
              viewers.delete(args.viewerId);
              for (const [requestId, item] of openings) if (item.viewerId === args.viewerId) openings.delete(requestId);
            }
          }
          if (!disposed) reply({ result: await transform(method, result) });
        }
      } catch (error) {
        reply({ error: error instanceof Error ? error.message : `${noun[0].toUpperCase()}${noun.slice(1)} request failed.` });
      }
    },
    dispose() {
      disposed = true;
      for (const viewerId of viewers) void close(viewerId);
      viewers.clear();
      openings.clear();
    },
  };
}
