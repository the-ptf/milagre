import { chatLinkRoute } from "../chat-link-open";

export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    return chatLinkRoute(path) ?? path;
  } catch {
    return path;
  }
}
