export function githubImageSource(
  source: string,
):
  | { kind: "attachment"; url: string }
  | { kind: "repository"; url: string; mime: string; resolve?: { endpoint: string; namespace: string | null; parts: string[] } }
  | null;
/** True when the address always gives the same image: an upload, or a file at a full commit. A branch's file can change. */
export function githubImageFixed(source: string): boolean;
