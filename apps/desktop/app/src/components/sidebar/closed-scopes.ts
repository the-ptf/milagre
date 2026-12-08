export const CLOSED_SCOPES_KEY = "milagre.sidebarClosedScopes";
export function readClosedScopes(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(CLOSED_SCOPES_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}
