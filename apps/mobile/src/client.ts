import { FLEET_CHANNEL_TOKEN } from "@milagre/shared/fleet";
import { githubImageFixed } from "@milagre/shared/github-image";
import { carriesSecretValue } from "@milagre/shared/secrets";
import { ATTACHMENT_PART_TYPE, RAW_PARTS, attachmentPartBody, uploadAttachment, type AttachmentUploadRequest } from "@milagre/shared/attachment-upload";
import { retryKind, retrySend } from "@milagre/shared/send-retry";
import type { ChatMessage, CoordinatorState, NamedProjectLink, OpenLink } from "@milagre/shared/model";
import { isLinkScopeKey, scopeKey } from "@milagre/shared/chat-scopes";
import type { ChatsHome, ProjectKind } from "@milagre/shared/chats-home";
import type { ChatSearchResult } from "@milagre/shared/message-search";
import { applyStatePatch } from "@milagre/shared/state-patch";
import type { StatePatch } from "@milagre/shared/state-patch";
import { phoneSnapshot } from "./chat-scope.ts";
import type { AgentRun, AgentRuns } from "@milagre/shared/agent-runs";
import { isLiveSignal, openLive, type Live, type LiveOptions } from "./live.ts";
import { backgroundRead, createReadGate } from "./read-gate.ts";
import type { RelayTransport } from "./relay-transport.ts";
import { localEndpoint, relayAddress, validAccess, validRelay, type Access, type RelayLink } from "@milagre/shared/pairing-link";

export type OpenProject = {
  path: string;
  name: string;
  kind?: ProjectKind;
  state: CoordinatorState;
  link?: OpenLink;
  pullRequestRefs?: Record<number, string[]>;
};
export type Runs = { runs: AgentRuns; seq?: number; epoch?: string };
export type RunsReply = Runs & { summaries?: Record<string, Omit<AgentRun, "text" | "steps">>; detailChats?: number[] };
export type ChatPage = { messages: ChatMessage[]; hasMore: boolean; total: number };
export type ChatSearchMatch = { message: { id: number; session_id: number }; score: number; snippet: string; highlight: [number, number]; term: string };
export type Snapshot = { project: OpenProject; runs: Runs; previewOnly?: false };
/** `tag` names this list's content, so a later read can say the phone already has it. A computer too old to send it leaves it out. */
export type ProjectPreview = Omit<Snapshot, "previewOnly"> & { previewOnly: true; tag?: string };
export type ChatListAnswer = ProjectPreview | { unchanged: true; seq?: number } | { error: string };
type SnapshotAnswer = Snapshot | { link: OpenLink; runs: Runs };
type NumberedAnswer = { epoch: string; version: number } & ({ base: number; patch?: StatePatch } | { snapshot: SnapshotAnswer });
type SnapshotOpening = { kind: "project" | "link"; replied?: boolean; opened?: { path?: string } | null };
type SnapshotRequest = (
  route: string,
  body?: unknown,
  deadlineMs?: number,
  extraHeaders?: Record<string, string>,
  opening?: SnapshotOpening,
) => Promise<SnapshotAnswer | NumberedAnswer>;
export type RegisteredProject = { id: string; path: string; name: string };
export type RecentProject = {
  path: string;
  name?: string;
  hidden?: boolean;
  origin?: string;
  link?: NamedProjectLink;
  projects?: RegisteredProject[];
};

export { localEndpoint, relayAddress, validAccess, validRelay };
export type { Access, RelayLink };

export type ClientHost = { address: string; token: string; access?: Access; relay?: RelayLink };
export type RouteView = { current(): RelayTransport | null; subscribe(listener: () => void): () => void };
/** The phone's side of the relay, injected so this file stays free of native modules. */
export type RelayRuntime = {
  randomUUID?(): string;
  transport(host: { relay: RelayLink; token: string }): Promise<RelayTransport>;
  lan?(host: { id: string; token: string }): RouteView;
  files: { find(name: string): Promise<string | null>; write(name: string, bytes: Uint8Array): Promise<string> };
};

function mediaName(text: string, path: string): string {
  const fnv = (seed: number) => {
    let hash = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  };
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(path)?.[1]?.toLowerCase();
  return fnv(0x811c9dc5) + fnv(0x050c5d1f) + (ext ? `.${ext}` : "");
}

type Answer = { status: number; ok: boolean; etag?: string | null; text: () => Promise<string> };
const LOST = "Connection lost. Reconnect to your computer. Check the Chat before sending again.";
const replaced = () => new Error("This computer was replaced.");
const lost = () => Object.assign(new Error(LOST), { retry: "unknown" as const });
const decoder = new TextDecoder();
const BUSY_RETRY_DELAYS = [250, 500, 1000, 2000] as const;
const LAN_HEAD_START_MS = 175;
const UPLOAD_CANCELLED = "Attachment upload was cancelled.";
async function retryWhileBusy<T>(send: () => Promise<T>, deadlineMs: number, signal: AbortSignal, live: () => boolean): Promise<T> {
  const started = Date.now();
  for (let tries = 0; ; tries++) {
    try {
      return await send();
    } catch (error) {
      const delay = BUSY_RETRY_DELAYS[Math.min(tries, BUSY_RETRY_DELAYS.length - 1)] ?? 2000;
      if ((error as { status?: number }).status !== 429 || Date.now() - started + delay >= deadlineMs) throw error;
      await pause(delay, signal);
      if (!live()) throw new Error(UPLOAD_CANCELLED, { cause: error });
    }
  }
}
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(lost());
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(lost());
      },
      { once: true },
    );
  });
}
const MEDIA_AT_ONCE = 4;
const LINK_DELETE_MS = 30 * 60 * 1000;
const LONG_CALLS = new Set([
  "worktree:create",
  "worktree:remove",
  "storage:worktrees",
  "storage:remove-worktree",
  "import:scan",
  "import:run",
  "link:send",
  "link:open",
  "pr:detail",
  "pr:diff-files",
  "pr:diff-file",
  "pr:comment",
  "pr:reply",
  "pr:submit-review",
  "pr:merge",
  "pr:ready",
  "pr:image",
  "pr:labels",
  "pr:set-labels",
  "pr:reviewer-candidates",
  "pr:request-reviewers",
]);
const PAGE_URL_MS = 75000;
const MCP_CALLS = new Set(["mcp:accounts", "mcp:check", "mcp:definition", "mcp:saveUrl", "mcp:remove", "mcp:toggle"]);
const DESIGN_SHARE_CALLS = new Set(["artifact:share-page", "artifact:set-page-share-paused", "artifact:revoke-page-share", "artifact:revoke-saved-page-share"]);

type RawBody = { headers: Record<string, string>; body: Uint8Array } | null;

function overRelay(
  through: Promise<RelayTransport>,
  method: "GET" | "POST",
  route: string,
  headers: Record<string, string>,
  body: string | undefined,
  signal: AbortSignal,
  raw?: (relayed: RelayTransport) => Promise<RawBody>,
) {
  const deadline = new Promise<never>((_resolve, reject) => signal.addEventListener("abort", () => reject(lost()), { once: true }));
  const answer = through.then(async (relayed) => {
    if (signal.aborted) throw lost();
    const taken = raw ? await raw(relayed).catch(() => null) : null;
    return relayed.request(method, route, taken?.headers ?? headers, taken?.body ?? body, signal).catch((error) => {
      throw (error as Error)?.name === "RelayTransportError" ? error : lost();
    });
  });
  return Promise.race([deadline, answer]);
}

function relayLive(path: string, { onSignal, onStatus }: LiveOptions, through: Promise<RelayTransport>): Live {
  let closed = false;
  let handle: { close(): void } | null = null;
  through.then(
    (relayed) => {
      if (closed) return;
      handle = relayed.live(
        path,
        (data) => {
          let type: unknown;
          try {
            type = JSON.parse(data).type;
          } catch {
            return;
          }
          if (isLiveSignal(type)) onSignal(type);
        },
        onStatus,
      );
    },
    () => {},
  );
  return {
    close() {
      closed = true;
      handle?.close();
      handle = null;
    },
  };
}

/** A route an older computer doesn't have (chat lists, search across Projects) fails with code "unsupported". */
function unsupportedOn404(error: unknown): never {
  throw (error as { status?: number })?.status === 404 ? Object.assign(error as Error, { code: "unsupported" as const }) : error;
}

const PLAIN_SECRET =
  "Secrets travel only over Milagre's encrypted connection. Type it on your computer, or connect this phone through the relay or your network.";
const refusesPlain = (body: unknown, url: string) => {
  const call = body as { method?: string; args?: unknown[] } | undefined;
  return carriesSecretValue(String(call?.method ?? ""), call?.args ?? []) && !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url);
};

function relayCarrier(relay: RelayLink | undefined, runtime: RelayRuntime | undefined, token: string, lanView: RouteView | undefined) {
  let headStart: Promise<void> | undefined;
  let finish: (() => void) | undefined;
  let closed = false;
  return {
    current(): Promise<RelayTransport> | null {
      const lan = lanView?.current();
      if (lan) {
        headStart ??= Promise.resolve();
        return Promise.resolve(lan);
      }
      if (!relay) return null;
      const remote = () => runtime!.transport({ relay, token });
      if (!lanView) return remote();
      headStart ??= new Promise<void>((resolve) => {
        const unsubscribe = lanView.subscribe(() => {
          if (lanView.current()) finish?.();
        });
        const timer = setTimeout(() => finish?.(), LAN_HEAD_START_MS);
        finish = () => {
          finish = undefined;
          unsubscribe();
          clearTimeout(timer);
          resolve();
        };
      });
      return headStart.then(() => {
        if (closed) throw replaced();
        return lanView.current() ?? remote();
      });
    },
    close() {
      closed = true;
      finish?.();
    },
  };
}

function rpcDeadline(method: string, timeoutMs: number) {
  if (method === "agent:update-cli" || method === "agent:install-offer") return Math.max(timeoutMs, 1_200_000);
  if (method === "link:delete") return Math.max(timeoutMs, LINK_DELETE_MS);
  if (method === "browser:page-url") return Math.max(timeoutMs, PAGE_URL_MS);
  if (LONG_CALLS.has(method)) return Math.max(timeoutMs, 330_000);
  if (DESIGN_SHARE_CALLS.has(method))
    return Math.max(timeoutMs, method === "artifact:share-page" || method === "artifact:set-page-share-paused" ? 420_000 : 120_000);
  if (MCP_CALLS.has(method)) return Math.max(timeoutMs, 45_000);
  return timeoutMs;
}

const NUMBERED_SNAPSHOTS = 16;
type NumberedSnapshot = { epoch: string; version: number; value: SnapshotAnswer; readId: number };
const numberedSnapshots = new Map<string, NumberedSnapshot>();
let nextReadId = 0;
const numberedKey = (host: string, owner: string) => JSON.stringify([host, owner]);

function heldNumbered(key: string) {
  const held = numberedSnapshots.get(key);
  if (held) {
    numberedSnapshots.delete(key);
    numberedSnapshots.set(key, held);
  }
  return held;
}

function saveNumbered(key: string, value: NumberedSnapshot) {
  numberedSnapshots.delete(key);
  numberedSnapshots.set(key, value);
  while (numberedSnapshots.size > NUMBERED_SNAPSHOTS) numberedSnapshots.delete(numberedSnapshots.keys().next().value!);
}

const FIRST_READ_WAIT_MS = 5000;
const firstReads = new Map<string, Promise<unknown>>();

/** Two whole reads of a Project the phone holds nothing of would each carry all of it, so the second waits to ask only for what changed. */
async function readSnapshot(host: string, owner: string, timeoutMs: number, request: SnapshotRequest, opening?: SnapshotOpening): Promise<SnapshotAnswer> {
  const key = numberedKey(host, owner);
  const first = firstReads.get(key);
  if (first) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([first, new Promise((resolve) => (timer = setTimeout(resolve, FIRST_READ_WAIT_MS)))]).finally(() => clearTimeout(timer));
  }
  const reading = readNumbered(host, owner, timeoutMs, request, opening);
  if (numberedSnapshots.has(key) || firstReads.has(key)) return reading;
  const settled = reading.then(
    () => {},
    () => {},
  );
  firstReads.set(key, settled);
  void settled.then(() => firstReads.delete(key));
  return reading;
}

async function readNumbered(host: string, owner: string, timeoutMs: number, request: SnapshotRequest, opening?: SnapshotOpening): Promise<SnapshotAnswer> {
  const readId = ++nextReadId;
  let key = numberedKey(host, owner);
  const held = heldNumbered(key);
  const since = held ? `${held.epoch}:${held.version}` : "none";
  const answer = await request(
    `/snapshot?projectPath=${encodeURIComponent(owner)}`,
    undefined,
    opening?.kind === "link" ? Math.max(timeoutMs, 330000) : timeoutMs,
    {
      "X-Milagre-Snapshot-Since": since,
      "X-Milagre-Chat-Pages": "1",
      ...(opening ? { "X-Milagre-Open": opening.kind } : {}),
    },
    opening,
  );
  const openedPath = opening?.opened?.path;
  if (openedPath !== undefined && openedPath !== owner) {
    numberedSnapshots.delete(key);
    owner = openedPath;
    key = numberedKey(host, owner);
  }
  const current = numberedSnapshots.get(key);
  if (current && current.readId > readId && (!("epoch" in answer) || answer.epoch !== current.epoch)) return current.value;
  if (!("epoch" in answer) || typeof answer.version !== "number") {
    numberedSnapshots.delete(key);
    return answer as SnapshotAnswer;
  }
  let value: SnapshotAnswer;
  if ("snapshot" in answer) value = answer.snapshot;
  else if (held && answer.epoch === held.epoch && answer.base === held.version) value = applyStatePatch(held.value, answer.patch);
  else {
    numberedSnapshots.delete(key);
    return readNumbered(host, owner, timeoutMs, request);
  }
  if (value.runs.seq !== undefined && value.runs.epoch !== answer.epoch) value = { ...value, runs: { ...value.runs, epoch: answer.epoch } };
  saveNumbered(key, { epoch: answer.epoch, version: answer.version, value, readId });
  return value;
}

async function openSnapshot(
  owner: string,
  link: boolean,
  read: (owner: string, opening?: SnapshotOpening) => Promise<SnapshotAnswer>,
  call: (kind: "project" | "link", target: string) => Promise<{ path?: string }>,
): Promise<Snapshot> {
  const kind = link ? "link" : "project";
  const opening: SnapshotOpening = { kind };
  try {
    const answer = await read(owner, opening);
    if (opening.opened) return phoneSnapshot(answer);
    if (opening.opened === null) throw new Error("Incompatible daemon response. Update the app and daemon together.");
  } catch (error) {
    if (!opening.replied || opening.opened !== undefined) throw error;
  }
  const opened = await call(kind, link ? owner.slice("milagre-link:".length) : owner);
  return phoneSnapshot(await read(link ? owner : (opened.path ?? owner)));
}

async function readAnswer(response: Answer, body: unknown, through: boolean) {
  // Cloudflare and proxies answer with an HTML page when the request never reaches the host.
  let value;
  try {
    value = JSON.parse(await response.text());
  } catch {
    const method = (body as { method?: string } | undefined)?.method;
    if (response.ok && (method === "agent:install-offer" || method === "app-update:install-version")) throw lost();
    throw Object.assign(
      new Error(
        [401, 403].includes(response.status)
          ? through
            ? "Your computer refused this phone. Scan its code again in Settings → Phone & sharing."
            : "Your computer's Cloudflare access was refused. Scan its pairing code again."
          : response.status >= 500
            ? "Your computer isn't answering. Check that Milagre and its mobile host are running on it."
            : `Unexpected response from your computer (${response.status}).`,
      ),
      { status: response.status },
    );
  }
  if (value?.v !== 1) throw new Error("Incompatible daemon response. Update the app and daemon together.");
  return value;
}

const CACHED_ROUTES = 200;

const CHAT_LISTS = "/chat-lists?";

type UploadedPart = { path: string; name: string; id?: string };

class AttachmentPart {
  readonly request: AttachmentUploadRequest;
  constructor(request: AttachmentUploadRequest) {
    this.request = request;
  }
  toJSON() {
    return this.request;
  }
}

const takes = (relayed: RelayTransport, cap: string) => (relayed.hostCaps?.() ?? Promise.resolve([])).then((caps) => caps.includes(cap));

function rawPart(body: unknown, headers: Record<string, string>) {
  if (!(body instanceof AttachmentPart)) return undefined;
  return async (relayed: RelayTransport): Promise<RawBody> =>
    (await takes(relayed, RAW_PARTS)) ? { headers: { ...headers, "Content-Type": ATTACHMENT_PART_TYPE }, body: attachmentPartBody(body.request) } : null;
}

async function carrierTakes(carrier: () => Promise<RelayTransport> | null, cap: string) {
  try {
    const through = carrier();
    return through ? await takes(await through, cap) : false;
  } catch {
    return false;
  }
}

type PartRequest = (
  route: string,
  body: AttachmentPart,
  deadlineMs?: number,
  extraHeaders?: Record<string, string>,
  opening?: undefined,
  live?: () => boolean,
) => Promise<UploadedPart | null>;

function chunkedUpload(request: PartRequest, carrier: () => Promise<RelayTransport> | null, createId?: () => string) {
  return async (projectPath: string, name: string, base64: string, onProgress?: (sentBytes: number, totalBytes: number) => void, live = () => true) =>
    uploadAttachment(
      (part) => {
        return retrySend(
          () => {
            if (!live()) throw new Error(UPLOAD_CANCELLED);
            return request("/attachments", new AttachmentPart(part), undefined, undefined, undefined, live);
          },
          { retryable: (error) => live() && retryKind(error) !== null },
        );
      },
      { projectPath, name, base64 },
      createId,
      onProgress,
      (await carrierTakes(carrier, RAW_PARTS)) ? 2 : 1,
    );
}

type InTurn = <T>(work: () => Promise<T>) => Promise<T>;
function createTurns(atOnce: number): InTurn {
  let running = 0;
  const waiting: (() => void)[] = [];
  return <T>(work: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      const run = () => {
        running++;
        work()
          .then(resolve, reject)
          .finally(() => {
            running--;
            waiting.shift()?.();
          });
      };
      if (running < atOnce) run();
      else waiting.push(run);
    });
}

const PR_IMAGE = "pr:image";
type PullRequestImage = Uint8Array | { ok: true; dataUrl: string } | { ok: false; message: string };
const isFixedPullRequestImage = (body: unknown) => {
  const { method, args } = (body ?? {}) as { method?: string; args?: { url: string }[] };
  return method === PR_IMAGE && githubImageFixed(args?.[0]?.url ?? "");
};
const imageHeader = (body: unknown): Record<string, string> => (isFixedPullRequestImage(body) ? { "X-Milagre-Image": "bytes" } : {});

/** An image in a PR, read with the computer's GitHub login. One that can't change comes as bytes and stays in the cache folder. */
function pullRequestImages(
  url: string,
  request: (route: string, body: unknown, deadlineMs: number) => Promise<unknown>,
  inTurn: InTurn,
  files: RelayRuntime["files"] | undefined,
  timeoutMs: number,
) {
  return async (cwd: string, image: string): Promise<{ uri: string }> => {
    const name = mediaName(`${url}\n${image}`, "");
    const found = githubImageFixed(image) ? await files?.find(name) : null;
    if (found) return { uri: found };
    const body = { v: 1, method: PR_IMAGE, args: [{ cwd, url: image }] };
    const answer = (await inTurn(() => request("/rpc", body, rpcDeadline(PR_IMAGE, timeoutMs)))) as PullRequestImage;
    if (answer instanceof Uint8Array) return { uri: await files!.write(name, answer) };
    if (!answer.ok) throw new Error(answer.message);
    return { uri: answer.dataUrl };
  };
}

/** The address a client for `host` talks to: what the phone keys a computer by once connected. */
export function hostUrl(host: ClientHost): string {
  const relay = host.relay ? validRelay(host.relay) : undefined;
  return relay ? relayAddress(relay.hostId) : localEndpoint(host.address);
}

export function createClient(host: ClientHost, fetcher: typeof fetch = fetch, timeoutMs = 30000, runtime?: RelayRuntime) {
  const relay = host.relay ? validRelay(host.relay) : undefined;
  if (relay && !runtime) throw new Error("This app cannot reach a computer through the relay.");
  const access = relay ? undefined : host.access;
  const url = hostUrl(host);
  if (access && !url.startsWith("https:")) throw new Error("A Cloudflare access token needs an HTTPS address.");
  const token = host.token.trim();
  const cached = new Map<string, { etag: string; value: unknown }>();
  function remember(route: string, entry: { etag: string; value: unknown }) {
    if (route.startsWith(CHAT_LISTS)) for (const known of cached.keys()) if (known !== route && known.startsWith(CHAT_LISTS)) cached.delete(known);
    cached.delete(route);
    cached.set(route, entry);
    while (cached.size > CACHED_ROUTES) cached.delete(cached.keys().next().value!);
  }
  let retired = false;
  const gate = createReadGate();
  const read = (owner: string, opening?: SnapshotOpening) => readSnapshot(url, owner, timeoutMs, request, opening);
  const auth = { Authorization: `Bearer ${token}`, ...(access ? { "CF-Access-Client-Id": access.id, "CF-Access-Client-Secret": access.secret } : {}) };
  const lanView = runtime?.lan?.({ id: url, token });
  const lanNow = () => lanView?.current() ?? null;
  const transport = relayCarrier(relay, runtime, token, lanView);
  const carrier = () => {
    if (retired) throw replaced();
    return transport.current();
  };

  async function overHttp(route: string, headers: Record<string, string>, body: string | undefined, signal: AbortSignal): Promise<Answer> {
    let response: Response;
    try {
      response = await fetcher(url + route, { method: body === undefined ? "GET" : "POST", headers: { ...auth, ...headers }, body, signal, redirect: "error" });
    } catch {
      throw lost();
    }
    if (response.redirected || (response.url && new URL(response.url).origin !== url))
      throw new Error("The computer address redirected. Enter its direct HTTPS address.");
    return { status: response.status, ok: response.ok, etag: response.headers?.get?.("etag"), text: () => response.text() };
  }

  async function timed<T>(deadlineMs: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), deadlineMs);
    try {
      return await work(controller.signal);
    } finally {
      clearTimeout(timeout);
    }
  }

  function request<T>(
    route: string,
    body?: unknown,
    deadlineMs = timeoutMs,
    extraHeaders: Record<string, string> = {},
    opening?: SnapshotOpening,
    live = () => true,
  ): Promise<T> {
    return gate.send(backgroundRead(route, body), () =>
      timed(deadlineMs, (signal) => retryWhileBusy(() => attempt<T>(route, body, extraHeaders, signal, opening), deadlineMs, signal, live)),
    );
  }

  async function attempt<T>(route: string, body: unknown, extraHeaders: Record<string, string>, signal: AbortSignal, opening?: SnapshotOpening): Promise<T> {
    if (retired) throw replaced();
    if (opening) opening.replied = false;
    const previous = body === undefined ? cached.get(route) : undefined;
    const through = carrier();
    const headers = {
      "Content-Type": "application/json",
      ...extraHeaders,
      ...(through ? imageHeader(body) : {}),
      ...(previous ? { "If-None-Match": previous.etag } : {}),
    };
    const sent = body === undefined ? undefined : JSON.stringify(body);
    let response: Answer;
    if (!through && route === "/rpc" && refusesPlain(body, url)) throw new Error(PLAIN_SECRET);
    if (through) {
      const relayed = await overRelay(through, sent === undefined ? "GET" : "POST", route, headers, sent, signal, rawPart(body, headers));
      if (relayed.headers["content-type"]?.startsWith("image/")) return relayed.body as T;
      response = {
        status: relayed.status,
        ok: relayed.status >= 200 && relayed.status < 300,
        etag: relayed.headers.etag,
        text: async () => decoder.decode(relayed.body),
      };
    } else response = await overHttp(route, headers, sent, signal);
    if (response.status === 304 && cached.has(route)) return cached.get(route)!.value as T;
    const value = await readAnswer(response, body, Boolean(through));
    if (opening) {
      opening.replied = true;
      if ("opened" in value) opening.opened = value.opened;
    }
    if (response.status === 429) throw Object.assign(new Error("Your computer is busy right now. Try again in a moment."), { status: 429 });
    if (!response.ok || value.error) throw Object.assign(new Error(value.error?.message || `Request failed (${response.status})`), { status: response.status });
    if (body === undefined && response.etag) remember(route, { etag: response.etag, value: value.result });
    return value.result as T;
  }

  const mediaRoute = (projectPath: string, path: string) => `/media?projectPath=${encodeURIComponent(projectPath)}&path=${encodeURIComponent(path)}`;
  function media(projectPath: string, path: string) {
    if (relay || lanNow()) throw new Error("Images from a relay computer load through mediaFile.");
    return { uri: url + mediaRoute(projectPath, path), headers: auth };
  }
  const images = new Map<string, Promise<{ uri: string }>>();
  const inTurn = createTurns(MEDIA_AT_ONCE);
  function relayImage(projectPath: string, path: string): Promise<{ uri: string }> {
    const name = mediaName(`${url}\n${projectPath}\n${path}`, path);
    const known = images.get(name);
    if (known) return known;
    const loading = (async () => {
      const found = await runtime!.files.find(name);
      if (found) return { uri: found };
      const response = await inTurn(async () => {
        const through = carrier();
        if (!through) throw lost();
        return timed(timeoutMs, (signal) => overRelay(through, "GET", mediaRoute(projectPath, path), {}, undefined, signal));
      });
      if (response.status !== 200) throw new Error("Could not load this image from your computer.");
      return { uri: await runtime!.files.write(name, response.body) };
    })();
    images.set(name, loading);
    loading.catch(() => {
      if (images.get(name) === loading) images.delete(name);
    });
    return loading;
  }

  return {
    url,
    fleet: token === FLEET_CHANNEL_TOKEN,
    retire() {
      retired = true;
      transport.close();
    },
    async recentScopes(): Promise<RecentProject[]> {
      const [recent, linked, registered] = await Promise.allSettled([
        request<RecentProject[]>("/rpc", { v: 1, method: "project:recent", args: [] }),
        request<NamedProjectLink[]>("/rpc", { v: 1, method: "link:list", args: [] }),
        request<RegisteredProject[]>("/rpc", { v: 1, method: "project:registry", args: [] }),
      ]);
      if (recent.status === "rejected") throw recent.reason;
      let groups: [NamedProjectLink[], RegisteredProject[]];
      const failure = linked.status === "rejected" ? linked : registered.status === "rejected" ? registered : null;
      if (failure) {
        if (!/not available from mobile|demo computer only/i.test((failure.reason as Error)?.message)) throw failure.reason;
        groups = [[], []];
      } else groups = [(linked as PromiseFulfilledResult<NamedProjectLink[]>).value, (registered as PromiseFulfilledResult<RegisteredProject[]>).value];
      const projects = recent.value;
      const [links, registry] = groups;
      return [
        ...projects.map(({ hidden: _hidden, ...project }) => project),
        ...links.map(({ hidden: _hidden, ...link }) => ({
          path: scopeKey({ kind: "link", linkId: link.id }),
          name: link.name,
          link,
          projects: link.projectIds.map((id) => registry.find((project) => project.id === id) ?? { id, name: "Unavailable Project", path: "" }),
        })),
      ];
    },
    async chatsHome(): Promise<ChatsHome | null> {
      try {
        const home = await request<ChatsHome | null>("/rpc", { v: 1, method: "chats:home", args: [] });
        return home && typeof home.path === "string" && home.path ? { path: home.path, exists: home.exists === true } : null;
      } catch (error) {
        if (/not available from mobile|demo computer only/i.test((error as Error)?.message)) return null;
        throw error;
      }
    },
    ensureChatsHome: () => request<{ path: string; name: string; kind?: ProjectKind }>("/rpc", { v: 1, method: "chats:ensure", args: [] }),
    async open(owner: string, { beforeOthers = false } = {}) {
      const link = isLinkScopeKey(owner);
      const opened = openSnapshot(owner, link, read, (kind, target) =>
        request<{ path?: string }>(
          "/rpc",
          { v: 1, method: kind === "link" ? "link:open" : "project:open", args: [target] },
          kind === "link" ? Math.max(timeoutMs, 330000) : timeoutMs,
        ),
      );
      return beforeOthers ? gate.first(opened) : opened;
    },
    upload: chunkedUpload(request, carrier, runtime?.randomUUID),
    reuseUpload: (projectPath: string, id: string) => request<{ path: string; name: string; id: string } | null>("/attachments", { projectPath, reuse: id }),
    call: async <T>(method: string, args: unknown[] = []) => {
      return request<T>("/rpc", { v: 1, method, args }, rpcDeadline(method, timeoutMs));
    },
    media,
    pullRequestImage: pullRequestImages(url, request, inTurn, runtime?.files, timeoutMs),
    mediaFile: (projectPath: string, path: string) => relayImage(projectPath, path).then((source) => source.uri),
    image: (projectPath: string, path: string): { uri: string; headers?: Record<string, string> } | Promise<{ uri: string }> =>
      relay || lanNow() ? relayImage(projectPath, path) : media(projectPath, path),
    chatMessages: (projectPath: string, chatId: number, options: { before?: number; turns?: number } = {}) =>
      request<ChatPage>(
        `/chat-messages?projectPath=${encodeURIComponent(projectPath)}&chatId=${chatId}` +
          (options.before !== undefined ? `&before=${options.before}` : "") +
          (options.turns !== undefined ? `&turns=${options.turns}` : ""),
      ),
    searchChats: (projectPath: string, query: string) =>
      request<ChatSearchMatch[]>(`/search?projectPath=${encodeURIComponent(projectPath)}&q=${encodeURIComponent(query)}`),
    searchAllChats: (query: string, archived: boolean) =>
      request<ChatSearchResult>(`/search-all?q=${encodeURIComponent(query)}${archived ? "&archived=1" : ""}`).catch(unsupportedOn404),
    message: (projectPath: string, id: number) => request<ChatMessage>(`/message?projectPath=${encodeURIComponent(projectPath)}&id=${id}`),
    snapshot: async (projectPath: string) => phoneSnapshot(await read(projectPath)),
    preview: (projectPath: string) => request<ProjectPreview | Snapshot>("/snapshot?projectPath=" + encodeURIComponent(projectPath) + "&view=chats"),
    /** The Chats of several Projects. With `tags`, one per path, a Project whose list still has its tag answers only `unchanged`. */
    chatLists: (paths: string[], tags: (string | undefined)[] = []) =>
      request<Record<string, ChatListAnswer>>(
        CHAT_LISTS + "paths=" + encodeURIComponent(JSON.stringify(paths)),
        undefined,
        timeoutMs,
        tags.some(Boolean) ? { "X-Milagre-Chat-List-Tags": tags.map((tag) => tag ?? "").join(",") } : {},
      ).catch(unsupportedOn404),
    runs: async (projectPath: string, chats?: readonly number[]) => {
      const epoch = numberedSnapshots.get(numberedKey(url, projectPath))?.epoch;
      const reply = await request<RunsReply>(
        "/runs?projectPath=" +
          encodeURIComponent(projectPath) +
          (chats === undefined ? "" : "&chats=" + encodeURIComponent(JSON.stringify([...new Set(chats)].sort((a, b) => a - b)))),
      );
      return epoch ? { ...reply, epoch } : reply;
    },
    attention: () => request<string[]>("/attention"),
    inbox: () => request<import("@milagre/shared/attention").InboxSnapshot>("/inbox"),
    live: (projectPath: string, options: LiveOptions): Live => {
      if (retired) return { close() {} };
      const path = `/live?projectPath=${encodeURIComponent(projectPath)}`;
      const open = () => {
        const through = carrier();
        return through ? relayLive(path, options, through) : openLive(`${url.replace(/^http/, "ws")}${path}`, auth, options);
      };
      if (!lanView) return open();
      let using = lanNow();
      let inner = open();
      const unsubscribe = lanView.subscribe(() => {
        if (lanNow() === using) return;
        using = lanNow();
        inner.close();
        options.onStatus(false);
        inner = open();
      });
      return {
        close() {
          unsubscribe();
          inner.close();
        },
      };
    },
  };
}
export type Client = ReturnType<typeof createClient>;
