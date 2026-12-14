import { handleRequest, type UpdatesBucket } from "./protocol.mjs";

interface Env {
  UPDATES: R2Bucket;
  DEFAULT_CHANNEL: string;
}

function bucket(r2: R2Bucket): UpdatesBucket {
  return {
    getText: async (key) => (await r2.get(key))?.text() ?? null,
    getObject: async (key) => {
      const object = await r2.get(key);
      return object && { body: object.body, contentType: object.httpMetadata?.contentType, etag: object.httpEtag };
    },
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleRequest(request, { bucket: bucket(env.UPDATES), defaultChannel: env.DEFAULT_CHANNEL });
    } catch (error) {
      console.error(error);
      return new Response("Internal error", { status: 500, headers: { "cache-control": "no-store" } });
    }
  },
} satisfies ExportedHandler<Env>;
