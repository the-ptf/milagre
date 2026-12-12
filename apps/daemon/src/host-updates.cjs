const APP_UPDATE_METHODS = Object.freeze(["app-update:state", "app-update:check", "app-update:install", "app-update:install-version"]);

/** @param {{ invoke(method: string, args: unknown[]): Promise<any> }} desktop the host's desktop commands */
function createHostUpdates(desktop, cliUpdatesPending = () => false) {
  function requireIdle() {
    if (cliUpdatesPending()) throw new Error("A CLI update is still running on this computer. Retry the restart when it finishes.");
  }
  async function read() {
    try {
      const [state, current] = await Promise.all([desktop.invoke("update:state", []), desktop.invoke("app:version", [])]);
      return { ...state, current };
    } catch (error) {
      if (error?.code === "CAPABILITY_UNAVAILABLE") return null;
      throw error;
    }
  }
  const start = (method) => {
    desktop.invoke(method, []).catch(() => {});
  };
  return {
    requireIdle,
    invoke(method, args = []) {
      if (method === "app-update:state") return read();
      if (method === "app-update:check") {
        start("update:check");
        return read();
      }
      if (method === "app-update:install-version") {
        const [version] = args;
        if (typeof version !== "string" || !version) return Promise.reject(new Error("Select an update version."));
        return read().then(async (state) => {
          if (state?.status !== "downloaded" || state.version !== version) throw new Error("The selected update is no longer ready. Check for updates again.");
          requireIdle();
          await desktop.invoke("update:install-version", [version]);
          return { ...state, status: "installing" };
        });
      }
      if (method === "app-update:install")
        return read().then((state) => {
          if (state?.status !== "downloaded") throw new Error("No update is ready to install. Check for updates first.");
          requireIdle();
          start("update:install");
          const installing = () => ({ ...state, status: "installing" });
          return read().then((next) => next ?? installing(), installing);
        });
      return Promise.reject(new Error(`Unknown command: ${method}`));
    },
  };
}

module.exports = { APP_UPDATE_METHODS, createHostUpdates };
