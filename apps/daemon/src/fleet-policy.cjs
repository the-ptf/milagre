const { projectOfKey } = require("@milagre/shared/agent-runs");
const { isLinkScopeKey, scopeKey } = require("@milagre/shared/chat-scopes");
const { ANGELO_UPLOAD_SCOPE } = require("@milagre/shared/orchestrator");
const { peerPolicy } = require("./peer-policy.cjs");
const HEADER = "x-milagre-fleet-device";
const refused = () => {
  throw Object.assign(new Error("Outside this device's Fleet access."), {
    status: 403,
  });
};
const lists = new Set(["project:recent", "project:known", "project:registry"]);
const reads = new Set([
  "project:read",
  "project:snapshot",
  "project:switch",
  "project:open",
  "state:read",
  "chat:messages",
  "chat:all-messages",
  "chat:search",
  "chat:send-status",
  "chat:task-target",
]);
const owned = new Set(["browser:list", "agent:answer-question", "agent:respond-permission", "browser:open"]);
const emptyLists = new Set(["link:list", "canvas:links", "agent:ports"]);
const scopedRoutes = new Set(["/snapshot", "/chat-messages", "/message", "/runs", "/search", "/live"]);
const allScopeRoutes = new Set(["/search-all", "/attention", "/inbox", "/live"]);
const filePath = require("node:path");
const fs = require("node:fs/promises");
async function sharedRoots(projects, invoke, { skipUnopened = false, skipped = [] } = {}) {
  const roots = await Promise.all(
    projects.map(async (project) => {
      try {
        return [project, ...(await invoke("project:worktree-paths", [project]))];
      } catch (error) {
        if (!skipUnopened || error.message !== "Open the project before reading its worktrees.") throw error;
        skipped.push({ project, error });
        return [];
      }
    }),
  );
  return [...new Set(roots.flat())];
}
async function projectFile(method, args, invoke, projects) {
  if (method === "project:files") {
    if (!(await sharedRoots(projects, invoke)).includes(args[0])) refused();
    return invoke(method, args);
  }
  const skipped = [];
  const roots = await sharedRoots(projects, invoke, { skipUnopened: true, skipped });
  if (typeof args[0] !== "string" || !filePath.isAbsolute(args[0])) refused();
  const data = await fs.realpath(args[0]);
  if (!(await within(roots, data))) {
    const owners = await Promise.all(skipped.map(async (entry) => ((await within([entry.project], data)) ? entry : null)));
    const unopened = owners.find(Boolean) ?? (roots.length ? null : skipped[0]);
    if (unopened) throw unopened.error;
    refused();
  }
  return invoke(method, [data, ...args.slice(1)]);
}
async function within(roots, data) {
  const canonical = await Promise.all(roots.map((root) => fs.realpath(root).catch(() => null)));
  return canonical.some((root) => root && (data === root || data.startsWith(root + filePath.sep)));
}
function fleetPageLeases(shares, requireProject) {
  const leases = new Map();
  let closed = false;
  async function open(args, invoke) {
    const { chatId, url } = args[0] ?? {};
    const project = projectOfKey(String(chatId ?? ""));
    requireProject(project);
    const target = new URL(url);
    const [pages, ports] = await Promise.all([invoke("browser:list", [{ chatId }]), invoke("chat:ports", [chatId])]);
    const page = pages.targets.some((p) => p.url === target.href);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) && ports.ports.some((p) => p.port === Number(target.port));
    if (!page && !local) refused();
    const result = await invoke("browser:page-url", [{ url: target.href }]);
    const release = () => invoke("browser:release-page-url", [{ id: result.id }]);
    if (closed || !shares(project)) {
      await release();
      refused();
    }
    leases.set(result.id, { project, release });
    return result;
  }
  async function change(method, args, invoke) {
    const id = args[0]?.id;
    requireProject(leases.get(id)?.project);
    const result = await invoke(method, args);
    if (method === "browser:release-page-url" || !result) leases.delete(id);
    return result;
  }
  function close() {
    closed = true;
    for (const lease of leases.values()) void lease.release().catch(() => {});
    leases.clear();
  }
  return { open, change, close };
}
function createFleetPullRequests() {
  const watchers = new Set();
  return {
    watch(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    active: (paths) => [...watchers].some((watcher) => watcher.matches(paths)),
    changed(paths, state) {
      for (const watcher of watchers) if (watcher.matches(paths)) watcher.notify(state);
    },
  };
}

function createFleetPolicy(access, pullRequests, notify) {
  let unwatch;
  let closed = false;
  function canReadToday() {
    const current = access();
    return current?.access === "full" && current.allProjects;
  }
  function pageAccess(method, args) {
    return method === "linear:issues" && args[0]?.today === true ? canReadToday : undefined;
  }
  const viewers = new Map();
  const uploads = new Map();
  const pages = fleetPageLeases(shares, requireProject);
  function grant() {
    return access() || refused();
  }
  function shares(scope) {
    const permission = access();
    return Boolean(permission) && (permission.projects.includes(scope) || (permission.access === "full" && isLinkScopeKey(scope)));
  }
  function requireProject(path) {
    if (!shares(path)) refused();
  }
  function scopedRuns(value) {
    return {
      ...value,
      runs: Object.fromEntries(Object.entries(value?.runs ?? {}).filter(([key]) => shares(projectOfKey(key)))),
    };
  }
  async function attachments(request, permission, invoke, scope = request.projectPath) {
    if (permission.access !== "full") return { files: [], images: [] };
    const files = Array.isArray(request.files) ? request.files : [];
    const images = Array.isArray(request.images) ? request.images : [];
    let roots;
    async function allowed(path) {
      if (typeof path !== "string" || !filePath.isAbsolute(path)) refused();
      if (uploads.get(path) === scope) return;
      const data = await fs.realpath(path).catch(() => refused());
      roots ??= await sharedRoots(permission.projects, invoke, { skipUnopened: true });
      if (!(await within(roots, data))) refused();
    }
    for (const file of files) await allowed(file);
    for (const image of images) await allowed(image?.path);
    return { files, images };
  }
  async function send(args, invoke, permission) {
    const request = args[0] ?? {};
    const { projectPath, sessionId, worktreeId, body, prompt, clientMessageId, expectedTaskId, provider, model, delivery } = request;
    requireProject(projectPath);
    if (
      (permission.access === "chats" && sessionId == null) ||
      (sessionId != null && (!Number.isSafeInteger(sessionId) || sessionId < 1)) ||
      (expectedTaskId !== undefined && (typeof expectedTaskId !== "string" || !expectedTaskId || sessionId == null)) ||
      (sessionId == null && !Number.isSafeInteger(worktreeId)) ||
      typeof body !== "string" ||
      (delivery !== undefined && delivery !== "queue" && delivery !== "now")
    )
      refused();
    const { files, images } = await attachments(request, permission, invoke);
    if (!body.trim() && !files.length && !images.length) refused();
    if (permission.access === "full") return invoke("chat:send", [{ ...request, prompt: typeof prompt === "string" ? prompt : body, files, images }]);
    return invoke("chat:send", [
      {
        projectPath,
        sessionId,
        worktreeId,
        body,
        prompt: body,
        files,
        images,
        clientMessageId,
        ...(expectedTaskId !== undefined ? { expectedTaskId } : {}),
        provider,
        model,
        delivery,
        permissionMode: "ask",
      },
    ]);
  }
  async function confineAttachments(method, args, invoke, permission) {
    const request = args[0] ?? {};
    const scope = method === "link:send" ? scopeKey({ kind: "link", linkId: request.linkId }) : request.projectPath;
    requireProject(scope);
    let checked;
    try {
      checked = await attachments(request, permission, invoke, scope);
    } catch (error) {
      if (method === "link:send" && error.status === 403 && typeof request.clientMessageId === "string" && request.clientMessageId) {
        const saved = await invoke("chat:send-status", [scope, request.clientMessageId]);
        if (saved) return saved;
      }
      throw error;
    }
    return invoke(method, [{ ...request, ...checked }, ...args.slice(1)]);
  }
  async function upload(request, invoke) {
    if (grant().access !== "full") refused();
    requireProject(request?.projectPath);
    const outcome = await invoke("attachment:upload", [request]);
    if (outcome?.file?.path) uploads.set(outcome.file.path, request.projectPath);
    if (uploads.size > 256) uploads.delete(uploads.keys().next().value);
    return outcome;
  }
  async function media(scope, requested, invoke) {
    if (grant().access !== "full") refused();
    requireProject(scope);
    if (typeof requested !== "string" || !filePath.isAbsolute(requested)) refused();
    if (uploads.get(requested) === scope) return requested;
    const data = await fs.realpath(requested).catch(() => null);
    if (data && (await within(await sharedRoots([scope], invoke), data))) return requested;
    const stored = await invoke("project:chat-image", [scope, requested]).catch(() => null);
    return typeof stored === "string" ? stored : refused();
  }
  async function call(method, args, invoke) {
    const permission = grant();
    const full = permission.access === "full";
    if (method.startsWith("terminal:") && !full) throw Object.assign(new Error("Terminals need full Fleet access to this computer."), { status: 403 });
    if (lists.has(method)) return (await invoke(method, [])).filter((p) => permission.projects.includes(p.path));
    if (emptyLists.has(method) && !full) return method === "agent:ports" ? {} : [];
    if (method === "chats:home" && !full) return null;
    if (method === "daemon:status" && !full)
      return {
        protocolVersion: 1,
        capabilities: ["desktop-peer-v1", "chat-pages-v1", "result-pages-v1", "snapshot-pages-v1"],
        methods: [...reads, ...lists, "chat:send", "chat:runs", "daemon:snapshot", "daemon:snapshot-page", "daemon:result-page"],
      };
    if (method === "daemon:state-patches") return invoke(method, args);
    if (method === "chat:set-open" || method === "daemon:focus") return null;
    if (["daemon:snapshot", "daemon:snapshot-page", "daemon:result-page"].includes(method)) return invoke(method, args);
    if (method === "chat:runs") return scopedRuns(await invoke(method, []));
    if (reads.has(method)) {
      requireProject(args[0]);
      return invoke(method, method.startsWith("project:") ? [args[0]] : args);
    }
    if (method === "chat:send") return send(args, invoke, permission);
    if (full) return fullControl(method, args, invoke, permission);
    return refused();
  }
  async function listPullRequests(args, invoke, permission) {
    const projectPaths = [...permission.projects];
    const result = await invoke("pull-requests:list", [{ ...args[0], projectPaths }]);
    const current = grant();
    if (current.access !== "full" || projectPaths.some((path) => !current.projects.includes(path))) return refused();
    if (!closed && pullRequests) {
      unwatch?.();
      const watched = new Set(projectPaths);
      unwatch = pullRequests.watch({
        notify,
        matches(paths) {
          const allowed = access();
          return allowed?.access === "full" && paths.size === watched.size && projectPaths.every((path) => paths.has(path) && allowed.projects.includes(path));
        },
      });
    }
    return result;
  }
  async function fullControl(method, args, invoke, permission) {
    if (method === "linear:issues" && args[0]?.today === true) {
      if (!permission.allProjects) return refused();
      const result = await invoke(method, args);
      if (!canReadToday()) return refused();
      return result;
    }
    if (method === "pull-requests:list") return listPullRequests(args, invoke, permission);
    if (["project:files", "attachment:preview", "attachment:read"].includes(method)) return projectFile(method, args, invoke, permission.projects);
    if (method === "chat:ports") {
      requireProject(projectOfKey(String(args[0])));
      return invoke(method, args);
    }
    if (method === "browser:page-url") return pages.open(args, invoke);
    if (["browser:keep-page-url", "browser:release-page-url"].includes(method)) return pages.change(method, args, invoke);
    if (method === "worktree:create") {
      const { projectPath, baseBranch, useProjectBase, prompt, issueKey, issueWorkspace, githubIssue } = args[0] ?? {};
      requireProject(projectPath);
      return invoke(method, [{ projectPath, baseBranch, useProjectBase, prompt, issueKey, issueWorkspace, githubIssue }]);
    }
    if (method === "attachment:upload" && args[0]?.projectPath !== ANGELO_UPLOAD_SCOPE) return upload(args[0], invoke);
    if (method === "media:read") return invoke(method, [{ ...args[0], path: await media(args[0]?.scope, args[0]?.path, invoke) }]);
    if (["browser:frame", "browser:status", "browser:close", "browser:input", "browser:control"].includes(method)) {
      const id = args[0]?.viewerId;
      requireProject(viewers.get(id));
      const result = await invoke(method, args);
      if (method === "browser:close") viewers.delete(id);
      return result;
    }
    if (["git:diff-file", "git:diff-files", "git:changes"].includes(method)) {
      const roots = await sharedRoots(permission.projects, invoke);
      if (!roots.includes(args[0]?.cwd)) refused();
      return invoke(method, args);
    }
    if (owned.has(method)) {
      const owner = projectOfKey(String(args[0]?.chatId ?? ""));
      requireProject(owner);
      const result = await invoke(method, args);
      if (method === "browser:open") viewers.set(result.viewerId, owner);
      if (method === "browser:list") return { ...result, others: [] };
      return result;
    }
    if (method === "chat:edit" || method === "link:send") return confineAttachments(method, args, invoke, permission);
    return invoke(method, args);
  }
  function snapshot(value) {
    const permission = grant();
    const full = permission.access === "full";
    return {
      projects: value.projects.filter((p) => permission.projects.includes(p.path)),
      links: full ? value.links : [],
      ports: full ? value.ports : {},
      runs: scopedRuns(value.runs),
      eventSeq: value.eventSeq,
    };
  }
  function route(method, url) {
    const full = grant().access === "full";
    if (method === "POST" && (url.pathname === "/rpc" || (url.pathname === "/attachments" && full))) return;
    if (method !== "GET") refused();
    if (url.pathname === "/chat-lists") {
      const paths = JSON.parse(url.searchParams.get("paths") ?? "null");
      if (!Array.isArray(paths)) refused();
      for (const path of paths) requireProject(path);
      return;
    }
    const scope = url.searchParams.get("projectPath");
    const anyScope = full && allScopeRoutes.has(url.pathname);
    if (anyScope && !scope) return;
    if (!anyScope && !scopedRoutes.has(url.pathname) && !(full && url.pathname === "/media")) refused();
    requireProject(scope);
  }
  function event(channel, payload) {
    const permission = access();
    if (!permission || channel === "pull-requests:list-changed") return false;
    const chat = typeof payload?.chatId === "string" ? projectOfKey(payload.chatId) : undefined;
    if (permission.access === "full") {
      const scope = chat ?? (channel === "project:state" ? payload?.path : payload?.projectPath);
      return typeof scope !== "string" || shares(scope);
    }
    if (channel === "project:state") return permission.projects.includes(payload?.path);
    return ["agent:event", "chat:btw-event"].includes(channel) && chat !== undefined && permission.projects.includes(chat);
  }
  const streams = () => access()?.access === "full";
  function close() {
    closed = true;
    unwatch?.();
    return pages.close();
  }
  return { call, upload, media, route, event, snapshot, pageAccess, close, denies: peerPolicy.denies, streams };
}
module.exports = { createFleetPolicy, createFleetPullRequests, HEADER };
