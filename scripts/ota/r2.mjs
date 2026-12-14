const API = "https://api.cloudflare.com/client/v4";
const ATTEMPTS = 4;

async function failure(response, what) {
  const body = await response.text().catch(() => "");
  let detail = body.slice(0, 300);
  try {
    detail =
      JSON.parse(body)
        .errors?.map((error) => `${error.code} ${error.message}`)
        .join("; ") || detail;
  } catch {}
  return new Error(`Cloudflare R2 ${what} failed: HTTP ${response.status} ${detail}`.trim());
}

export function cloudflareBucket({ accountId, token, bucket, fetch = globalThis.fetch, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  if (!accountId || !token) throw new Error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (Workers R2 Storage Write on the updates bucket).");
  const url = (key) =>
    `${API}/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(bucket)}/objects/${key.split("/").map(encodeURIComponent).join("/")}`;
  const authorization = `Bearer ${token}`;

  async function request(key, init, what) {
    for (let attempt = 1; ; attempt++) {
      let response;
      try {
        response = await fetch(url(key), { ...init, headers: { authorization, ...init.headers } });
      } catch (error) {
        if (attempt >= ATTEMPTS) throw new Error(`Cloudflare R2 ${what} failed: ${error.message}`, { cause: error });
      }
      if (response && (response.ok || response.status === 404 || (response.status < 500 && response.status !== 429) || attempt >= ATTEMPTS)) return response;
      await wait(500 * 2 ** attempt);
    }
  }

  return {
    async getText(key) {
      const response = await request(key, { method: "GET", headers: {} }, `read of ${key}`);
      if (response.status === 404) return null;
      if (!response.ok) throw await failure(response, `read of ${key}`);
      return response.text();
    },
    async put(key, body, contentType) {
      const response = await request(key, { method: "PUT", body, headers: { "content-type": contentType } }, `write of ${key}`);
      if (!response.ok) throw await failure(response, `write of ${key}`);
    },
  };
}
