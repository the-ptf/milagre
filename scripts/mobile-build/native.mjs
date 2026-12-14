import { sign } from "node:crypto";

export const TEAM_ID = "9J2K2AFDLJ";
const ASC_APP_ID = "6818804252";

export const ANDROID_SIGNING_ENV = ["ANDROID_KEYSTORE_PATH", "ANDROID_KEYSTORE_PASSWORD", "ANDROID_KEY_ALIAS", "ANDROID_KEY_PASSWORD"];

export const RELEASE_SIGNING_GRADLE = `
android {
    signingConfigs {
        milagreRelease {
            storeFile file(System.getenv("ANDROID_KEYSTORE_PATH"))
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEY_PASSWORD")
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.milagreRelease
        }
    }
}
`;

export function releaseGradle(gradle, versionCode) {
  const pattern = /^(\s*)versionCode \d+$/m;
  if (!pattern.test(gradle)) throw new Error("android/app/build.gradle has no versionCode line to set; expo prebuild's template changed.");
  return `${gradle.replace(pattern, `$1versionCode ${versionCode}`)}${RELEASE_SIGNING_GRADLE}`;
}

const escapeXml = (value) => String(value).replace(/[<>&]/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[char]);

export function exportOptionsPlist({ teamId = TEAM_ID } = {}) {
  const entries = {
    method: "app-store-connect",
    destination: "export",
    signingStyle: "automatic",
    teamID: teamId,
    uploadSymbols: true,
    manageAppVersionAndBuildNumber: false,
  };
  const body = Object.entries(entries)
    .map(([key, value]) => `  <key>${key}</key>\n  ${typeof value === "boolean" ? `<${value}/>` : `<string>${escapeXml(value)}</string>`}`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n${body}\n</dict>\n</plist>\n`;
}

export function ascToken({ keyId, issuerId, privateKeyPem, now = Date.now() }) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const issuedAt = Math.floor(now / 1000);
  const input = `${encode({ alg: "ES256", kid: keyId, typ: "JWT" })}.${encode({ iss: issuerId, iat: issuedAt, exp: issuedAt + 600, aud: "appstoreconnect-v1" })}`;
  return `${input}.${sign("sha256", Buffer.from(input), { key: privateKeyPem, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

export async function latestBuildNumber({ token, appId = ASC_APP_ID, fetch = globalThis.fetch, maxPages = 20 }) {
  let url = `https://api.appstoreconnect.apple.com/v1/builds?filter[app]=${encodeURIComponent(appId)}&sort=-uploadedDate&limit=200&fields[builds]=version`;
  let highest = 0;
  for (let page = 0; url; page++) {
    if (page === maxPages) throw new Error(`App Store Connect listed more than ${maxPages} pages of builds; pass --build-number.`);
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`App Store Connect build list failed: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
    const body = await response.json();
    for (const build of body.data) {
      const number = Number(build.attributes?.version);
      if (Number.isInteger(number)) highest = Math.max(highest, number);
    }
    url = body.links?.next;
  }
  return highest;
}
