const assert = require("node:assert/strict");
const test = require("node:test");
const { nextRun } = require("./cron.cjs");

const after = Date.UTC(2026, 11, 1);

for (const [expr, day] of [
  ["0 9 */2 * 1", 7],
  ["0 9 1-31 * 1", 1],
  ["0 9 6 * */2", 6],
  ["0 9 7 * 0-6", 1],
]) {
  test(`nextRun matches cron day fields for ${expr}`, () => {
    assert.equal(nextRun(expr, "UTC", after), Date.UTC(2026, 11, day, 9));
  });
}
