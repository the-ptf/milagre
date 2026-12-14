import { PLATFORMS, SIGNING_ALGORITHM, assetKey, pointerKey, validSegment } from "./keys.mjs";

const PROTOCOL_HEADERS = { "expo-protocol-version": "1", "expo-sfv-version": "0", "cache-control": "private, max-age=0" };
const IMMUTABLE = "public, max-age=31536000, immutable";
const encoder = new TextEncoder();

const text = (body, status, headers = {}) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...headers } });

export function parseDictionary(header) {
  const members = {};
  if (!header) return members;
  const pattern = /\s*([a-z*][a-z0-9_\-.*]*)(?:=("(?:[^"\\]|\\.)*"|[^,;\s]+))?(?:;[^,]*)?\s*(?:,|$)/gy;
  for (let match = pattern.exec(header); match && match[0]; match = pattern.exec(header)) {
    const [, key, raw] = match;
    if (raw === undefined) members[key] = true;
    else if (raw.startsWith('"')) members[key] = raw.slice(1, -1).replace(/\\(["\\])/g, "$1");
    else if (raw === "?1" || raw === "?0") members[key] = raw === "?1";
    else if (/^-?\d+$/.test(raw)) members[key] = Number(raw);
    else members[key] = raw;
  }
  return members;
}

const quoted = (value) => `"${String(value).replace(/(["\\])/g, "\\$1")}"`;

export function signatureHeader(signature, keyId) {
  return [`sig=${quoted(signature)}`, ...(keyId ? [`keyid=${quoted(keyId)}`] : []), `alg=${quoted(SIGNING_ALGORITHM)}`].join(", ");
}

const OFFERS = ["multipart/mixed", "application/expo+json", "application/json"];

export function negotiate(accept) {
  if (!accept) return OFFERS[0];
  const ranges = accept.split(",").map((range) => {
    const [type, ...params] = range.trim().toLowerCase().split(";");
    const q = params.map((param) => /^\s*q=([\d.]+)\s*$/.exec(param)).find(Boolean);
    return { type: type.trim(), q: q ? Number(q[1]) : 1 };
  });
  let best = null;
  for (const offer of OFFERS) {
    const specificity = ({ type }) => (type === offer ? 2 : type === `${offer.split("/")[0]}/*` ? 1 : type === "*/*" ? 0 : -1);
    const matching = ranges.filter((range) => specificity(range) >= 0);
    const closest = Math.max(-1, ...matching.map(specificity));
    const q = Math.max(0, ...matching.filter((range) => specificity(range) === closest).map((range) => range.q));
    if (q > 0 && (!best || q > best.q)) best = { offer, q };
  }
  return best?.offer ?? null;
}

export function multipart(parts, boundary) {
  const sections = parts.map(({ name, contentType, body, headers = {} }) => {
    const lines = [
      `content-type: ${contentType}`,
      `content-disposition: form-data; name="${name}"`,
      ...Object.entries(headers).map(([key, value]) => `${key}: ${value}`),
    ];
    return `--${boundary}\r\n${lines.join("\r\n")}\r\n\r\n${body}\r\n`;
  });
  return encoder.encode(`${sections.join("")}--${boundary}--\r\n`);
}

const randomBoundary = () => `milagre-${crypto.randomUUID()}`;

function chooseItem(pointer, currentUpdateId) {
  const { current, noUpdate } = pointer;
  if (current.type !== "update") return { name: "directive", body: current.directive, signature: current.signature };
  if (noUpdate && currentUpdateId && currentUpdateId.toLowerCase() === current.id.toLowerCase())
    return { name: "directive", body: noUpdate.directive, signature: noUpdate.signature, noUpdate: true };
  return { name: "manifest", body: current.manifest, signature: current.signature };
}

async function manifestResponse(request, bucket, defaultChannel, boundary) {
  const headers = request.headers;
  if (headers.get("expo-protocol-version") !== "1") return text("This server speaks Expo Updates protocol version 1 only.", 406);
  const platform = headers.get("expo-platform");
  if (!PLATFORMS.includes(platform)) return text("expo-platform must be ios or android.", 400);
  const runtimeVersion = headers.get("expo-runtime-version");
  if (!validSegment(runtimeVersion)) return text("expo-runtime-version is missing or malformed.", 400);
  const channel = headers.get("expo-channel-name") || defaultChannel;
  if (!validSegment(channel)) return text("expo-channel-name is malformed.", 400);
  const format = negotiate(headers.get("accept"));
  if (!format) return text("Accept multipart/mixed, application/expo+json or application/json.", 406);

  const stored = await bucket.getText(pointerKey(channel, platform, runtimeVersion));
  const pointer = stored ? JSON.parse(stored) : null;
  if (!pointer?.current) return new Response(null, { status: 204, headers: PROTOCOL_HEADERS });
  const item = chooseItem(pointer, headers.get("expo-current-update-id"));

  const expected = headers.get("expo-expect-signature");
  let signature = null;
  if (expected) {
    const { keyid } = parseDictionary(expected);
    if (typeof keyid === "string" && pointer.keyId && keyid !== pointer.keyId)
      return text(`The app expects key ${keyid}, but these updates are signed with key ${pointer.keyId}.`, 400);
    if (!item.signature) {
      if (item.noUpdate) return new Response(null, { status: 204, headers: PROTOCOL_HEADERS });
      return text("The app expects a signed update, but this one was published unsigned.", 409);
    }
    signature = signatureHeader(item.signature, pointer.keyId);
  }

  if (format !== "multipart/mixed") {
    if (item.name !== "manifest") return text("A directive needs a multipart/mixed response.", 406);
    return new Response(item.body, {
      status: 200,
      headers: { ...PROTOCOL_HEADERS, "content-type": `${format}; charset=utf-8`, ...(signature ? { "expo-signature": signature } : {}) },
    });
  }
  const json = "application/json; charset=utf-8";
  const parts = [{ name: item.name, contentType: json, body: item.body, headers: signature ? { "expo-signature": signature } : {} }];
  if (item.name === "manifest") parts.push({ name: "extensions", contentType: json, body: JSON.stringify({ assetRequestHeaders: {} }) });
  return new Response(multipart(parts, boundary), { status: 200, headers: { ...PROTOCOL_HEADERS, "content-type": `multipart/mixed; boundary=${boundary}` } });
}

async function assetResponse(request, bucket, hash) {
  const object = await bucket.getObject(assetKey(hash));
  if (!object) return text("Not found", 404);
  const headers = { "content-type": object.contentType || "application/octet-stream", "cache-control": IMMUTABLE, etag: object.etag };
  if (request.headers.get("if-none-match") === object.etag) return new Response(null, { status: 304, headers });
  return new Response(request.method === "HEAD" ? null : object.body, { status: 200, headers });
}

export async function handleRequest(request, { bucket, defaultChannel, boundary = randomBoundary() }) {
  if (request.method !== "GET" && request.method !== "HEAD") return text("Method not allowed", 405, { allow: "GET, HEAD" });
  const { pathname } = new URL(request.url);
  if (pathname === "/health") return text("ok", 200);
  if (pathname === "/manifest") return manifestResponse(request, bucket, defaultChannel, boundary);
  const asset = /^\/assets\/([0-9a-f]{64})$/.exec(pathname);
  if (asset) return assetResponse(request, bucket, asset[1]);
  return text("Not found", 404);
}
