const path = require("node:path");
const { createDesignSettings } = require("../design-settings.cjs");

function createRemoteDelegation({ dataDir, remoteComputers }) {
  const settings = createDesignSettings(path.join(dataDir, "remote-delegation.json"), { name: "Delegating to other computers", missing: false });
  const remote = remoteComputers && {
    enabled: () => settings.enabled(),
    list: () => remoteComputers.list(),
    computer: (name) => {
      const wanted = String(name ?? "").trim();
      const computers = remoteComputers.list();
      return computers.find((item) => item.id === wanted) ?? computers.find((item) => item.name.toLowerCase() === wanted.toLowerCase()) ?? null;
    },
    invoke: (id, method, args) => remoteComputers.invoke(id, method, args),
    thisMac: () => remoteComputers.thisMac(),
  };
  return { settings, remote };
}

module.exports = { createRemoteDelegation };
