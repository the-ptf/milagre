import { DurableObject } from "cloudflare:workers";
import { d1Database, r2Storage } from "@hot-updater/cloudflare/worker";
import { createHotUpdater } from "@hot-updater/server";
import { apiKeys, insights, remoteConfig } from "@hot-updater/server/plugins";
import { accessCheck } from "./access.ts";
import { github } from "./github.ts";
import { loadStore } from "./load.ts";
import { consoleService } from "./service.ts";
import { updates } from "./updates.ts";

interface Env {
  ASSETS: Fetcher;
  BUNDLES: R2Bucket;
  CONSOLE: DurableObjectNamespace;
  UPDATES: D1Database;
  ACCESS_AUDIENCE: string;
  ACCESS_ISSUER: string;
  ALLOW_LOCALHOST?: string;
  GITHUB_REPOSITORY: string;
  GITHUB_TOKEN: string;
  LOAD_CLIENT_ID: string;
  LOAD_CLIENT_SECRET?: string;
  PUBLIC_ORIGIN: string;
}

const isLocal = (request: Request, env: Env) => env.ALLOW_LOCALHOST === "true" && new URL(request.url).hostname === "localhost";

const updateCore = (env: Env) =>
  createHotUpdater({
    database: d1Database(env.UPDATES),
    plugins: [insights(), apiKeys(), remoteConfig()],
    storage: r2Storage({ bucket: env.BUNDLES, bucketName: "milagre-updates" }),
  }).core;

export class Console extends DurableObject<Env> {
  private readonly answer: (request: Request) => Promise<Response>;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    const check = accessCheck({ issuer: env.ACCESS_ISSUER, audience: env.ACCESS_AUDIENCE, loadClientId: env.LOAD_CLIENT_ID });
    this.answer = consoleService({
      origin: env.PUBLIC_ORIGIN,
      repository: env.GITHUB_REPOSITORY,
      loadToken: env.LOAD_CLIENT_SECRET ? { clientId: env.LOAD_CLIENT_ID, clientSecret: env.LOAD_CLIENT_SECRET } : null,
      identify: async (request) => (isLocal(request, env) ? { kind: "person" } : check(request)),
      github: github(env.GITHUB_REPOSITORY, env.GITHUB_TOKEN),
      load: loadStore({ run: (query, ...values) => state.storage.sql.exec<Record<string, string | number | null>>(query, ...values).toArray() }),
      updates: () => updates(updateCore(env)),
      page: (request) => env.ASSETS.fetch(request),
    });
  }

  override fetch(request: Request) {
    return this.answer(request);
  }
}

export default {
  fetch: (request: Request, env: Env) => env.CONSOLE.get(env.CONSOLE.idFromName("console")).fetch(request),
};
