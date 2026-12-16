import { d1Database, r2Storage } from "@hot-updater/cloudflare";
import { expo } from "@hot-updater/expo";
import { defineConfig, localSecrets, secret } from "hot-updater";
import { apiKeys, insights, remoteConfig } from "hot-updater/plugins";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const privateKeys = join(homedir(), ".private_keys");
const localEnv = join(privateKeys, "hot-updater.env");
if (existsSync(localEnv)) process.loadEnvFile(localEnv);

const accountId = process.env.HOT_UPDATER_CLOUDFLARE_ACCOUNT_ID!;

export default defineConfig({
  build: expo(),
  storage: r2Storage({
    bucketName: "milagre-updates",
    accountId,
    credentials: {
      accessKeyId: secret("HOT_UPDATER_CLOUDFLARE_R2_ACCESS_KEY_ID"),
      secretAccessKey: secret("HOT_UPDATER_CLOUDFLARE_R2_SECRET_ACCESS_KEY"),
    },
  }),
  database: d1Database({
    databaseId: process.env.HOT_UPDATER_CLOUDFLARE_D1_DATABASE_ID!,
    accountId,
    cloudflareApiToken: secret("HOT_UPDATER_CLOUDFLARE_API_TOKEN"),
  }),
  plugins: [apiKeys(), insights(), remoteConfig()],
  secrets: localSecrets({ path: join(privateKeys, "hot-updater") }),
  signing: secret("bundle-signing-key"),
  updateStrategy: "fingerprint",
});
