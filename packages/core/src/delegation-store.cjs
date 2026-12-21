const fs = require("node:fs/promises");
const path = require("node:path");

function jsonFileStore(file) {
  let queue = Promise.resolve();
  let counter = 0;
  return {
    async load() {
      try {
        const data = JSON.parse(await fs.readFile(file, "utf8"));
        const list = (key) => (Array.isArray(data?.[key]) ? data[key] : []);
        return { delegations: list("delegations"), negotiations: list("negotiations"), grants: list("grants") };
      } catch (error) {
        if (error.code === "ENOENT" || error instanceof SyntaxError) return { delegations: [], negotiations: [], grants: [] };
        throw error;
      }
    },
    save(data) {
      const text = JSON.stringify(data, null, 2);
      queue = queue
        .catch(() => {})
        .then(async () => {
          await fs.mkdir(path.dirname(file), { recursive: true });
          const temporary = `${file}.${process.pid}.${++counter}.tmp`;
          await fs.writeFile(temporary, text);
          await fs.rename(temporary, file);
        });
      return queue;
    },
    idle() {
      return queue.catch(() => {});
    },
  };
}

module.exports = { jsonFileStore };
