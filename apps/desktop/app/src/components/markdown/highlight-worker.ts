import type { CodeLanguage } from "../../lib/code-languages";
import { loadLanguage, rawTokens } from "./highlighter";

type Request = { id: number; code: string; language: CodeLanguage };

self.addEventListener("message", async ({ data }: MessageEvent<Request>) => {
  let lines = null;
  try {
    await loadLanguage(data.language);
    lines = rawTokens(data.code, data.language) ?? null;
  } catch {}
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- the worker's own scope, not a window
  self.postMessage({ id: data.id, lines });
});
