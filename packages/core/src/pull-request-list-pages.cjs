// GitHub answers 502 once a query runs past ten seconds. Sizes and check counts made a 99-row page take up to 7 s, so a
// page reads only what a row needs to sort and filter, and the sizes and counts follow (pull-request-list-sizes.cjs).
const PAGE = 99;

const ROW_FIELDS = `number title url state isDraft createdAt updatedAt mergeable reviewDecision headRefName baseRefName
author{login avatarUrl} repository{nameWithOwner} labels(first:10){nodes{name color}}
reviewRequests(first:20){nodes{requestedReviewer{__typename ... on User{login}}}}`;
const STATS = `additions deletions commits(last:1){nodes{commit{statusCheckRollup{state
contexts{checkRunCountsByState{state count} statusContextCountsByState{state count}}}}}}`;
const ROW = `... on PullRequest{${ROW_FIELDS} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}`;
const FULL_ROW = `... on PullRequest{${ROW_FIELDS} ${STATS}}`;
const PAGE_FIELDS = `pageInfo{endCursor hasNextPage} nodes{${ROW}}`;
const SEARCH_QUERY = `query($q:String!,$first:Int!,$after:String){viewer{login} search(query:$q,type:ISSUE,first:$first,after:$after){issueCount ${PAGE_FIELDS}}}`;
const REPO_QUERY = `query($owner:String!,$name:String!,$states:[PullRequestState!],$first:Int!,$after:String){repository(owner:$owner,name:$name){
pullRequests(states:$states,first:$first,after:$after,orderBy:{field:UPDATED_AT,direction:DESC}){${PAGE_FIELDS}}}}`;

/**
 * Pages of a PR list query: a search, or one repository's PRs when the search matches more than the 1000 rows GitHub
 * returns. `graphql(query, variables)` runs one read.
 */
function createPullRequestPages({ graphql, now }) {
  /** One page of a query's search, or of one repository's PRs when the search matches more than GitHub returns. */
  async function page(state, q, source, after) {
    if (source.owner) {
      const variables = { owner: source.owner, name: source.name, ...(state === "all" ? {} : { states: [state.toUpperCase()] }), first: PAGE };
      return { connection: (await graphql(REPO_QUERY, { ...variables, ...(after ? { after } : {}) })).data.repository.pullRequests };
    }
    const result = await graphql(SEARCH_QUERY, { q, first: PAGE, ...(after ? { after } : {}) });
    return { connection: result?.data?.search, viewer: result?.data?.viewer?.login ?? null, count: result?.data?.search?.issueCount ?? 0 };
  }

  /** Adds `connection`'s rows; open PRs follow every next page, the other states stop after one. */
  async function fill(state, q, rows, source, connection) {
    const cursors = new Set();
    for (;;) {
      for (const node of connection?.nodes ?? []) if (node?.url) rows.set(node.url, node);
      source.pages++;
      source.cursor = connection?.pageInfo?.endCursor ?? null;
      source.hasNext = Boolean(connection?.pageInfo?.hasNextPage && source.cursor);
      if (!source.hasNext || state !== "open") return;
      if (cursors.has(source.cursor)) throw new Error("GitHub did not return the next page of pull requests.");
      cursors.add(source.cursor);
      connection = (await page(state, q, source, source.cursor)).connection;
    }
  }

  const fresh = (source) => ({ ...(source.owner ? { owner: source.owner, name: source.name } : {}), cursor: null, hasNext: false, pages: 0 });

  /** A query's first page again. Merged, closed and all keep the older pages already read, and where they stopped. */
  async function readQuery(state, q, previous) {
    const rows = new Map();
    let viewer = null;
    let sources = previous?.sources.some((source) => source.owner) ? previous.sources.map(fresh) : null;
    if (!sources) {
      const first = await page(state, q, {}, null);
      viewer = first.viewer;
      if (state === "open" && first.count > 1000)
        sources = [...q.matchAll(/(?:^| )repo:([^/ ]+)\/([^ ]+)/g)].map((match) => fresh({ owner: match[1], name: match[2] }));
      else {
        sources = [fresh({})];
        await fill(state, q, rows, sources[0], first.connection);
      }
    }
    await Promise.all(
      sources.filter((source) => source.owner).map(async (source) => fill(state, q, rows, source, (await page(state, q, source, null)).connection)),
    );
    if (state !== "open" && previous) {
      for (const [url, node] of previous.rows) if (!rows.has(url)) rows.set(url, node);
      sources = sources.map((source) => {
        const before = previous.sources.find((old) => old.owner === source.owner && old.name === source.name);
        return before && before.pages > source.pages ? before : source;
      });
    }
    return { at: now(), rows, sources, viewer };
  }

  /** The next page of `source`, added to `rows`. */
  async function nextPage(state, q, rows, source) {
    const { connection } = await page(state, q, source, source.cursor);
    for (const node of connection?.nodes ?? []) if (node?.url) rows.set(node.url, node);
    source.pages++;
    source.cursor = connection?.pageInfo?.endCursor ?? null;
    source.hasNext = Boolean(connection?.pageInfo?.hasNextPage && source.cursor);
  }

  return { readQuery, nextPage };
}

module.exports = { createPullRequestPages, PAGE, ROW_FIELDS, STATS, ROW, FULL_ROW };
