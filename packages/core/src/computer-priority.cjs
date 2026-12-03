const { run } = require("./computer-resources.cjs");

/**
 * Background priority for the agents of Chats nobody is looking at, so a build in the Chat in view keeps the CPU. macOS
 * only (taskpolicy); Linux can lower a process's priority but not raise it back without root, and Windows has no
 * equivalent we use, so both report `supported: false`. Only agent processes Milagre started are touched, and every one
 * put in the background is put back when its Chat comes into view or the setting goes off.
 */
function createComputerPriority({ items, enabled, focused = () => [], exec = run, platform = process.platform }) {
  const lowered = new Set();
  const set = (flag, pids) => Promise.all(pids.map((pid) => exec("taskpolicy", [flag, "-p", String(pid)], { allowFailure: true }).catch(() => "")));
  return {
    supported: platform === "darwin",
    async apply() {
      if (platform !== "darwin" || (!enabled() && !lowered.size)) return;
      const agents = (await items()).filter((item) => item.kind === "agent");
      const inView = new Set(focused());
      const want = enabled() ? agents.filter((item) => !inView.has(item.chatId)).flatMap((item) => item.pids) : [];
      const alive = new Set(agents.flatMap((item) => item.pids));
      const down = want.filter((pid) => !lowered.has(pid));
      const up = [...lowered].filter((pid) => !want.includes(pid) && alive.has(pid));
      for (const pid of lowered) if (!alive.has(pid)) lowered.delete(pid);
      await set("-b", down);
      for (const pid of down) lowered.add(pid);
      await set("-B", up);
      for (const pid of up) lowered.delete(pid);
    },
  };
}

module.exports = { createComputerPriority };
