const { randomUUID } = require("node:crypto");

function sameEndpoint(a, b) {
  return a.project_id === b.project_id && a.worktree_path === b.worktree_path && a.host === b.host;
}

const filled = (value) => typeof value === "string" && value.length > 0;

function validRemote(endpoint) {
  return filled(endpoint.host) && filled(endpoint.project_id) && (endpoint.worktree_path === undefined || filled(endpoint.worktree_path));
}

function validEndpoint(endpoint, projects, active) {
  if (endpoint?.host !== undefined) return validRemote(endpoint);
  if (!endpoint || typeof endpoint.project_id !== "string" || !projects.some((project) => project.id === endpoint.project_id)) return false;
  if (endpoint.worktree_path === undefined) return true;
  return typeof endpoint.worktree_path === "string" && active[endpoint.project_id]?.includes(endpoint.worktree_path);
}

function canLink(a, b, projects, active) {
  return (
    validEndpoint(a, projects, active) &&
    validEndpoint(b, projects, active) &&
    !(a.host !== undefined && b.host !== undefined) &&
    !sameEndpoint(a, b) &&
    !(a.project_id === b.project_id && a.host === b.host && (a.worktree_path === undefined || b.worktree_path === undefined))
  );
}

/** Whether the registry keeps a Link end: an end on another computer can't be checked here, so it stays. */
const endKept = (end, projects) => end?.host !== undefined || projects.some((project) => project.id === end?.project_id);

function hasEndpoint(link, endpoint) {
  return sameEndpoint(link.a, endpoint) || sameEndpoint(link.b, endpoint);
}

const end = ({ host, project_id, worktree_path }) => ({
  ...(host === undefined ? {} : { host }),
  project_id,
  ...(worktree_path === undefined ? {} : { worktree_path }),
});

function createLink(links, a, b, projects, active, now = () => new Date()) {
  if (!canLink(a, b, projects, active)) throw new Error("These endpoints cannot be linked.");
  if (links.some((link) => hasEndpoint(link, a) && hasEndpoint(link, b))) throw new Error("Link already exists.");
  return { id: randomUUID(), a: end(a), b: end(b), created_at: now().toISOString() };
}

function restoreLink(links, link, projects, active) {
  if (!link || typeof link.id !== "string" || !link.id || typeof link.created_at !== "string") throw new Error("That Link is no longer valid.");
  if (!canLink(link.a, link.b, projects, active)) throw new Error("These endpoints cannot be linked.");
  if (links.some((item) => item.id === link.id || (hasEndpoint(item, link.a) && hasEndpoint(item, link.b)))) throw new Error("Link already exists.");
  return { id: link.id, a: end(link.a), b: end(link.b), created_at: link.created_at };
}

function pruneLinks(links, projects, active) {
  return links.filter((link) => link.sharedChat || canLink(link.a, link.b, projects, active));
}

/**
 * The Worktrees a Link reaches from `source`, a Worktree on this computer. An end on another computer comes back as
 * `{ host, project_id, worktree_path?, remote: true }`: this computer can't list its Worktrees.
 */
function linkedWorktrees(source, links, active) {
  if (!active[source.project_id]?.includes(source.worktree_path)) return [];
  const found = new Map();
  const reach = (key, item, linkId) => {
    const seen = found.get(key);
    if (seen) seen.link_ids.push(linkId);
    else found.set(key, { ...item, link_id: linkId, link_ids: [linkId] });
  };
  for (const link of links) {
    const sourceSide = [link.a, link.b].find(
      (endpoint) =>
        endpoint.host === undefined &&
        endpoint.project_id === source.project_id &&
        (endpoint.worktree_path === undefined || endpoint.worktree_path === source.worktree_path),
    );
    if (!sourceSide) continue;
    const target = sourceSide === link.a ? link.b : link.a;
    if (target.host !== undefined) {
      reach(`${target.host}\0${target.project_id}\0${target.worktree_path ?? ""}`, { ...end(target), remote: true }, link.id);
      continue;
    }
    const paths = target.worktree_path === undefined ? (active[target.project_id] ?? []) : [target.worktree_path];
    for (const worktree_path of paths) {
      if (!active[target.project_id]?.includes(worktree_path)) continue;
      if (target.project_id === source.project_id && worktree_path === source.worktree_path) continue;
      reach(`${target.project_id}\0${worktree_path}`, { project_id: target.project_id, worktree_path }, link.id);
    }
  }
  return [...found.values()];
}

module.exports = { canLink, createLink, endKept, linkedWorktrees, pruneLinks, restoreLink };
