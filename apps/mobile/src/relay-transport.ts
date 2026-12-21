import { fromB64url, phoneFinish, phoneHello, phonePairingCode, type Channel, type KeyPair } from "@milagre/shared/relay-crypto";
import {
  createAssembler,
  encodeBinary,
  GCM_CAP,
  GCM_OVERHEAD,
  MAX_RESPONSE,
  readSealedPart,
  SEALED_PART,
  splitBody,
  splitBodyBytes,
  type RelayMessage,
  type RelayRequest,
  type RelayResponsePart,
} from "@milagre/shared/relay-rpc";
import { connectDeviceRoutes, PROBE_TIMEOUT } from "@milagre/shared/route-supervisor";
import { inflateSync } from "fflate";

type RelayEvents = {
  open: unknown;
  message: { data?: unknown };
  error: unknown;
  close: { code?: number };
};
export type RelaySocket = {
  binaryType: string;
  addEventListener<K extends keyof RelayEvents>(type: K, listener: (event: RelayEvents[K]) => void): void;
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
};
export type RelayTimers = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
};
export type RelayResponse = {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
};
type RelayLiveHandle = { close(): void };
export type RelayTransport = {
  /** `signal` aborts when the caller stops waiting; a retiring LAN transport then stops counting the request. */
  request(method: "GET" | "POST", path: string, headers: Record<string, string>, body?: Uint8Array | string, signal?: AbortSignal): Promise<RelayResponse>;
  /** What the connected computer takes from this phone (its accept's caps); empty from a computer that predates them. */
  hostCaps?(): Promise<string[]>;
  live(path: string, onData: (data: string) => void, onStatus: (up: boolean) => void): RelayLiveHandle;
  ready(): Promise<void>;
  close(): void;
};
export type ResumableRelayTransport = RelayTransport & { resume(): Promise<void>; alive(): Promise<boolean> };
export type RelayTransportOptions = {
  relay: string;
  direct?: string[];
  probe?: (endpoint: string, hostId: string) => Promise<boolean>;
  hostId: string;
  key: string;
  token: string;
  identity: KeyPair;
  name?: string | null;
  create?: (url: string) => RelaySocket;
  random?: (n: number) => Uint8Array;
  timers?: RelayTimers;
  jitter?: () => number;
  onLost?: () => void;
  /**
   * The computer holds this phone's first pairing for its owner's Allow: `code` is the six digits it shows beside the
   * request, null once the wait ends either way. With `waitForApproval: false` a held hello fails at once instead.
   */
  onPending?: (code: string | null) => void;
  waitForApproval?: boolean;
  /** Opens a body the computer sealed with AES-256-GCM (nonce, ciphertext, tag). Without it large bodies come through the channel's own cipher. */
  openBody?: (key: Uint8Array, sealed: Uint8Array) => Promise<Uint8Array>;
};

export type RelayErrorCode = "host-offline" | "bad-token" | "host-reset" | "unknown-phone" | "denied" | "expired" | "bad-host" | "lost";
export class RelayTransportError extends Error {
  code: RelayErrorCode;
  /** "unsent" when the request was never written to a socket, so retrying it cannot run it twice. */
  retry?: "unsent";
  constructor(code: RelayErrorCode, message: string) {
    super(message);
    this.name = "RelayTransportError";
    this.code = code;
  }
}
const COPY: Record<RelayErrorCode, string> = {
  "host-offline": "Your computer isn't reachable. Open Milagre on it and check Settings → Phone & sharing.",
  "bad-token": "This phone was paired with an older code. Scan the new one in Settings → Phone & sharing.",
  "host-reset": "This computer was reset. Scan its new pairing code in Settings → Phone & sharing.",
  "unknown-phone": "Pairing is closed on your computer. Open Settings → Phone & sharing on it and scan the code again.",
  denied: "Your computer didn't allow this phone. Pair again to ask once more.",
  expired: "Your computer didn't answer in time. Open Settings → Phone & sharing on it and scan the code again.",
  "bad-host": "This isn't the computer this phone was paired with. Scan the code again in Settings → Phone & sharing.",
  lost: "Connection lost. Reconnect to your computer. Check the Chat before sending again.",
};
const fail = (code: RelayErrorCode) => new RelayTransportError(code, COPY[code]);
const notSent = (error: unknown) =>
  error instanceof RelayTransportError && (error.code === "lost" || error.code === "host-offline")
    ? Object.assign(fail(error.code), { retry: "unsent" as const })
    : error;

const ACCEPT = 0x02,
  REFUSED = 0x04,
  PENDING = 0x05;
const CLOSE_HOST_OFFLINE = 4404;
const BACKOFF = [1000, 2000, 5000, 10000, 30000];
const PING = 20_000;
const SILENCE = 45_000;
const HANDSHAKE = 15_000;
const ALLOW_WAIT = 11 * 60_000;
const REQUEST_TIMEOUT = 30_000;
const RESUME_PING = 150;
const ALIVE_WAIT = 1_500;
const BATCH_CAP = "batch";
const DEFLATE_CAP = "deflate";
const BIN_CAP = "bin";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const defaultTimers: RelayTimers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) };
const nativeSocket = (url: string) => new WebSocket(url) as unknown as RelaySocket;
const platformRandom = (n: number) => {
  if (!globalThis.crypto?.getRandomValues) throw new Error("No source of randomness for the relay handshake.");
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
};

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return null;
}

function refusalCode(refusal: { code?: unknown; reason?: unknown } | null, held: boolean): RelayErrorCode {
  if (refusal?.code === "bad-token") return refusal.reason === "reset" ? "host-reset" : "bad-token";
  if (refusal?.code !== "unknown-phone") return "lost";
  if (refusal.reason === "denied") return "denied";
  if (refusal.reason === "busy") return "lost";
  return refusal.reason === "expired" || held ? "expired" : "unknown-phone";
}

function decodeMessage(channel: Channel, bytes: Uint8Array): RelayMessage {
  const plain = channel.openRaw(bytes);
  if (plain[0] !== 0x01) return JSON.parse(decoder.decode(plain)) as RelayMessage;
  const headerLength = new DataView(plain.buffer, plain.byteOffset, plain.byteLength).getUint32(1);
  const header = JSON.parse(decoder.decode(plain.subarray(5, 5 + headerLength))) as RelayMessage;
  return { ...header, bytes: plain.subarray(5 + headerLength) } as RelayMessage;
}

type Pending = {
  resolve: (response: RelayResponse) => void;
  reject: (error: Error) => void;
  frames: number;
  timeout: unknown;
};
type SealedBody = { part: RelayResponsePart; key: Uint8Array; bytes: Uint8Array; filled: number };
type LiveState = {
  path: string;
  onData: (data: string) => void;
  onStatus: (up: boolean) => void;
  up: boolean;
  closed: boolean;
  failures: number;
  retry: unknown;
  conn: Conn | null;
  id: number;
};
type Conn = {
  socket: RelaySocket;
  channel: Channel;
  caps: string[];
  nextId: number;
  pending: Map<number, Pending>;
  lives: Map<number, LiveState>;
  assembler: ReturnType<typeof createAssembler>;
  /** The reply whose parts are arriving. The computer sends them back to back, so any other frame before the last one means some were lost. */
  sealed: SealedBody | null;
  ping: unknown;
  silence: unknown;
  frames: number;
  checking: boolean;
  pongs: Set<() => void>;
  ended: (() => void) | null;
  end: (error: RelayTransportError, refused?: boolean) => void;
  over: boolean;
};
type DialEnd = (error: RelayTransportError) => void;
type Dial = { promise: Promise<Conn>; cancel: () => void };
type TrackEnd = (end: DialEnd, active: boolean) => void;

async function probeEndpoint(endpoint: string, hostId: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT);
  try {
    const response = await fetch(`${endpoint.replace(/^ws:/, "http:")}/v1/hello`, { signal: controller.signal, redirect: "error" });
    if (!response.ok) return false;
    const hello = await response.json();
    return hello.v === 1 && hello.hostId === hostId;
  } finally {
    clearTimeout(timer);
  }
}

async function requestOn(
  connecting: Promise<Conn>,
  method: "GET" | "POST",
  path: string,
  headers: Record<string, string>,
  body: Uint8Array | string | undefined,
  timers: RelayTimers,
): Promise<RelayResponse> {
  const bytes = body === undefined ? new Uint8Array() : typeof body === "string" ? encoder.encode(body) : body;
  const c = await connecting.catch((error: unknown) => Promise.reject(notSent(error)));
  return new Promise<RelayResponse>((resolve, reject) => {
    if (c.over) return reject(notSent(fail("lost")));
    const id = c.nextId++;
    const pending: Pending = { resolve, reject, frames: c.frames, timeout: undefined };
    pending.timeout = timers.setTimeout(() => {
      if (c.frames === pending.frames) c.end(fail("lost"));
      else pending.timeout = undefined;
    }, REQUEST_TIMEOUT);
    c.pending.set(id, pending);
    if (c.caps.includes(BIN_CAP)) {
      const parts = splitBodyBytes(bytes);
      parts.forEach((part, index) => send(c, encodeBinary({ t: "req", id, method, path, headers, more: index < parts.length - 1 }, part)));
      return;
    }
    const chunks = splitBody(bytes);
    chunks.forEach((chunk, index) => {
      const part: RelayRequest = { t: "req", id, method, path, headers, chunk, more: index < chunks.length - 1 };
      send(c, part);
    });
  });
}

type OpenHooks = {
  options: RelayTransportOptions;
  timers: RelayTimers;
  closing(): boolean;
  refuse(error: RelayTransportError): void;
  teardown(c: Conn, error: RelayTransportError): void;
  heard(c: Conn): void;
  dispatch(c: Conn, message: RelayMessage): void;
  sealedPart(c: Conn, frame: Uint8Array): void;
};

function openRelayAt(endpoint: string, track: TrackEnd, hooks: OpenHooks): Promise<Conn> {
  const { options, timers } = hooks;
  return new Promise<Conn>((resolve, reject) => {
    let socket: RelaySocket;
    let hello: ReturnType<typeof phoneHello>;
    const host = fromB64url(options.key);
    try {
      socket = (options.create ?? nativeSocket)(`${endpoint.replace(/\/+$/, "")}/v1/phone?id=${encodeURIComponent(options.hostId)}`);
      socket.binaryType = "arraybuffer";
      hello = phoneHello({
        phone: options.identity,
        host,
        token: options.token,
        random: options.random ?? platformRandom,
        name: options.name ?? undefined,
        caps: [BATCH_CAP, DEFLATE_CAP, BIN_CAP, ...(options.openBody ? [GCM_CAP] : [])],
      });
    } catch {
      return reject(fail("lost"));
    }
    let c: Conn | null = null;
    let over = false;
    let handshake: unknown;
    let allowDeadline: unknown;
    let code: string | null = null;
    const settlePending = () => {
      timers.clearTimeout(allowDeadline);
      if (code === null) return;
      code = null;
      try {
        options.onPending?.(null);
      } catch {}
    };
    const holding = () => {
      timers.clearTimeout(handshake);
      handshake = timers.setTimeout(() => end(fail("lost")), SILENCE);
      if (code !== null) return;
      try {
        code = phonePairingCode({ phone: options.identity, host });
      } catch {
        return end(fail("lost"));
      }
      allowDeadline = timers.setTimeout(() => end(fail("expired"), true), ALLOW_WAIT);
      try {
        options.onPending?.(code);
      } catch {}
    };
    const end = (error: RelayTransportError, refusal = false) => {
      if (over) return;
      over = true;
      timers.clearTimeout(handshake);
      settlePending();
      track(end, false);
      try {
        socket.close();
      } catch {}
      if (refusal) hooks.refuse(error);
      if (c) {
        c.over = true;
        if (!hooks.closing() && !c.checking) {
          try {
            options.onLost?.();
          } catch {}
        }
        hooks.teardown(c, error);
        c.pongs.clear();
        const ended = c.ended;
        c.ended = null;
        ended?.();
      } else reject(error);
    };
    track(end, true);
    handshake = timers.setTimeout(() => end(fail("lost")), HANDSHAKE);
    socket.addEventListener("open", () => {
      if (!over) {
        try {
          socket.send(hello.message);
        } catch {
          end(fail("lost"));
        }
      }
    });
    socket.addEventListener("error", () => {});
    socket.addEventListener("close", (event) => end(fail(event?.code === CLOSE_HOST_OFFLINE ? "host-offline" : "lost")));
    socket.addEventListener("message", (event) => {
      if (over) return;
      const bytes = toBytes(event.data);
      if (!bytes || !bytes.length) return end(fail("lost"));
      if (c) {
        c.frames++;
        hooks.heard(c);
        try {
          if (bytes[0] === SEALED_PART) hooks.sealedPart(c, bytes);
          else if (c.sealed) end(fail("lost"));
          else hooks.dispatch(c, decodeMessage(c.channel, bytes));
        } catch {
          end(fail("lost"));
        }
        return;
      }
      if (bytes[0] === PENDING) return options.waitForApproval === false ? end(fail("unknown-phone"), true) : holding();
      timers.clearTimeout(handshake);
      if (bytes[0] === REFUSED) {
        let refusal: { code?: unknown; reason?: unknown } | null = null;
        try {
          refusal = JSON.parse(decoder.decode(bytes.subarray(1)));
        } catch {}
        const reason = refusalCode(refusal, code !== null);
        const final = reason !== "lost";
        return end(fail(reason), final);
      }
      if (bytes[0] !== ACCEPT) return end(fail("lost"));
      settlePending();
      let channel: ReturnType<typeof phoneFinish>;
      try {
        channel = phoneFinish({ ephemeral: hello.ephemeral, phone: options.identity, host, reply: bytes });
      } catch {
        return end(fail("bad-host"), true);
      }
      const next: Conn = {
        socket,
        channel,
        caps: channel.caps,
        nextId: 1,
        pending: new Map(),
        lives: new Map(),
        assembler: createAssembler(),
        sealed: null,
        ping: undefined,
        silence: undefined,
        frames: 0,
        checking: false,
        pongs: new Set(),
        ended: null,
        end,
        over: false,
      };
      c = next;
      hooks.heard(next);
      const tick = () => {
        if (next.over) return;
        try {
          next.socket.send(next.channel.seal({ t: "ping" }));
        } catch {
          return next.end(fail("lost"));
        }
        next.ping = timers.setTimeout(tick, PING);
      };
      next.ping = timers.setTimeout(tick, PING);
      resolve(next);
    });
  });
}

function sealedBody(part: RelayResponsePart, { key, size }: { key: string; size: number }): SealedBody {
  if (!Number.isSafeInteger(size) || size <= GCM_OVERHEAD || size > MAX_RESPONSE + GCM_OVERHEAD) throw new Error("Not a sealed body");
  return { part, key: fromB64url(key), bytes: new Uint8Array(size), filled: 0 };
}

function answer(c: Conn, id: number, { status, headers, body, z }: RelayResponse & { z?: 1 }, timers: RelayTimers) {
  const request = c.pending.get(id);
  if (!request) return;
  c.pending.delete(id);
  timers.clearTimeout(request.timeout);
  try {
    request.resolve({ status, headers, body: z ? inflateSync(body) : body });
  } catch (error) {
    request.reject(error as Error);
  }
}

function takeSealedPart(c: Conn, frame: Uint8Array, openBody: RelayTransportOptions["openBody"], timers: RelayTimers) {
  const { id, bytes } = readSealedPart(frame);
  const sealed = c.sealed;
  if (sealed?.part.id !== id || !openBody) return;
  sealed.bytes.set(bytes, sealed.filled);
  sealed.filled += bytes.length;
  if (sealed.filled < sealed.bytes.length) return;
  c.sealed = null;
  openBody(sealed.key, sealed.bytes).then(
    (body) => answer(c, id, { ...sealed.part, body }, timers),
    () => c.end(fail("lost")),
  );
}

function answersPing(c: Conn | null, timers: RelayTimers): Promise<boolean> {
  if (!c || c.over) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    let timer: unknown;
    const answered = (yes: boolean) => {
      timers.clearTimeout(timer);
      c.pongs.delete(heard);
      resolve(yes);
    };
    const heard = () => answered(true);
    timer = timers.setTimeout(() => answered(false), ALIVE_WAIT);
    c.pongs.add(heard);
    send(c, { t: "ping" });
  });
}

/**
 * A LAN transport the route supervisor can retire: once asked, it closes when every request under way has its answer or
 * its caller stopped waiting, and then calls `closed`.
 */
export function closingWhenIdle<T extends RelayTransport>(transport: T): T & { closeWhenIdle(closed?: () => void): void } {
  let busy = 0;
  let retiring: (() => void) | null = null;
  const close = () => {
    const closed = retiring;
    retiring = null;
    transport.close();
    closed?.();
  };
  return {
    ...transport,
    request(method, path, headers, body, signal) {
      busy += 1;
      let counted = true;
      const settled = () => {
        if (!counted) return;
        counted = false;
        signal?.removeEventListener("abort", settled);
        busy -= 1;
        if (retiring && busy === 0) close();
      };
      signal?.addEventListener("abort", settled, { once: true });
      const answer = transport.request(method, path, headers, body, signal);
      answer.then(settled, settled);
      return answer;
    },
    closeWhenIdle(closed = () => {}) {
      retiring = closed;
      if (busy === 0) close();
    },
    close,
  };
}

function checkResume(current: Conn, timers: RelayTimers, dial: () => Dial, adopt: (c: Conn) => void, reportLost: () => void): Promise<Conn> {
  return new Promise<Conn>((resolve, reject) => {
    let settled = false;
    let timer: unknown;
    let replacement: Dial | null = null;
    const answered = () => {
      if (settled || current.over) return;
      settled = true;
      detach();
      current.checking = false;
      replacement?.cancel();
      resolve(current);
    };
    const detach = () => {
      timers.clearTimeout(timer);
      current.pongs.delete(answered);
      current.ended = null;
    };
    const replacementFailed = (error: unknown) => {
      if (settled) return;
      settled = true;
      detach();
      current.end(error instanceof RelayTransportError ? error : fail("lost"));
      current.checking = false;
      reportLost();
      reject(error);
    };
    const replacementReady = (next: Conn) => {
      if (settled) return void next.end(fail("lost"));
      if (next.over) return replacementFailed(fail("lost"));
      settled = true;
      detach();
      adopt(next);
      current.end(fail("lost"));
      current.checking = false;
      resolve(next);
    };
    const startReplacement = () => {
      if (settled || replacement) return;
      timers.clearTimeout(timer);
      replacement = dial();
      replacement.promise.then(replacementReady, replacementFailed);
    };
    current.checking = true;
    current.pongs.add(answered);
    current.ended = startReplacement;
    timer = timers.setTimeout(startReplacement, RESUME_PING);
    try {
      current.socket.send(current.channel.seal({ t: "ping" }));
    } catch {
      current.end(fail("lost"));
    }
  });
}

function send(c: Conn, message: RelayMessage | Uint8Array) {
  if (c.over) return;
  try {
    c.socket.send(message instanceof Uint8Array ? c.channel.sealEncoded(message) : c.channel.seal(message));
  } catch {
    c.end(fail("lost"));
  }
}

export function createRelayTransport(options: RelayTransportOptions): ResumableRelayTransport {
  const { relay, hostId, timers = defaultTimers, jitter = Math.random } = options;
  const lives = new Set<LiveState>();
  const cancellations = new Set<() => void>();
  let conn: Conn | null = null;
  let connecting: Promise<Conn> | null = null;
  let resuming: Promise<Conn> | null = null;
  let refused: RelayTransportError | null = null;
  let closing = false;
  let generation = 0;
  let lastDirect: string | undefined;

  async function open(stopped: () => boolean, track: TrackEnd): Promise<Conn> {
    if (!options.direct?.length) return openAt(relay, track);
    const mine = generation;
    const cancelled = () => stopped() || mine !== generation;
    const result = await connectDeviceRoutes({
      primary: relay,
      direct: lastDirect && options.direct.includes(lastDirect) ? [lastDirect, ...options.direct] : options.direct,
      probe: (endpoint) => (options.probe ?? probeEndpoint)(endpoint, hostId),
      connect: (endpoint) => openAt(endpoint, track),
      stopped: cancelled,
      final: () => refused !== null,
    });
    if (mine === generation && !cancelled()) lastDirect = options.direct.includes(result.endpoint) ? result.endpoint : undefined;
    return result.connection;
  }

  function dial(): Dial {
    const ends = new Set<DialEnd>();
    let cancelled = false;
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      for (const end of ends) end(fail("lost"));
    };
    const track: TrackEnd = (end, active) => {
      if (!active) return void ends.delete(end);
      ends.add(end);
      if (cancelled) end(fail("lost"));
    };
    const promise = open(() => cancelled, track).then((c) => {
      if (!cancelled) return c;
      c.end(fail("lost"));
      throw new Error("Connection cancelled");
    });
    cancellations.add(cancel);
    const clear = () => cancellations.delete(cancel);
    promise.then(clear, clear);
    return { promise, cancel };
  }

  function teardown(c: Conn, error: RelayTransportError) {
    if (conn === c) conn = null;
    timers.clearTimeout(c.ping);
    timers.clearTimeout(c.silence);
    const pending = [...c.pending.values()];
    c.pending.clear();
    c.sealed = null;
    for (const live of Array.from(c.lives.values())) down(live, c, true);
    for (const request of pending) {
      timers.clearTimeout(request.timeout);
      request.reject(error);
    }
  }

  const heard = (c: Conn) => {
    timers.clearTimeout(c.silence);
    c.silence = timers.setTimeout(() => c.end(fail("lost")), SILENCE);
  };

  function dispatch(c: Conn, message: RelayMessage) {
    switch (message?.t) {
      case "res": {
        const request = c.pending.get(message.id);
        if (!request) return;
        if (message.sealed) return void (c.sealed = sealedBody(message, message.sealed));
        try {
          const done = c.assembler.add(message);
          if (done.done) answer(c, message.id, done, timers);
        } catch (error) {
          c.pending.delete(message.id);
          timers.clearTimeout(request.timeout);
          request.reject(error as Error);
        }
        return;
      }
      case "live": {
        const live = c.lives.get(message.id);
        if (!live || typeof message.data !== "string") return;
        live.failures = 0;
        live.onData(message.data);
        return;
      }
      case "live-close": {
        const live = c.lives.get(message.id);
        if (live) down(live, c, false);
        return;
      }
      case "ping":
        send(c, { t: "pong" });
        return;
      case "pong":
        for (const heard of c.pongs) heard();
        return;
      case "batch": {
        const items: unknown = message.items;
        if (Array.isArray(items)) for (const item of items) dispatch(c, item as RelayMessage);
        return;
      }
      default:
        return;
    }
  }

  function openAt(endpoint: string, track: TrackEnd): Promise<Conn> {
    return openRelayAt(endpoint, track, {
      options,
      timers,
      teardown,
      heard,
      dispatch,
      sealedPart: (c, frame) => takeSealedPart(c, frame, options.openBody, timers),
      closing: () => closing,
      refuse: (error) => {
        refused = error;
      },
    });
  }

  function connect(): Promise<Conn> {
    if (resuming) return resuming;
    if (refused) return Promise.reject(refused);
    if (conn) return Promise.resolve(conn);
    if (!connecting) {
      const dialing = dial();
      const attempt = dialing.promise.then((c) => {
        conn = c;
        return c;
      });
      connecting = attempt;
      const clear = () => {
        if (connecting === attempt) connecting = null;
      };
      attempt.then(clear, clear);
    }
    return connecting;
  }

  function resumeConnection(): Promise<Conn> {
    if (resuming) return resuming;
    const current = conn;
    const mine = generation;
    const attempt = current
      ? checkResume(
          current,
          timers,
          dial,
          (next) => {
            conn = next;
          },
          () => {
            if (mine !== generation || closing) return;
            try {
              options.onLost?.();
            } catch {}
          },
        )
      : connect();
    resuming = attempt;
    const clear = () => {
      if (resuming === attempt) resuming = null;
    };
    attempt.then(clear, clear);
    return attempt;
  }

  function subscribe(live: LiveState) {
    live.retry = undefined;
    if (live.closed) return;
    connect().then(
      (c) => {
        if (live.closed) return;
        if (c.over) return retryLater(live);
        live.id = c.nextId++;
        live.conn = c;
        c.lives.set(live.id, live);
        live.up = true;
        live.onStatus(true);
        send(c, { t: "live-open", id: live.id, path: live.path });
      },
      () => retryLater(live),
    );
  }

  function retryLater(live: LiveState) {
    if (live.closed || refused) return;
    const wait = (BACKOFF[Math.min(live.failures, BACKOFF.length - 1)] ?? 30000) * (0.8 + 0.4 * jitter());
    live.failures++;
    live.retry = timers.setTimeout(() => subscribe(live), wait);
  }

  function down(live: LiveState, c: Conn, socketLost: boolean) {
    c.lives.delete(live.id);
    live.conn = null;
    if (live.up && socketLost) live.failures = 0;
    if (live.up) {
      live.up = false;
      live.onStatus(false);
    }
    retryLater(live);
  }

  function request(method: "GET" | "POST", path: string, headers: Record<string, string>, body?: Uint8Array | string): Promise<RelayResponse> {
    return requestOn(connect(), method, path, headers, body, timers);
  }

  return {
    request,
    hostCaps: () => connect().then((c) => c.caps),
    ready: () => connect().then(() => undefined),
    resume: () => resumeConnection().then(() => undefined),
    alive: () => answersPing(conn, timers),
    live(path, onData, onStatus) {
      const live: LiveState = { path, onData, onStatus, up: false, closed: false, failures: 0, retry: undefined, conn: null, id: 0 };
      lives.add(live);
      subscribe(live);
      return {
        close() {
          if (live.closed) return;
          live.closed = true;
          lives.delete(live);
          timers.clearTimeout(live.retry);
          const c = live.conn;
          if (c) {
            c.lives.delete(live.id);
            live.conn = null;
            send(c, { t: "live-close", id: live.id });
          }
        },
      };
    },
    close() {
      generation++;
      closing = true;
      try {
        for (const live of lives) {
          live.closed = true;
          timers.clearTimeout(live.retry);
        }
        lives.clear();
        refused = null;
        const current = conn;
        conn = null;
        connecting = null;
        resuming = null;
        for (const cancel of cancellations) cancel();
        current?.end(fail("lost"));
      } finally {
        closing = false;
      }
    },
  };
}
