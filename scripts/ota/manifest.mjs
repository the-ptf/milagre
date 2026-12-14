import { createHash, randomUUID, sign, verify, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assetUrl } from "../../apps/updates/src/keys.mjs";

const HISTORY_LIMIT = 50;

const CONTENT_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
  wav: "audio/wav",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  json: "application/json",
  xml: "application/xml",
  js: "application/javascript",
  hbc: "application/javascript",
};

export const contentTypeFor = (extension) => CONTENT_TYPES[String(extension).replace(/^\./, "").toLowerCase()] ?? "application/octet-stream";

const digest = (algorithm, bytes) => createHash(algorithm).update(bytes);

function describeAsset(bytes, { baseUrl, contentType, fileExtension }) {
  const sha256Hex = digest("sha256", bytes).digest("hex");
  return {
    upload: { sha256Hex, contentType, bytes },
    entry: {
      hash: Buffer.from(sha256Hex, "hex").toString("base64url"),
      key: digest("md5", bytes).digest("hex"),
      contentType,
      ...(fileExtension ? { fileExtension } : {}),
      url: assetUrl(baseUrl, sha256Hex),
    },
  };
}

export function buildManifest({
  distDir,
  platform,
  runtimeVersion,
  baseUrl,
  expoClient,
  id = randomUUID(),
  createdAt = new Date().toISOString(),
  read = readFileSync,
}) {
  const metadata = JSON.parse(read(join(distDir, "metadata.json"), "utf8"));
  const files = metadata.fileMetadata?.[platform];
  if (!files?.bundle) throw new Error(`${join(distDir, "metadata.json")} has no ${platform} bundle; export with --platform ${platform}.`);
  const launch = describeAsset(read(join(distDir, files.bundle)), { baseUrl, contentType: "application/javascript" });
  const assets = (files.assets ?? []).map(({ path, ext }) =>
    describeAsset(read(join(distDir, path)), { baseUrl, contentType: contentTypeFor(ext), fileExtension: `.${String(ext).replace(/^\./, "")}` }),
  );
  const projectId = expoClient?.extra?.eas?.projectId;
  const manifest = {
    id,
    createdAt,
    runtimeVersion,
    launchAsset: launch.entry,
    assets: assets.map((asset) => asset.entry),
    metadata: {},
    extra: { expoClient, ...(projectId ? { eas: { projectId } } : {}) },
  };
  const uploads = new Map([launch, ...assets].map(({ upload }) => [upload.sha256Hex, upload]));
  return { manifest, text: JSON.stringify(manifest), uploads: [...uploads.values()] };
}

export function republishManifest(previousText, { id = randomUUID(), createdAt = new Date().toISOString() } = {}) {
  const manifest = { ...JSON.parse(previousText), id, createdAt };
  return { manifest, text: JSON.stringify(manifest) };
}

const publication = ({ launchAsset, assets, extra }) =>
  JSON.stringify({
    launchAsset: [launchAsset.hash, launchAsset.url],
    assets: assets.map((asset) => `${asset.hash} ${asset.url} ${asset.key} ${asset.contentType}`).sort(),
    extra,
  });

export const sameContent = (a, b) => publication(a) === publication(b);

export const directiveText = (type, parameters) => JSON.stringify(parameters ? { type, parameters } : { type });

export const signText = (text, privateKeyPem) => sign("sha256", Buffer.from(text, "utf8"), privateKeyPem).toString("base64");

export const verifyText = (text, signature, certificatePem) =>
  verify("sha256", Buffer.from(text, "utf8"), new X509Certificate(certificatePem).publicKey, Buffer.from(signature, "base64"));

export function keyMatchesCertificate(privateKeyPem, certificatePem) {
  const probe = `milagre-ota-key-check-${randomUUID()}`;
  return verifyText(probe, signText(probe, privateKeyPem), certificatePem);
}

export function nextPointer(previous, { channel, platform, runtimeVersion, keyId, current, noUpdate, entry }) {
  return {
    version: 1,
    channel,
    platform,
    runtimeVersion,
    keyId,
    current,
    noUpdate,
    history: [entry, ...(previous?.history ?? [])].slice(0, HISTORY_LIMIT),
  };
}
