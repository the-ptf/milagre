type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export declare const RELEASES_API: string;
export declare const RELEASES_PAGE: string;
export declare const REPO_API: string;
export declare const RECENT_RELEASES_API: string;
export declare function latestDownload(
  target: string,
  fetchImpl: FetchLike,
  options?: { token?: string; timeoutMs?: number; channel?: string | null },
): Promise<string | null>;
export declare function latestRelease(
  channel: string | null,
  fetchImpl: FetchLike,
  options?: { token?: string; timeoutMs?: number },
): Promise<{ version: string; url: string } | null>;
export declare function repoStars(fetchImpl: FetchLike, options?: { token?: string; timeoutMs?: number }): Promise<number | null>;
export declare function handleRequest(
  request: Request,
  options: { assets: { fetch(request: Request): Promise<Response> }; fetchImpl: FetchLike; token?: string },
): Promise<Response>;
export declare function withRange(request: Request, response: Response): Promise<Response>;
