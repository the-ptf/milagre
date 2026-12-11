import { requestOrchestratorPage, useMascotLook } from "../../lib/orchestrator-store";
import { CHIP } from "../PromptChip";
import { Mascot } from "./Mascot";

/** `@Angelo` in a message: Angelo's mascot and name. With `openable`, a click opens Angelo's page. */
export function AngeloChip({ openable = false }: { openable?: boolean }) {
  const look = useMascotLook();
  const className = `${CHIP} border-line-strong bg-hover text-ink`;
  const content = (
    <>
      <Mascot size={14} color={look.color} avatar={look.avatar} still className="self-center" />
      <span className="truncate self-baseline">{look.name}</span>
    </>
  );
  if (!openable)
    return (
      <span data-chip="orchestrator" data-mascot-avatar={look.avatar} className={className}>
        {content}
      </span>
    );
  return (
    <button
      type="button"
      data-chip="orchestrator"
      data-mascot-avatar={look.avatar}
      title={`Open ${look.name}`}
      onClick={(event) => {
        event.stopPropagation();
        requestOrchestratorPage();
      }}
      className={`${className} cursor-pointer`}
    >
      {content}
    </button>
  );
}
