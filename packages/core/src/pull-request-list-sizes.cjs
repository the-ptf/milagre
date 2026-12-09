const { background } = require("./process-lanes.cjs");
const { STATS } = require("./pull-request-list-pages.cjs");

// 25 PRs a query keeps each under GitHub's ten-second limit: four such queries take about 1 s, one of 100 up to 5 s.
const STATS_BATCH = 25;
const RUNNING_STATS_MS = 20_000;
const NAME = /^[A-Za-z0-9_.-]+$/;
const PR_URL = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/;
const rollupOf = (node) => node?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null;

/**
 * Sizes and check counts of list rows, kept in `stats` by URL and read again when a row's update time or check state
 * moves, or every 20 s while its checks run. `size` answers whether any changed, or null when none needed reading.
 */
function createPullRequestSizes({ graphql, partialData, now, stats }) {
  const sizing = new Set();

  function needsSize(node) {
    const known = stats.get(node.url);
    const rollup = rollupOf(node);
    if (!known || known.updatedAt !== node.updatedAt || known.rollup !== rollup) return true;
    return (rollup === "PENDING" || rollup === "EXPECTED") && now() - known.at >= RUNNING_STATS_MS;
  }

  /** Reads the sizes and check counts of the rows in `entry` that lack them or changed since, 25 PRs a query, while `live()`. */
  async function size(entry, live = () => true) {
    const wanted = [];
    for (const query of entry.queries.values())
      for (const node of query.rows.values()) {
        const match = PR_URL.exec(node.url ?? "");
        if (match && NAME.test(match[1]) && NAME.test(match[2]) && !sizing.has(node.url) && needsSize(node)) wanted.push({ node, match });
      }
    if (!wanted.length) return null;
    for (const { node } of wanted) sizing.add(node.url);
    let landed = false;
    try {
      const batches = [];
      for (let index = 0; index < wanted.length; index += STATS_BATCH) batches.push(wanted.slice(index, index + STATS_BATCH));
      await background(() =>
        Promise.all(
          batches.map(async (batch) => {
            const fields = batch.map(
              ({ match }, index) => `p${index}:repository(owner:"${match[1]}",name:"${match[2]}"){pullRequest(number:${Number(match[3])}){${STATS}}}`,
            );
            const result = await graphql(`query{${fields.join(" ")}}`, {}).catch((error) => ({ data: partialData(error) ?? {} }));
            batch.forEach(({ node }, index) => {
              const pr = result?.data?.[`p${index}`]?.pullRequest;
              if (!pr || !live()) return;
              const rollup = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup;
              const sized = { additions: pr.additions, deletions: pr.deletions, rollup: rollup?.state ?? null, contexts: rollup?.contexts ?? null };
              const { at: _at, updatedAt: _updatedAt, ...before } = stats.get(node.url) ?? {};
              stats.set(node.url, { at: now(), updatedAt: node.updatedAt, ...sized });
              landed ||= JSON.stringify(before) !== JSON.stringify(sized);
            });
          }),
        ),
      );
    } finally {
      for (const { node } of wanted) sizing.delete(node.url);
    }
    return landed;
  }

  return { size };
}

module.exports = { createPullRequestSizes, rollupOf, NAME, PR_URL };
