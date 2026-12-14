export const PLATFORMS = ["ios", "android"];
export const SIGNING_ALGORITHM = "rsa-v1_5-sha256";

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export const validSegment = (value) => typeof value === "string" && SEGMENT.test(value);
const validAssetHash = (value) => typeof value === "string" && SHA256_HEX.test(value);

function segment(name, value) {
  if (!validSegment(value)) throw new Error(`${name} must match ${SEGMENT}, got ${JSON.stringify(value)}`);
  return value;
}

function platform(value) {
  if (!PLATFORMS.includes(value)) throw new Error(`platform must be ios or android, got ${JSON.stringify(value)}`);
  return value;
}

export const pointerKey = (channel, platformName, runtimeVersion) =>
  `channels/${segment("channel", channel)}/${platform(platformName)}/${segment("runtime version", runtimeVersion)}.json`;

export const updateKey = (id) => `updates/${segment("update id", id)}.json`;

export const HIGHEST_BUILD_KEY = "builds/highest.json";

export const buildKey = (platformName, runtimeVersion) => `builds/${platform(platformName)}/${segment("runtime version", runtimeVersion)}.json`;

export function assetKey(sha256Hex) {
  if (!validAssetHash(sha256Hex)) throw new Error(`asset hash must be 64 lowercase hex characters, got ${JSON.stringify(sha256Hex)}`);
  return `assets/${sha256Hex}`;
}

export const assetUrl = (baseUrl, sha256Hex) => `${baseUrl.replace(/\/+$/, "")}/${assetKey(sha256Hex)}`;
