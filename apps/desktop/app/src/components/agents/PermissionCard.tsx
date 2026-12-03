import { NEGOTIATION_ROUNDS } from "@milagre/shared/limits";
import type { PermissionDecision, PermissionRequest } from "../../model";
import { SETUP_APPROVAL_COPY } from "@milagre/shared/model-copy";
import { advisorLabel, alwaysAllowLabel, approvalKind, commandInTitle } from "@milagre/shared/approval-copy";
import { ToolApproval, ToolApprovalCode } from "./tool-approval";
import type { ToolApprovalParameter } from "./tool-approval";

export function approvalParameters(request: PermissionRequest, { title, plain = false }: { title: string; plain?: boolean }): ToolApprovalParameter[] {
  const parameters: ToolApprovalParameter[] = [];
  const advisor = advisorLabel(request);
  if (advisor) parameters.push({ id: "advisor", label: "Advisor", value: advisor });
  if (request.delegation) {
    parameters.push({ id: "target", label: "To", value: request.delegation.target });
    parameters.push({ id: "message", label: "Message", value: <span className="whitespace-pre-wrap">{request.delegation.message}</span> });
  }
  if (request.setup) {
    parameters.push({ id: "project", label: "Project", value: <span className="font-mono">{request.setup.projectPath}</span> });
    parameters.push({ id: "source", label: "Source", value: request.setup.source });
    parameters.push({ id: "computer", label: "Computer", value: request.setup.computer });
  }
  if (request.command && !commandInTitle(request, title))
    parameters.push({ id: "command", label: "Command", value: <ToolApprovalCode code={request.command} language="bash" plain={plain} /> });
  if (request.cwd) parameters.push({ id: "cwd", label: "Folder", value: <span className="font-mono">{request.cwd}</span> });
  if (request.files?.length)
    parameters.push({
      id: "files",
      label: request.files.length === 1 ? "File" : "Files",
      value: <span className="whitespace-pre-wrap font-mono">{request.files.join("\n")}</span>,
    });
  if (request.diff) parameters.push({ id: "diff", label: "Changes", value: <ToolApprovalCode code={request.diff} language="diff" plain={plain} /> });
  if (request.detail) parameters.push({ id: "detail", label: "Details", value: <ToolApprovalCode code={request.detail} language="json" plain={plain} /> });
  if (request.reason) parameters.push({ id: "reason", label: "Reason", value: request.reason });
  return parameters;
}

export function approvalNote(request: PermissionRequest, waiting: number): string {
  const queued = waiting > 0 ? `${waiting} more ${waiting === 1 ? "request is" : "requests are"} waiting after this one.` : "";
  const negotiation = request.delegation?.negotiation ? `Negotiation, up to ${NEGOTIATION_ROUNDS} rounds.` : "";
  return [request.description, negotiation, queued].filter(Boolean).join(" ");
}

export function PermissionCard({
  request,
  waiting,
  answering,
  onAnswer,
  variant = "card",
  defaultOpen = true,
}: {
  request: PermissionRequest;
  waiting: number;
  answering: PermissionDecision | null;
  onAnswer: (decision: PermissionDecision) => void;
  variant?: "card" | "inline";
  defaultOpen?: boolean;
}) {
  const description = approvalNote(request, waiting);
  return (
    <ToolApproval
      variant={variant}
      tool={approvalKind(request)}
      title={request.title}
      description={description || undefined}
      status={answering === null ? "pending" : answering === "deny" ? "denied" : "approving"}
      defaultOpen={defaultOpen}
      parameters={approvalParameters(request, { title: request.title, plain: variant === "inline" })}
      onApprove={() => onAnswer("allow")}
      onAlwaysAllow={request.allowForChat ? () => onAnswer("allow-for-chat") : undefined}
      alwaysAllowLabel={alwaysAllowLabel(request)}
      onDeny={() => onAnswer("deny")}
      {...(request.kind === "setup" ? { approveLabel: SETUP_APPROVAL_COPY.allow, denyLabel: SETUP_APPROVAL_COPY.deny } : {})}
    />
  );
}
