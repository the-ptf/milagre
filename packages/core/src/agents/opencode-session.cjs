const { randomUUID } = require("node:crypto");
const { promptImageBlocks } = require("@milagre/shared/prompt-parts");
const { COMPACT_COMMAND } = require("@milagre/shared/compaction");
const { catalogOptions, readOpenCodeCatalog } = require("./opencode-model-list.cjs");
const { openCodeModels, resolveOpenCodeModel } = require("@milagre/shared/opencode-models");
const { readMcpExtras } = require("../mcp/extras.cjs");
const { babysitDenial } = require("../babysit-guard.cjs");
const { claudeCall, turnGuards } = require("../escalation-guard.cjs");
const { OWNER_VARIABLE } = require("../browser-owner.cjs");
const { commandRisk } = require("./command-risk.cjs");
const { leaseOpenCodeServer, locationQuery, realDirectory } = require("./opencode-server.cjs");
const { asClaudeTool, closeThinking, contextUsage, errorText, isLoginError, isUsageLimit, limitReset, mapOpenCodeEvent } = require("./opencode-events.cjs");
const { capText } = require("./permissions.cjs");
const { RESUME_FAILED_MESSAGE, crashMessage, failedWith, loginMessage, missingCliMessage, sessionInstructions, usageLimit } = require("./events.cjs");
const { watchStart } = require("./start-watch.cjs");
const {
  PendingPermissions,
  WorkspaceAccess,
  claudeAccessRequest,
  claudeRequest,
  insideWorkspace,
  isUngatedMilagreTool,
  writesRemote,
} = require("./permissions.cjs");
const { PendingQuestions } = require("./questions.cjs");

const PROVIDER = "opencode";
const INSTRUCTIONS_KEY = "milagre";
// A subagent's result wakes its parent with a run of its own; a parent that doesn't wake within this ends the turn.
const WAKE_WAIT_MS = 15_000;
const DECLINED = "The user declined this tool call. Don't retry it; carry on without it or ask the user how to proceed.";
const STOPPED = "The user stopped this turn.";
const DISMISSED = "The user closed this question without answering. Carry on without the answer, or ask in your reply.";
const UNSHOWN = "Milagre couldn't show this question. Ask it in your reply instead.";
const ENDS = new Set(["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"]);
// Tools that only read, plan or ask run without asking Milagre; everything else asks, and Milagre's mode answers.
const ALLOWED = ["read", "grep", "glob", "list", "lsp", "codesearch", "question", "subagent", "task", "skill", "todowrite", "todoread"];

const sessionClosedError = () => Object.assign(new Error("The agent session closed before this message was sent."), { sessionClosed: true });

/**
 * The session's permission rules: ask for every tool but the read-only ones, and only this Chat's own Milagre server. A
 * read-only session (an advisor, a side question) gets nothing but its read-only Milagre tools, as Claude's does.
 */
function sessionRules(milagre, analysisOnly = false) {
  if (analysisOnly) return [{ action: "*", resource: "*", effect: "deny" }, ...(milagre ? [{ action: `${milagre}_*`, resource: "*", effect: "allow" }] : [])];
  return [
    { action: "*", resource: "*", effect: "ask" },
    ...ALLOWED.map((action) => ({ action, resource: "*", effect: "allow" })),
    { action: "milagre-*", resource: "*", effect: "deny" },
    ...(milagre ? [{ action: `${milagre}_*`, resource: "*", effect: "ask" }] : []),
  ];
}

function promptBody(prompt, images = []) {
  const text = [];
  const files = [];
  for (const block of promptImageBlocks(prompt, images)) {
    if (block.type === "text") text.push(block.text);
    else {
      const data = block.image.base64 ?? Buffer.from(block.image.bytes).toString("base64");
      files.push({ uri: `data:${block.image.mime};base64,${data}`, name: block.image.name ?? `image-${files.length + 1}` });
    }
  }
  return { text: text.join(""), ...(files.length ? { files } : {}) };
}

function workspaceNote(cwd, roots = []) {
  const others = roots.filter((root) => root !== cwd);
  return [`Your working directory is ${cwd}.`, ...(others.length ? [`You may also work in: ${others.join(", ")}.`] : [])].join(" ");
}

function mcpConfig(def) {
  if (def.type === "stdio") return { type: "local", command: [def.command, ...(def.args ?? [])], environment: def.env ?? {} };
  if (def.type === "http") return { type: "remote", url: def.url, headers: def.headers ?? {} };
  return null;
}

const shellEnvironment = (env) => Object.fromEntries(Object.entries(env ?? {}).filter(([, value]) => typeof value === "string"));

// The shared server runs every Chat's shells, so the Chat's own browser token goes in per session, not in its env.
function serverEnvironment(env) {
  const { [OWNER_VARIABLE]: _owner, AGENT_BROWSER_SESSION: _browser, ...rest } = env ?? process.env;
  return rest;
}

/** A form's answers as OpenCode takes them: an option's value for its label, or the text typed in. */
function formAnswer(fields, answers) {
  return Object.fromEntries(
    fields.map((field) => {
      const given = answers[field.key] ?? [];
      const values = given.map((label) => field.options?.find((option) => option.label === label)?.value ?? label);
      return [field.key, field.type === "multiselect" ? values : (values[0] ?? "")];
    }),
  );
}

// OpenCode 2 through its local server (opencode-server.cjs), which every OpenCode Chat on this computer shares. Every
// tool that can change something asks first (the session's rules above), and Milagre answers as it does for Pi.
class OpenCodeSession {
  constructor({
    cwd,
    resumeId,
    command,
    env,
    emit,
    workspaceRoots,
    readOnlyRoots,
    access = new WorkspaceAccess({ cwd, workspaceRoots, readOnlyRoots }),
    workspaceInstructions,
    tldrEnabled = true,
    sharedLink = false,
    analysisOnly = false,
    sideChat = false,
    executionAdvisor = false,
    linked = null,
    mcpExtras = null,
    interruptGraceMs = 3000,
    lease = leaseOpenCodeServer,
    readCatalog = readOpenCodeCatalog,
    wakeWaitMs = WAKE_WAIT_MS,
  }) {
    Object.assign(this, {
      cwd,
      command,
      env,
      emit,
      access,
      workspaceInstructions,
      tldrEnabled,
      sharedLink,
      analysisOnly,
      sideChat,
      executionAdvisor,
      linked,
      mcpExtras,
      interruptGraceMs,
      lease,
      readCatalog,
      wakeWaitMs,
    });
    this.provider = PROVIDER;
    this.state = this.freshState(resumeId ?? null);
    this.server = null;
    this.release = null;
    this.attempt = 0;
    this.starting = null;
    this.ready = false;
    this.closed = false;
    this.turnActive = false;
    this.cancelRequested = false;
    this.running = false;
    this.stops = 0;
    this.processCount = 0;
    this.model = null;
    this.catalog = new Map();
    this.milagre = null;
    this.children = new Set();
    this.chatAllowed = new Set();
    this.turnEnded = Promise.resolve();
    this.markTurnEnded = null;
    this.permissions = new PendingPermissions((event) => this.emit(event));
    this.questions = new PendingQuestions((event) => this.emit(event));
    this.guard = null;
    this.escalation = null;
    this.onEvent = (event) => this.handleEvent(event);
    this.onReconnected = () => void this.reconcile();
    this.onExit = (exit) => this.handleExit(exit);
  }

  freshState(sessionId) {
    return { sessionId, turnId: null, hasText: false, textBreak: false, calls: new Map(), names: new Map(), subagents: new Map(), servers: {}, cwd: this.cwd };
  }

  get nativeId() {
    return this.state.sessionId;
  }

  get pid() {
    return this.closed ? null : (this.server?.pid ?? null);
  }

  async startTurn(request) {
    if (this.closed) throw sessionClosedError();
    if (this.turnActive) return this.steer(request);
    if (!this.command) {
      this.emit(failedWith(missingCliMessage(PROVIDER)));
      return { turnId: null, steered: false };
    }
    this.turnActive = true;
    this.cancelRequested = false;
    Object.assign(
      this,
      turnGuards(request.guard, () => void this.interrupt()),
    );
    this.turnEnded = new Promise((resolve) => {
      this.markTurnEnded = resolve;
    });
    return this.beginTurn(request);
  }

  // OpenCode takes a message mid-turn as a steer: it lands at the next step, in the same run.
  async steer(request) {
    if (!this.turnActive || !this.ready || this.cancelRequested || this.closed) {
      const stops = this.stops;
      await this.turnEnded;
      if (this.stops !== stops) return { turnId: null, steered: false, cancelled: true };
      if (this.closed) throw sessionClosedError();
      return this.startTurn(request);
    }
    this.questions.dismissAll();
    if (request.guard && !this.escalation) this.guard = request.guard;
    if (request.permissionMode) this.permissions.setMode(request.permissionMode);
    try {
      await this.call("POST", `/api/session/${this.state.sessionId}/prompt`, { ...promptBody(request.prompt, request.images), delivery: "steer" });
    } catch {
      await this.turnEnded;
      if (this.closed) throw sessionClosedError();
      return this.startTurn(request);
    }
    return { turnId: this.state.turnId, steered: true };
  }

  async beginTurn({ prompt, images = [], model: wanted, effort, permissionMode, canStart }) {
    const turnId = randomUUID();
    Object.assign(this.state, { turnId, hasText: false, textBreak: false, lastTokens: null, cost: 0 });
    if (permissionMode) this.permissions.setMode(permissionMode);
    try {
      this.starting ??= watchStart(this.start(resolveOpenCodeModel(wanted), effort), {
        emit: (event) => this.emit(event),
        name: "OpenCode",
        resuming: Boolean(this.state.sessionId),
        ...this.startLimits,
      });
      await this.starting;
      if (this.cancelRequested || this.closed) {
        await this.finishTurn([{ type: "turn-cancelled" }]);
        return { turnId: null, steered: false };
      }
      await this.pickModel(resolveOpenCodeModel(wanted), effort);
    } catch (error) {
      await this.failStart(error);
      return { turnId: null, steered: false };
    }
    if (canStart && !canStart()) {
      await this.finishTurn([]);
      return { turnId: null, steered: false, cancelled: true };
    }
    if (this.cancelRequested || this.closed) {
      await this.finishTurn([{ type: "turn-cancelled" }]);
      return { turnId: null, steered: false, cancelled: true };
    }
    this.emit({ type: "turn-started", turnId });
    const compacting = prompt.trim() === COMPACT_COMMAND;
    this.state.compacting = compacting;
    const sent = compacting
      ? this.call("POST", `/api/session/${this.state.sessionId}/compact`, {})
      : this.call("POST", `/api/session/${this.state.sessionId}/prompt`, { id: `msg_milagre_${turnId}`, ...promptBody(prompt, images) });
    sent.catch((error) => {
      if (this.state.turnId !== turnId || !this.turnActive) return;
      void this.finishTurn([this.cancelRequested ? { type: "turn-cancelled" } : failedWith(errorText(error))]);
    });
    return { turnId, steered: false };
  }

  call(method, path, body, options = {}) {
    if (!this.server) return Promise.reject(sessionClosedError());
    return this.server.request(method, path, { ...(body === undefined ? {} : { body }), ...options });
  }

  async failStart(error) {
    if (error.resumeFailed) {
      await this.finishTurn([{ type: "session-reset" }, failedWith(RESUME_FAILED_MESSAGE)]);
      await this.close();
      return;
    }
    await this.finishTurn([this.cancelRequested ? { type: "turn-cancelled" } : failedWith(error.message || "OpenCode could not start this turn.")]);
    if (!this.ready) await this.disconnect();
  }

  // A start that timed out or lost its server keeps running until its next await; `live` stops it there, so it never
  // touches the server or state of the start that replaced it.
  async start(wanted, effort) {
    const attempt = this.attempt;
    const live = () => {
      if (this.closed || attempt !== this.attempt) throw sessionClosedError();
    };
    const { server, release } = await this.lease({ command: this.command, env: serverEnvironment(this.env) });
    if (this.closed || attempt !== this.attempt) {
      release();
      throw sessionClosedError();
    }
    this.server = server;
    this.release = release;
    this.processCount += 1;
    server.on("event", this.onEvent);
    server.on("reconnected", this.onReconnected);
    server.on("exit", this.onExit);
    const directory = realDirectory(this.cwd);
    this.directory = directory;
    const catalog = await this.readCatalog(server, directory);
    live();
    this.catalog = new Map(catalog.map((model) => [`${model.providerID}/${model.id}`, model]));
    await this.registerMcp(directory, live);
    if (this.state.sessionId) await this.resume(this.modelRef(wanted, effort), live);
    else {
      const model = this.modelRef(wanted ?? this.recommended(), effort);
      const created = await this.call("POST", "/api/session", {
        agent: "build",
        ...(model ? { model } : {}),
        location: { directory },
        metadata: { client: "milagre" },
        permissions: sessionRules(this.milagre, this.analysisOnly),
      });
      live();
      const id = created?.data?.id;
      if (typeof id !== "string") throw new Error("OpenCode didn't start a session.");
      this.state.sessionId = id;
      this.model = model;
      this.emit({ type: "session-started", nativeId: id });
    }
    const sessionId = this.state.sessionId;
    const instructions = `${sessionInstructions(this)}\n\n${workspaceNote(this.cwd, this.access.roots)}`;
    await this.call("PUT", `/api/experimental/session/${sessionId}/instructions/entries/${INSTRUCTIONS_KEY}`, { value: instructions });
    live();
    if (this.env) await this.call("PUT", `/api/session/${sessionId}/environment`, { variables: shellEnvironment(this.env) }).catch(() => {});
    live();
    this.ready = true;
  }

  async resume(model, live) {
    const sessionId = this.state.sessionId;
    let existing;
    try {
      existing = await this.call("GET", `/api/session/${sessionId}`);
    } catch (error) {
      if (error.status === 404) throw Object.assign(new Error(RESUME_FAILED_MESSAGE), { resumeFailed: true });
      throw error;
    }
    live();
    await this.call("PATCH", `/api/session/${sessionId}`, { permissions: sessionRules(this.milagre, this.analysisOnly) });
    live();
    const current = existing?.data?.model;
    this.model = current
      ? { providerID: current.providerID, id: current.id, ...(current.variant && current.variant !== "default" ? { variant: current.variant } : {}) }
      : null;
    if (model) await this.pickModel(`${model.providerID}/${model.id}`, model.variant);
  }

  // This Chat's Milagre server and the Project's own MCP servers, for the session's directory. OpenCode keeps them per
  // directory and every session there sees them, so Milagre's is named for this Chat and the session rules hide others'.
  async registerMcp(directory, live) {
    if (this.analysisOnly && this.linked?.tools?.some((tool) => tool.readOnly !== true)) throw new Error("Advisors accept only read-only host tools.");
    const url = this.linked ? await this.linked.url().catch(() => null) : null;
    const extras = this.mcpExtras && !this.analysisOnly ? await readMcpExtras(this) : null;
    live();
    const servers = {};
    if (url) {
      this.milagre = `milagre-${randomUUID().slice(0, 8)}`;
      servers[this.milagre] = "milagre";
    }
    const configs = [
      ...(url ? [[this.milagre, { type: "remote", url }]] : []),
      ...(extras?.servers ?? []).map((def) => [def.name, mcpConfig(def)]).filter(([name, config]) => name && config && name !== "milagre"),
    ];
    for (const [name, config] of configs) {
      live();
      try {
        await this.call("PUT", `/api/experimental/mcp/${encodeURIComponent(name)}`, { config }, { query: locationQuery(directory) });
        servers[name] ??= name;
      } catch {}
    }
    live();
    this.state.servers = servers;
    if (url) this.linked?.toolsAvailable(Boolean(this.milagre));
  }

  recommended() {
    const options = openCodeModels(catalogOptions([...this.catalog.values()]));
    const pick = options.find((option) => option.recommended) ?? options[0];
    return pick ? resolveOpenCodeModel(pick.id) : null;
  }

  /** `{ providerID, id, variant? }` for a `provider/model` slug, keeping only a variant the catalog lists for it. */
  modelRef(slug, effort) {
    if (typeof slug !== "string" || !slug.includes("/")) return null;
    const cut = slug.indexOf("/");
    const entry = this.catalog.get(slug);
    const variants = (entry?.variants ?? []).map((variant) => variant?.id);
    return { providerID: slug.slice(0, cut), id: slug.slice(cut + 1), ...(effort && variants.includes(effort) ? { variant: effort } : {}) };
  }

  async pickModel(slug, effort) {
    const current = this.modelSlug();
    const target = slug ?? current;
    const wanted = this.modelRef(target, effort ?? (target === current ? this.model?.variant : undefined));
    if (!wanted) return;
    if (this.catalog.size && !this.catalog.has(`${wanted.providerID}/${wanted.id}`))
      throw new Error(`OpenCode doesn't offer ${wanted.providerID}/${wanted.id} on this computer. Pick another model.`);
    const same = this.model && this.model.providerID === wanted.providerID && this.model.id === wanted.id && this.model.variant === wanted.variant;
    if (same) return;
    await this.call("POST", `/api/session/${this.state.sessionId}/model`, { model: wanted });
    this.model = wanted;
  }

  ours(sessionId) {
    return sessionId === this.state.sessionId || this.children.has(sessionId);
  }

  handleEvent(event) {
    const data = event?.data ?? {};
    const sessionId = data.sessionID ?? data.form?.sessionID ?? data.info?.id;
    if (event?.type === "session.created" && this.ours(data.parentID) && typeof data.sessionID === "string") this.children.add(data.sessionID);
    if (!sessionId || !this.ours(sessionId)) return;
    if (event.type === "permission.asked") return this.askPermission(data);
    if (event.type === "form.created") return this.askForm(data.form);
    if (sessionId !== this.state.sessionId) return this.handleChildEvent(event, sessionId);
    if (!this.turnActive) return;
    if (event.type === "session.execution.started") {
      this.running = true;
      clearTimeout(this.wakeTimer);
      return;
    }
    if (ENDS.has(event.type)) return this.executionEnded(event);
    if (event.type === "session.tool.called") this.escalation?.called();
    if (this.cancelRequested && event.type.endsWith(".delta")) return;
    for (const mapped of mapOpenCodeEvent(event, this.state)) this.emit(mapped);
    if (event.type === "session.compaction.ended" || event.type === "session.compaction.failed") this.compactionEnded(event);
  }

  // A subagent's own session: its text becomes its step's detail and its run's end closes that step.
  handleChildEvent(event, sessionId) {
    const subagent = this.state.subagents.get(sessionId);
    if (!subagent) return;
    if (event.type === "session.text.ended" && typeof event.data.text === "string") subagent.text = event.data.text;
    if (!ENDS.has(event.type)) return;
    this.state.subagents.delete(sessionId);
    this.state.calls.delete(subagent.stepId);
    const status = event.type === "session.execution.succeeded" ? "done" : "failed";
    const detail = subagent.text || (event.data.error ? errorText(event.data.error) : "");
    this.emit({ type: "step-completed", id: subagent.stepId, status, ...(detail ? { detail: capText(detail) } : {}) });
    if (!this.state.subagents.size && !this.running && this.turnActive) this.waitForWake();
  }

  waitForWake() {
    clearTimeout(this.wakeTimer);
    this.wakeTimer = setTimeout(() => void this.settle({ type: "session.execution.succeeded", data: {} }), this.wakeWaitMs);
    this.wakeTimer.unref?.();
  }

  executionEnded(event) {
    this.running = false;
    if (event.type === "session.execution.succeeded" && this.state.subagents.size && !this.cancelRequested) return;
    void this.settle(event);
  }

  compactionEnded(event) {
    if (!this.state.compacting || this.running) return;
    void this.settle(
      event.type === "session.compaction.failed" ? { type: "session.execution.failed", data: event.data } : { type: "session.execution.succeeded", data: {} },
    );
  }

  async settle(event) {
    if (!this.turnActive) return;
    clearTimeout(this.wakeTimer);
    const usage = contextUsage(this.state, Number(this.catalog.get(this.modelSlug())?.limit?.context));
    const error = event.data?.error;
    let end;
    if (this.cancelRequested || event.type === "session.execution.interrupted") end = { type: "turn-cancelled" };
    else if (event.type === "session.execution.failed") end = this.failure(error);
    else end = { type: "turn-completed" };
    await this.finishTurn([...(usage ? [usage] : []), end]);
  }

  modelSlug() {
    return this.model ? `${this.model.providerID}/${this.model.id}` : null;
  }

  failure(error) {
    if (isLoginError(error)) return failedWith(loginMessage(PROVIDER), { login: true });
    if (isUsageLimit(error)) return failedWith(errorText(error), { limit: usageLimit(PROVIDER, { resetsAt: limitReset(error) }) });
    return failedWith(errorText(error));
  }

  // The event stream came back after a gap: a run that ended meanwhile is read from the session's history.
  async reconcile() {
    if (!this.turnActive || !this.ready) return;
    try {
      const active = await this.call("GET", "/api/session/active");
      if (active?.[this.state.sessionId] || active?.data?.[this.state.sessionId] || this.state.subagents.size) return;
      const history = await this.call("GET", `/api/session/${this.state.sessionId}/message`, undefined, { query: { limit: 5, order: "desc", type: "idle" } });
      const idle = (history?.data ?? []).find((message) => message?.type === "idle");
      const type =
        idle?.outcome === "failed"
          ? "session.execution.failed"
          : idle?.outcome === "interrupted"
            ? "session.execution.interrupted"
            : "session.execution.succeeded";
      this.running = false;
      await this.settle({ type, data: {} });
    } catch {}
  }

  reply(sessionId, id, decision, message) {
    const body = decision === "allow" || decision === "allow-for-chat" ? { decision: "once" } : { decision: "reject", message: message || DECLINED };
    this.call("POST", `/api/session/${sessionId}/permission/${id}/reply`, body).catch(() => {});
  }

  // The Claude Code tool a permission is about: the tool call it names, else what its action and resources say.
  permissionTool(data) {
    const call = this.state.calls.get(String(data.source?.id ?? ""));
    const resource = Array.isArray(data.resources) ? data.resources[0] : undefined;
    if (call) return asClaudeTool(call.name, call.input, this.cwd, this.state.servers);
    if (data.action === "shell") return { name: "Bash", input: { command: String(resource ?? "") } };
    if (data.action === "edit" || data.action === "external_directory") return asClaudeTool("edit", { path: resource }, this.cwd);
    return asClaudeTool(String(data.action ?? "tool"), { resources: data.resources ?? [] }, this.cwd, this.state.servers);
  }

  ungatedMilagreCall(tool) {
    const name = /^mcp__milagre__(.+)$/.exec(tool.name)?.[1];
    const definition = name && this.linked?.tools?.find((entry) => entry.name === name);
    return Boolean(definition && isUngatedMilagreTool(definition));
  }

  askPermission(data) {
    const sessionId = data.sessionID;
    const id = data.id;
    const decide = (decision, message) => this.reply(sessionId, id, decision, message);
    if (!this.turnActive || this.cancelRequested || this.closed) return decide("deny", STOPPED);
    const tool = this.permissionTool(data);
    if (this.escalation || this.analysisOnly) {
      const guarded = claudeCall(tool.name, tool.input, this.linked?.tools);
      const refused = this.escalation ? this.escalation.denial(guarded) : guarded.readOnly ? null : "This Chat can only read.";
      return decide(refused ? "deny" : "allow", refused ?? undefined);
    }
    if (this.ungatedMilagreCall(tool)) return decide("allow");
    const request = claudeRequest(tool.name, tool.input, { requestId: `${this.processCount}:${id}`, toolUseID: data.source?.id });
    const reason = this.guard && request.kind === "command" ? babysitDenial(request.command, this.guard) : null;
    if (reason) return decide("deny", reason);
    const decided = this.access.answer(claudeAccessRequest(tool.name, tool.input, request), this.permissions.mode);
    if (decided) return decide(decided.decision, decided.message);
    const rule = request.kind === "command" ? `command:${request.command}` : `tool:${tool.name}`;
    if (this.chatAllowed.has(rule)) return decide("allow");
    const roots = [this.cwd, ...(this.access.roots ?? [])];
    const inWorkspace = request.kind === "edit" && request.files?.length > 0 && insideWorkspace(roots, request.files, this.cwd);
    if (inWorkspace && this.permissions.mode === "auto") return decide("allow");
    const risk = request.kind === "command" ? commandRisk(request.command, { cwd: this.cwd, roots }) : undefined;
    if (this.permissions.mode === "auto" && risk !== undefined) {
      if (!risk) return decide("allow");
      request.reason = `${risk[0].toUpperCase()}${risk.slice(1)}.`;
    }
    request.allowForChat = !(request.kind === "command" && writesRemote(request.command));
    this.permissions.add(
      request,
      (decision) => {
        if (decision === "allow-for-chat") this.chatAllowed.add(rule);
        decide(decision, decision === "cancelled" ? STOPPED : undefined);
      },
      { inWorkspace, safeCommand: risk === null },
    );
  }

  // OpenCode's question tool asks through a form. Milagre shows text and multiple-choice fields; anything else is
  // turned down with a message, so the model asks in its reply instead.
  askForm(form) {
    if (!form?.id || !form.sessionID) return;
    const cancel = (message) => this.call("DELETE", `/api/session/${form.sessionID}/form/${form.id}`, undefined, { query: { message } }).catch(() => {});
    if (!this.turnActive || this.cancelRequested || this.closed) return cancel(STOPPED);
    const fields = Array.isArray(form.fields) ? form.fields : [];
    const supported = fields.every((field) => (field?.type === "string" || field?.type === "multiselect") && !field.hidden && !field.when);
    if (!fields.length || !supported || this.escalation || this.analysisOnly || this.executionAdvisor) return cancel(UNSHOWN);
    const requestId = `${this.processCount}:${form.id}`;
    const questions = fields.map((field) => {
      const options = (field.options ?? []).flatMap((option) =>
        option?.label ? [{ label: String(option.label), ...(option.description ? { description: String(option.description) } : {}) }] : [],
      );
      return {
        id: String(field.key),
        header: field.description ? String(field.title ?? "") : "",
        question: String(field.description || field.title || "Question"),
        options,
        multiSelect: field.type === "multiselect",
        allowOther: field.custom === true || !options.length,
        secret: false,
      };
    });
    this.questions.add({ requestId, questions }, (result, answers) => {
      if (result === "answered")
        this.call("POST", `/api/session/${form.sessionID}/form/${form.id}/reply`, { answer: formAnswer(fields, answers ?? {}) }).catch(() => {});
      else void cancel(result === "cancelled" ? STOPPED : result === "unshown" ? UNSHOWN : DISMISSED);
    });
  }

  answerQuestion(requestId, answers) {
    return this.questions.answer(requestId, answers);
  }

  respondToPermission(requestId, decision) {
    return this.permissions.resolve(requestId, decision);
  }

  async setPermissionMode(permissionMode) {
    this.permissions.setMode(permissionMode);
  }

  // The shared server stopped. The turn fails; the next one starts a server again and resumes this session.
  handleExit({ detail, signal }) {
    this.disconnect();
    void this.finishTurn([this.cancelRequested ? { type: "turn-cancelled" } : failedWith(crashMessage(PROVIDER, detail, { signal }))]);
  }

  disconnect() {
    const server = this.server;
    this.server = null;
    this.attempt += 1;
    this.ready = false;
    this.starting = null;
    this.running = false;
    if (server) {
      server.off("event", this.onEvent);
      server.off("reconnected", this.onReconnected);
      server.off("exit", this.onExit);
    }
    const release = this.release;
    this.release = null;
    release?.();
  }

  async finishTurn(events) {
    if (!this.turnActive) return;
    this.turnActive = false;
    this.escalation = null;
    const markEnded = this.markTurnEnded;
    this.markTurnEnded = null;
    clearTimeout(this.interruptTimer);
    clearTimeout(this.wakeTimer);
    this.permissions.cancelAll();
    this.questions.cancelAll();
    const thinking = closeThinking(this.state);
    const open = [...this.state.calls.keys()].map((id) => ({ type: "step-completed", id, status: "failed" }));
    this.state.calls.clear();
    this.state.names.clear();
    this.state.subagents.clear();
    this.state.compacting = false;
    [...thinking, ...open, ...events].forEach((event) => this.emit(event));
    markEnded?.();
  }

  async interrupt() {
    if (!this.turnActive) return;
    if (!this.cancelRequested) this.stops += 1;
    this.cancelRequested = true;
    clearTimeout(this.interruptTimer);
    this.interruptTimer = setTimeout(() => void this.finishTurn([{ type: "turn-cancelled" }]), this.interruptGraceMs);
    this.interruptTimer.unref?.();
    this.permissions.cancelAll();
    this.questions.cancelAll();
    if (!this.ready || !this.server) return;
    const sessions = [this.state.sessionId, ...this.state.subagents.keys()];
    await Promise.all(sessions.map((id) => this.call("POST", `/api/session/${id}/interrupt`, {}).catch(() => {})));
    if (!this.running && !this.state.subagents.size) await this.finishTurn([{ type: "turn-cancelled" }]);
  }

  async close() {
    this.permissions.cancelAll();
    this.questions.cancelAll();
    if (this.turnActive) {
      this.cancelRequested = true;
      await this.call("POST", `/api/session/${this.state.sessionId}/interrupt`, {}).catch(() => {});
      await this.finishTurn([{ type: "turn-cancelled" }]);
    }
    this.closed = true;
    if (this.milagre && this.server && this.directory)
      await this.call("DELETE", `/api/experimental/mcp/${this.milagre}`, undefined, { query: locationQuery(this.directory) }).catch(() => {});
    this.disconnect();
  }
}

module.exports = { OpenCodeSession, formAnswer, promptBody, sessionRules };
