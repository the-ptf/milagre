/** The pull request URLs a Chat recorded. */
const pullRequestUrls = (session) => (session?.summary?.pullRequests ?? []).filter((ref) => typeof ref === "string" && ref.includes("/pull/"));

/** The head commits of a Chat's merged pull requests, read through `byUrls`; none when GitHub doesn't answer. */
async function mergedHeads(byUrls, session) {
  const urls = pullRequestUrls(session);
  if (!urls.length) return [];
  const prs = await Promise.resolve(byUrls(urls)).catch(() => []);
  return (prs ?? []).filter((pr) => pr?.state === "MERGED" && pr.headRefOid).map((pr) => pr.headRefOid);
}

module.exports = { pullRequestUrls, mergedHeads };
