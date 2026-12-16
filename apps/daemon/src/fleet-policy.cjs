const { projectOfKey } = require("@milagre/shared/agent-runs");
const { isSecretRequest } = require("@milagre/core/chat-secrets");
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
const filePath = require("node:path");
const fs = require("node:fs/promises");
async function sharedRoots(projects, invoke) {
  const worktrees = await Promise.all(projects.map((p) => invoke("project:worktree-paths", [p])));
  return [...new Set([...projects, ...worktrees.flat()])];
}
async function projectFile(method, args, invoke, projects) {
  const roots = await sharedRoots(projects, invoke);
  if (method === "project:files") {
    if (!roots.includes(args[0])) refused();
    return invoke(method, args);
  }
  if (typeof args[0] !== "string" || !filePath.isAbsolute(args[0])) refused();
  const data = await fs.realpath(args[0]);
  if (!(await within(roots, data))) refused();
  return invoke(method, [data, ...args.slice(1)]);
}
async function within(roots, data) {
  const canonical = await Promise.all(roots.map((root) => fs.realpath(root).catch(() => null)));
  return canonical.some((root) => root && (data === root || data.startsWith(root + filePath.sep)));
}
function fleetPageLeases(grant, requireProject) {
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
    if (closed || !grant()?.projects.includes(project)) {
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
async function newProjectSecretOnly({ chatId, requestId, answers }, invoke) {
  const save = answers?.save?.[0] ?? "none";
  if (save === "none") return;
  const asked = (await invoke("chat:runs", [])).runs?.[chatId]?.questions?.find((question) => question.requestId === requestId);
  const offer = asked?.secretRequest?.saveAs;
  if (save === "project" && offer?.project && !offer.replaces) return;
  throw Object.assign(new Error("Through Fleet a secret can only be saved as a new secret for this Project. Choose Don't save, or save it on that computer."), {
    status: 403,
  });
}
function createFleetPolicy(access) {
  const viewers = new Map();
  const uploads = new Map();
  const pages = fleetPageLeases(access, requireProject);
  function grant() {
    return access() || refused();
  }
  function requireProject(path) {
    if (!grant().projects.includes(path)) refused();
  }
  function scopedRuns(value) {
    return {
      ...value,
      runs: Object.fromEntries(Object.entries(value?.runs ?? {}).filter(([key]) => grant().projects.includes(projectOfKey(key)))),
    };
  }
  async function attachments(request, permission, invoke) {
    if (permission.access !== "full") return { files: [], images: [] };
    const files = Array.isArray(request.files) ? request.files : [];
    const images = Array.isArray(request.images) ? request.images : [];
    const roots = files.length || images.length ? await sharedRoots(permission.projects, invoke) : [];
    async function allowed(path) {
      if (typeof path !== "string" || !filePath.isAbsolute(path)) refused();
      if (uploads.get(path) === request.projectPath) return;
      const data = await fs.realpath(path).catch(() => refused());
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
    return invoke("chat:send", [
      {
        projectPath,
        sessionId,
        worktreeId,
        body,
        prompt: permission.access === "full" && typeof prompt === "string" ? prompt : body,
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
    if (method.startsWith("terminal:"))
      throw Object.assign(new Error("Terminals aren't available through Fleet. Pair this device with the computer directly to use one."), { status: 403 });
    if (lists.has(method)) return (await invoke(method, [])).filter((p) => permission.projects.includes(p.path));
    if (emptyLists.has(method)) return method === "agent:ports" ? {} : [];
    if (method === "chats:home") return null;
    if (method === "daemon:status")
      return {
        protocolVersion: 1,
        capabilities: ["desktop-peer-v1", "chat-pages-v1", "result-pages-v1", "snapshot-pages-v1"],
        methods: [
          ...reads,
          ...lists,
          "chat:send",
          "chat:runs",
          "daemon:snapshot",
          "daemon:snapshot-page",
          "daemon:result-page",
          ...(permission.access === "full"
            ? [
                ...owned,
                "project:files",
                "attachment:preview",
                "attachment:read",
                "worktree:create",
                "chat:ports",
                "browser:page-url",
                "browser:keep-page-url",
                "browser:release-page-url",
                "media:read",
                "git:diff-file",
                "git:diff-files",
                "git:changes",
                "browser:frame",
                "browser:status",
                "browser:input",
                "browser:control",
                "browser:close",
              ]
            : []),
        ],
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
    if (permission.access === "full") return fullControl(method, args, invoke, permission);
    return refused();
  }
  async function fullControl(method, args, invoke, permission) {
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
      if (method === "agent:answer-question" && isSecretRequest(args[0]?.requestId)) {
        await newProjectSecretOnly(args[0], invoke);
        if (grant().access !== "full") refused();
        requireProject(owner);
      }
      if (method === "agent:respond-permission" && String(args[0]?.requestId).startsWith("merge:"))
        throw Object.assign(new Error("Answer merge requests on the host or a directly paired device."), { status: 403 });
      const result = await invoke(method, args);
      if (method === "browser:open") viewers.set(result.viewerId, owner);
      if (method === "browser:list") return { ...result, others: [] };
      return result;
    }
    throw Object.assign(new Error(method + " is unavailable with this Fleet access."), { status: 403 });
  }
  function snapshot(value) {
    const allowed = grant().projects;
    return {
      projects: value.projects.filter((p) => allowed.includes(p.path)),
      links: [],
      ports: {},
      runs: scopedRuns(value.runs),
      eventSeq: value.eventSeq,
    };
  }
  function route(method, url) {
    grant();
    if (method === "POST" && (url.pathname === "/rpc" || (url.pathname === "/attachments" && grant().access === "full"))) return;
    if (method !== "GET") refused();
    if (url.pathname === "/chat-lists") {
      const paths = JSON.parse(url.searchParams.get("paths") ?? "null");
      if (!Array.isArray(paths)) refused();
      for (const path of paths) requireProject(path);
      return;
    }
    if (
      !["/snapshot", "/chat-messages", "/message", "/runs", "/search", "/live"].includes(url.pathname) &&
      !(url.pathname === "/media" && grant().access === "full")
    )
      refused();
    requireProject(url.searchParams.get("projectPath"));
  }
  function event(channel, payload) {
    const permission = access();
    if (!permission) return false;
    if (channel === "project:state") return permission.projects.includes(payload?.path);
    return (
      ["agent:event", "chat:btw-event"].includes(channel) && typeof payload?.chatId === "string" && permission.projects.includes(projectOfKey(payload.chatId))
    );
  }
  return { call, upload, media, route, event, snapshot, close: pages.close, denies: () => false };
}
module.exports = { createFleetPolicy, HEADER };
