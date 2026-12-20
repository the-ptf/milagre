/** An agent action waiting on the person, split out of model.ts. */
import type { ModelProvider } from "./model.ts";

export interface PermissionRequest {
  requestId: string;
  kind: "command" | "edit" | "other" | "delegation" | "setup" | "merge";
  setup?: { projectPath: string; source: string; computer: string };
  tool: string;
  title: string;
  description?: string;
  command?: string;
  cwd?: string;
  /** A unified diff (or the new content), capped at 20,000 characters. */
  diff?: string;
  files?: string[];
  detail?: string;
  reason?: string;
  allowForChat: boolean;
  stepId?: string;
  /** On an editing advisor's approval: the advisor that asks (advisorApprovals in chat-activity.mjs). */
  advisor?: { id: string; title: string; provider?: ModelProvider };
  /** On a Delegation's card: where it goes ("Project / branch / Chat"), what it says, and whether it opens a Negotiation. */
  /** `computer`: the paired computer it goes to, for a Delegation to another computer (Always allow covers that computer). */
  delegation?: { target: string; message: string; negotiation: boolean; computer?: string };
}

export type PermissionDecision = "approve-merge" | "allow" | "allow-for-chat" | "deny";
