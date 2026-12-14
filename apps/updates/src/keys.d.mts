export const PLATFORMS: readonly ["ios", "android"];
export type Platform = (typeof PLATFORMS)[number];
/** The only signature algorithm Expo Updates code signing supports, and the one app.json's codeSigningMetadata names. */
export const SIGNING_ALGORITHM: "rsa-v1_5-sha256";
/** A channel, runtime version or update id that is safe inside an R2 key. */
export function validSegment(value: unknown): value is string;
/** Where the latest update (or rollback directive) for a channel, platform and runtime lives. */
export function pointerKey(channel: string, platform: string, runtimeVersion: string): string;
/** Where one published update's signed manifest and its publish details live, kept for republishing. */
export function updateKey(id: string): string;
/** The highest build number registered on either platform, so an Android-only release still numbers past it. */
export const HIGHEST_BUILD_KEY: "builds/highest.json";
/** Where a shipped native build records that it runs this runtime version. Publishing checks it exists. */
export function buildKey(platform: string, runtimeVersion: string): string;
/** Content-addressed: an asset's key is the hex SHA-256 of its bytes, so its URL never changes what it serves. */
export function assetKey(sha256Hex: string): string;
export function assetUrl(baseUrl: string, sha256Hex: string): string;
