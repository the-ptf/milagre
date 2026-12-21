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

/**
 * Delegation reports from paired computers: taken as they come, collected when a computer comes back online, settled when
 * one is removed. `removeLinks(drop)` drops a removed computer's Links, and those of every computer missing from the paired
 * list the daemon sends once it has read it and after each change, so a Link to a computer unpaired while Milagre was down
 * goes too.
 */
function followRemoteDelegations(remoteComputers, linked, removeLinks = async () => {}) {
  remoteComputers?.onEvent?.((computerId, channel, payload) => {
    if (channel === "delegation:report")
      void linked.remoteFinished(computerId, payload).catch((error) => console.warn("Milagre couldn't take a Delegation report:", error.message));
  });
  remoteComputers?.onOnline?.((computerId) => {
    void linked.catchUp(computerId).catch((error) => console.warn("Milagre couldn't collect Delegation reports:", error.message));
  });
  remoteComputers?.onRemoved?.((computerId, hostId) => {
    void linked.computerRemoved(computerId).catch((error) => console.warn("Milagre couldn't settle a removed computer's Delegations:", error.message));
    if (hostId)
      void removeLinks((registry) => registry.removeHostLinks(hostId)).catch((error) =>
        console.warn("Milagre couldn't drop a removed computer's Links:", error.message),
      );
  });
  remoteComputers?.onPaired?.((hostIds) => {
    void removeLinks((registry) => registry.keepHostLinks(hostIds)).catch((error) =>
      console.warn("Milagre couldn't drop the Links of unpaired computers:", error.message),
    );
  });
}

module.exports = { createRemoteDelegation, followRemoteDelegations };
