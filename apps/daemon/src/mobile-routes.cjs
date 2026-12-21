const { isSealed, sealedPhone } = require("./sealed-channel.cjs");
const { isSecretRequest } = require("@milagre/core/chat-secrets");
const { contractFor } = require("@milagre/core/command-input");
const { isLinkScopeKey } = require("@milagre/shared/chat-scopes");
const { ANGELO_UPLOAD_SCOPE } = require("@milagre/shared/orchestrator");
const { ATTACHMENT_PART_TYPE, readAttachmentPart } = require("@milagre/shared/attachment-upload");
const { chatsNeedingAttention } = require("@milagre/shared/attention");
const { secretAnswerFlag } = require("@milagre/shared/agent-runs");
const { METHODS } = require("./mobile-methods.cjs");
const { createAttachmentCheck } = require("./remote-reach.cjs");
const {
  failure,
  forPhone,
  phoneMessage,
  withoutMessages,
  forNewWorktree,
  forChatList,
  runsForPhone,
  projectRuns,
  projectRunsForPhone,
  requestedRunChats,
} = require("./mobile-projections.cjs");

const MAX_BODY = 1024 * 1024;
const MAX_CHAT_LISTS = 20;
const CHAT_LIST_READS = 4;
const BABYSIT_ACTIONS = contractFor("babysit:act").inputSchema.properties.action.enum;

const contentType = (req) => req.headers["content-type"]?.split(";")[0].trim();

function readBody(req, limit) {
  if (Number(req.headers["content-length"]) > limit) throw failure(413, "Request exceeds the upload limit");
  let size = 0;
  const chunks = [];
  return new Promise((resolve, reject) => {
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(failure(413, "Request exceeds the upload limit"));
        return;
      }
      chunks.push(chunk);
    });
    req.once("end", () => resolve(Buffer.concat(chunks)));
    req.once("error", reject);
    req.once("aborted", () => reject(failure(400, "Request was interrupted")));
  });
}

async function readJsonBody(req, limit) {
  if (contentType(req) !== "application/json") throw failure(415, "Use application/json");
  const body = await readBody(req, limit);
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw failure(400, "Invalid JSON");
  }
}

async function readRawPart(req, limit) {
  const body = await readBody(req, limit);
  let part;
  try {
    part = readAttachmentPart(new Uint8Array(body.buffer, body.byteOffset, body.length));
  } catch {
    throw failure(400, "Invalid attachment");
  }
  return { ...part.meta, base64: Buffer.from(part.bytes.buffer, part.bytes.byteOffset, part.bytes.length).toString("base64") };
}

function withoutHiddenArgs(request) {
  if (request.method === "agent:answer-question" && request.args[0] && typeof request.args[0] === "object" && "secretAnswer" in request.args[0]) {
    const { secretAnswer: _secret, ...rest } = request.args[0];
    return [rest, ...request.args.slice(1)];
  }
  return (request.method === "link:update" || request.method === "link:create") &&
    request.args[0] &&
    typeof request.args[0] === "object" &&
    !Array.isArray(request.args[0]) &&
    "hidden" in request.args[0]
    ? [
        (() => {
          const { hidden: _hidden, ...rest } = request.args[0];
          return rest;
        })(),
        ...request.args.slice(1),
      ]
    : request.args;
}

/** What the phone gets back from an RPC: the Mac's hidden flags left out, and opened Projects reduced to what it reads next. */
const withoutHint = (secret) => (secret && typeof secret === "object" && "hint" in secret ? { ...secret, hint: null } : secret);

function phoneReply(method, value) {
  let result = value;
  if (method.startsWith("secrets:")) return Array.isArray(result) ? result.map(withoutHint) : withoutHint(result);
  if ((method === "project:recent" || method === "project:forget" || method === "link:list") && Array.isArray(result))
    result = result.map((item) => {
      if (!item || typeof item !== "object" || !("hidden" in item)) return item;
      const { hidden: _hidden, ...rest } = item;
      return rest;
    });
  if ((method === "link:create" || method === "link:update") && result && typeof result === "object" && "hidden" in result) {
    const { hidden: _hidden, ...rest } = result;
    result = rest;
  }
  if ((method === "project:open" || method === "onboarding:clone" || method === "chats:ensure") && result && typeof result === "object")
    result = { path: result.path, name: result.name, ...(result.kind ? { kind: result.kind } : {}) };
  if (method === "link:open" && result?.link) result = { id: result.link.id, name: result.link.name };
  if (method === "worktree:create" && result?.project?.state) result = { ...result, project: forNewWorktree(result.project, result.worktreeId) };
  return result;
}

const masked = (question) => isSecretRequest(question?.requestId) || Boolean(secretAnswerFlag(question).secretAnswer);
const plainSecretsAllowed = (req) => isSealed(req) || process.env.MILAGRE_DEV_PLAIN_SECRETS === "1";

/** Turns as a phone on this connection may see them: off the sealed channel, a question whose answer is a secret is left out, so no tunnel or proxy carries the answer. */
function runsFor(req, all) {
  if (plainSecretsAllowed(req)) return all;
  const runs = Object.entries(all?.runs ?? {}).map(([key, run]) =>
    run?.questions?.some(masked) ? [key, { ...run, questions: run.questions.filter((question) => !masked(question)) }] : [key, run],
  );
  return { ...all, runs: Object.fromEntries(runs) };
}

const withoutSecretQuestion = (item) => {
  if (!item?.question || !masked(item.question)) return item;
  const { question: _question, ...rest } = item;
  return rest;
};

/** Omit masked questions from phone replies on unsealed connections. */
function forChannel(req, method, value) {
  if (plainSecretsAllowed(req) || !value || typeof value !== "object") return value;
  if (method === "chat:runs") return runsFor(req, value);
  if ((method === "babysit:status" || method === "babysit:act") && value.attention?.kind === "question" && masked(value.attention))
    return { ...value, state: value.state === "needs-you" ? "waiting" : value.state, attention: null };
  if (method === "chat:inbox")
    return { ...value, agents: (value.agents ?? []).map(withoutSecretQuestion), items: (value.items ?? []).map(withoutSecretQuestion) };
  return value;
}

const masksAnswer = (runs, chatId, requestId) =>
  Boolean(runs?.[chatId]?.questions?.some((question) => question.requestId === requestId && secretAnswerFlag(question).secretAnswer));

/**
 * A secret value in a phone call: every bridge takes it only through the sealed channel, unless a development host opts
 * out. A masked question is known by the question this computer holds, whatever the phone says about it.
 */
async function carriesSecret(request, hostRuns) {
  if (request.method === "secrets:set" || (request.method === "babysit:act" && request.args[1] === "answer")) return true;
  if (request.method !== "agent:answer-question") return false;
  const { chatId, requestId, secretAnswer } = request.args[0] ?? {};
  return isSecretRequest(requestId) || secretAnswer === true || masksAnswer((await hostRuns.read()).runs, chatId, requestId);
}

function createMobileRoutes({
  fleetPolicy,
  readScope,
  hostRuns,
  withMessages,
  numberSnapshot,
  chatListOf,
  confine,
  validScope,
  client,
  scopeRoots,
  attachmentQuota,
  phoneRoutes,
  serveMedia,
  dataDir,
}) {
  const attachments = createAttachmentCheck({ dataDir, call: (method, args) => client.call(method, args) });
  const newest = (a, b) => b.score - a.score || (b.chat.lastAt ?? 0) - (a.chat.lastAt ?? 0) || b.message.id - a.message.id;
  const confinedSearch = async (query, options) => {
    const [recent, known] = await Promise.all([client.call("project:recent", []), client.call("project:known", [])]);
    const paths = [...new Set([...recent, ...known].map((project) => project.path))];
    const allowed = await Promise.all(paths.map((projectPath) => confine.allows(projectPath)));
    const scopes = paths.filter((_path, index) => allowed[index]);
    const results = await Promise.all(
      scopes.map((projectPath) =>
        client
          .call("chats:search", [query, { ...options, scope: projectPath }])
          .catch((error) => ({ matches: [], searched: 0, failed: [{ projectPath, projectName: projectPath.split("/").pop(), error: error.message }] })),
      ),
    );
    return {
      matches: results
        .flatMap((result) => result.matches)
        .sort(newest)
        .slice(0, options.limit),
      failed: results.flatMap((result) => result.failed),
      searched: results.reduce((total, result) => total + result.searched, 0),
    };
  };
  async function dispatch(req, method, args) {
    if (!METHODS.has(method)) throw failure(403, "Command is not available from mobile");
    if (method === "babysit:act" && !BABYSIT_ACTIONS.includes(args[1])) throw failure(400, "Invalid PR watch action");
    const request = { method, args };
    if (method === "secrets:set" && args[0]?.file !== undefined) throw failure(403, "The phone can't read files on this computer");
    if (!plainSecretsAllowed(req) && (await carriesSecret(request, hostRuns)))
      throw failure(403, "Secrets travel only over Milagre's encrypted connection (relay, local network or Tailscale), not through a tunnel or proxy.");
    const fleet = fleetPolicy?.(req);
    const caller = sealedPhone(req) ?? "";
    if (!fleet && !confine) {
      const settled = await attachments.settled(method, args, caller);
      if (settled) return forChannel(req, method, phoneReply(method, settled));
    }
    const visibleArgs = fleet || confine ? withoutHiddenArgs(request) : await attachments(method, withoutHiddenArgs(request), caller);
    let result;
    const call = fleet ? (given) => fleet.call(method, given, (name, values) => client.call(name, values)) : (given) => client.call(method, given);
    if (confine) {
      const decided = await confine.checkCall(method, visibleArgs);
      result = "result" in decided ? decided.result : await confine.filterResult(method, await call(decided.args));
    } else {
      result = await call(visibleArgs);
      if (!fleet) attachments.accepted(method, visibleArgs, caller);
    }
    return forChannel(req, method, phoneReply(method, result));
  }
  const get = {
    "/media": async ({ target, req, res }) => {
      const fleet = fleetPolicy?.(req);
      if (fleet)
        target.searchParams.set(
          "path",
          await fleet.media(target.searchParams.get("projectPath"), target.searchParams.get("path"), (method, args) => client.call(method, args)),
        );
      await serveMedia(target, res);
      return;
    },
    "/snapshot": async ({ target, req, reply }) => {
      const opening = req.headers["x-milagre-open"];
      let projectPath = target.searchParams.get("projectPath");
      try {
        if (opening !== undefined) {
          if ((opening !== "project" && opening !== "link") || !validScope(projectPath) || (opening === "link") !== isLinkScopeKey(projectPath))
            throw failure(400, "Choose a valid Project or Link");
          const opened = await dispatch(req, opening === "link" ? "link:open" : "project:open", [
            opening === "link" ? projectPath.slice("milagre-link:".length) : projectPath,
          ]);
          if (opening === "project") projectPath = opened?.path ?? projectPath;
        }
        const opened = opening === undefined ? {} : { opened: { path: projectPath } };
        const [held, all] = await Promise.all([readScope(projectPath), hostRuns.read()]);
        const runs = runsFor(req, all);
        if (!held.link && target.searchParams.get("view") === "chats") {
          const { project } = await withMessages(projectPath, held, { marks: true });
          reply(200, { result: forChatList(project, projectRuns(runs, projectPath)), ...opened }, { etag: true });
          return;
        }
        const pages = req.headers["x-milagre-chat-pages"] === "1";
        const scope = pages ? held : await withMessages(projectPath, held);
        const slim = scope.link ? { link: forPhone(scope.link) } : { project: forPhone(scope.project) };
        const result = { ...(pages ? withoutMessages(slim) : slim), runs: runsForPhone(projectRuns(runs, projectPath)) };
        const since = req.headers["x-milagre-snapshot-since"];
        if (typeof since !== "string") reply(200, { result, ...opened }, { etag: true });
        else reply(200, { result: numberSnapshot(pages ? `${projectPath}#pages` : projectPath, result, since), ...opened });
        return;
      } catch (error) {
        if (opening === undefined) throw error;
        reply(error.status ?? 409, { error: { message: error.message }, opened: null });
      }
    },
    "/chat-lists": async ({ target, req, reply }) => {
      let paths;
      try {
        paths = JSON.parse(target.searchParams.get("paths") ?? "");
      } catch {
        throw failure(400, "Choose the Projects as a JSON list");
      }
      if (!Array.isArray(paths) || !paths.length || !paths.every((item) => typeof item === "string"))
        throw failure(400, "Choose the Projects as a JSON list of paths");
      if (paths.length > MAX_CHAT_LISTS) throw failure(400, `Choose at most ${MAX_CHAT_LISTS} Projects`);
      const runs = runsFor(req, await hostRuns.read());
      const projects = [...new Set(paths)];
      const heldTags = (req.headers["x-milagre-chat-list-tags"] ?? "").split(",");
      const result = {};
      const read = async (projectPath) => {
        try {
          if (isLinkScopeKey(projectPath)) throw failure(400, "Chats of a Link are not listed here");
          const list = await chatListOf(projectPath, runs);
          result[projectPath] = heldTags[paths.indexOf(projectPath)] === list.tag ? { unchanged: true, seq: list.runs.seq } : list;
        } catch (error) {
          result[projectPath] = { error: error.message };
        }
      };
      for (let at = 0; at < projects.length; at += CHAT_LIST_READS) await Promise.all(projects.slice(at, at + CHAT_LIST_READS).map(read));
      reply(200, { result }, { etag: true });
      return;
    },
    "/chat-messages": async ({ target, reply }) => {
      const owner = target.searchParams.get("projectPath");
      await confine?.check(owner);
      if (!validScope(owner)) throw failure(400, "Choose a valid Project or Link");
      const number = (name) => (target.searchParams.has(name) ? Number(target.searchParams.get(name)) : undefined);
      const page = await client.call("chat:messages", [owner, number("chatId"), { before: number("before"), turns: number("turns") }]);
      reply(200, { result: { ...page, messages: page.messages.map(phoneMessage) } });
      return;
    },
    "/search": async ({ target, reply }) => {
      const owner = target.searchParams.get("projectPath");
      await confine?.check(owner);
      if (!validScope(owner)) throw failure(400, "Choose a valid Project or Link");
      reply(200, { result: await client.call("chat:search", [owner, target.searchParams.get("q") ?? "", { limit: 200 }]) });
      return;
    },
    "/search-all": async ({ target, reply }) => {
      const scope = target.searchParams.get("projectPath") || undefined;
      if (scope !== undefined) {
        await confine?.check(scope);
        if (!validScope(scope)) throw failure(400, "Choose a valid Project or Link");
      }
      const options = { scope, archived: target.searchParams.get("archived") === "1", limit: 100 };
      const query = target.searchParams.get("q") ?? "";
      if (confine && scope === undefined) {
        reply(200, { result: await confinedSearch(query, options) });
        return;
      }
      const found = await client.call("chats:search", [query, options]);
      reply(200, { result: confine ? await confine.filterResult("chats:search", found) : found });
      return;
    },
    "/runs": async ({ target, req, reply }) => {
      const projectPath = target.searchParams.get("projectPath");
      if (!validScope(projectPath)) throw failure(400, "Choose a valid Project or Link");
      await confine?.check(projectPath);
      const chats = requestedRunChats(target.searchParams);
      reply(200, { result: projectRunsForPhone(runsFor(req, await hostRuns.read()), projectPath, chats) }, { etag: true });
      return;
    },
    "/attention": async ({ reply }) => {
      reply(200, { result: confine ? [] : chatsNeedingAttention((await hostRuns.read()).runs) }, { etag: true });
      return;
    },
    "/inbox": async ({ req, reply }) => {
      const inbox = forChannel(req, "chat:inbox", await client.call("chat:inbox"));
      reply(200, { result: confine ? await confine.filterResult("chat:inbox", inbox) : inbox }, { etag: true });
      return;
    },
    "/message": async ({ target, reply }) => {
      const owner = target.searchParams.get("projectPath");
      await confine?.check(owner);
      if (!validScope(owner)) throw failure(400, "Choose a valid Project or Link");
      let message;
      try {
        message = await client.call("chat:message", [owner, Number(target.searchParams.get("id"))]);
      } catch (error) {
        if (/no longer in this Project/.test(error.message)) throw failure(404, "That message is no longer in this Project.");
        throw error;
      }
      reply(200, { result: message });
      return;
    },
  };
  async function post({ target, req }) {
    let result;
    const attachment = target.pathname === "/attachments";
    const request =
      attachment && contentType(req) === ATTACHMENT_PART_TYPE
        ? await readRawPart(req, 7 * MAX_BODY)
        : await readJsonBody(req, attachment ? 7 * MAX_BODY : MAX_BODY);
    if (attachment) {
      const { projectPath, name, base64, reuse, transferId, offset, totalBytes } = request || {};
      if (typeof projectPath !== "string") throw failure(400, "Invalid attachment");
      if (projectPath === ANGELO_UPLOAD_SCOPE) {
        if (confine) throw failure(403, "Angelo is not available on this computer.");
      } else {
        await confine?.check(projectPath);
        if (isLinkScopeKey(projectPath)) await scopeRoots(projectPath);
      }
      const phone = sealedPhone(req);
      const upload = {
        projectPath,
        name,
        base64,
        reuse,
        transferId,
        offset,
        totalBytes,
        ...(confine ? { quota: attachmentQuota } : {}),
        ...(phone ? { device: phone } : {}),
      };
      const fleet = fleetPolicy?.(req);
      const outcome = fleet ? await fleet.upload(upload, (method, args) => client.call(method, args)) : await client.call("attachment:upload", [upload]);
      if (outcome.error) throw failure(outcome.error.status, outcome.error.message);
      result = outcome.file;
    } else {
      if (request?.v !== 1 || typeof request.method !== "string" || !Array.isArray(request.args))
        throw failure(400, "Expected version 1, method and args array");
      if (request.method === "phone:routes") {
        if (!phoneRoutes || confine) throw failure(403, "Command is not available from mobile");
        result = await phoneRoutes(request.args[0]?.phoneKey);
      } else result = await dispatch(req, request.method, request.args);
    }
    return result;
  }
  return { get, post };
}

module.exports = { createMobileRoutes, phoneReply, carriesSecret, runsFor, forChannel };
