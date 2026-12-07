const { LOCAL_COMPUTER } = require("@milagre/shared/chat-scopes");

/**
 * One imported profile for the phone. `site` is the title a phone from before profile imports shows, since it reads
 * one row per site; a current phone reads `sites`.
 * @param {{ from: string; at: number; sites?: unknown }} item
 */
function importedRow({ from, at, sites }) {
  const names = Array.isArray(sites) ? sites.filter((site) => typeof site === "string") : [];
  return { from, at, sites: names, site: `${names.length} ${names.length === 1 ? "site" : "sites"}` };
}

const BROWSER_SIGN_IN_METHODS = Object.freeze(["browser:sign-ins", "browser:sign-ins:clear"]);

/**
 * @param {{
 *   desktop: { invoke(method: string, args: unknown[]): Promise<any> };
 *   computers: () => { id: string; name: string }[];
 * }} options
 */
function createHostBrowserSignIns({ desktop, computers }) {
  const sessions = () => [{ id: LOCAL_COMPUTER, name: null }, ...computers().map(({ id, name }) => ({ id, name }))];
  return {
    /** @param {string} method @param {unknown[]} args */
    async invoke(method, args) {
      if (method === "browser:sign-ins") {
        const imported = await desktop.invoke("browser-panel:imported-sites", []).catch(() => []);
        return {
          sessions: sessions(),
          imported: Array.isArray(imported) ? imported.map(importedRow) : [],
        };
      }
      if (method === "browser:sign-ins:clear") {
        const [computerId] = args;
        if (!sessions().some((session) => session.id === computerId)) throw new Error("This Mac has no Browser sign-ins for that computer.");
        return desktop.invoke("browser-panel:clear-sign-ins", [computerId]);
      }
      throw new Error(`Unknown command: ${method}`);
    },
  };
}

module.exports = { BROWSER_SIGN_IN_METHODS, createHostBrowserSignIns };
