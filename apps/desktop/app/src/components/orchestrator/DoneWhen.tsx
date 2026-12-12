import { useState } from "react";
import { ArrowDown01Icon, Cancel01Icon, CheckListIcon, CommandLineIcon, PlusSignIcon, ViewIcon } from "@hugeicons/core-free-icons";
import { BRIEF_CHECKS_MAX, checkProblem, checksSummary, type OrchestratorCheck, type OrchestratorChecksChange } from "@milagre/shared/orchestrator";
import { changeTaskChecks } from "../../lib/orchestrator-store";
import { Button } from "../primitives/Button";
import { Input } from "../primitives/Field";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { Segmented } from "../primitives/Segmented";

const KINDS = [
  { value: "look", label: "Look", icon: ViewIcon },
  { value: "rule", label: "Rule", icon: CommandLineIcon },
] as const;

function CheckRow({ check, onRemove }: { check: OrchestratorCheck; onRemove: (() => void) | null }) {
  const rule = check.kind === "rule";
  return (
    <li className="group flex items-start gap-2.5 px-3 py-2.5 hover:bg-hover">
      <span className="mt-px flex h-5 w-16 shrink-0 items-center justify-center gap-1 rounded-chip bg-field text-11 font-medium text-ink-2">
        <Icon icon={rule ? CommandLineIcon : ViewIcon} size={12} />
        {rule ? "Rule" : "Look"}
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className={rule ? "font-mono text-12 leading-5 break-all text-ink" : "text-13 leading-5 text-ink"}>{check.text}</span>
        {check.expect && <span className="text-12 text-ink-3">{check.expect}</span>}
      </span>
      {onRemove && (
        <Button
          variant="quiet"
          size={24}
          aria-label={`Remove ${check.text}`}
          className="-my-0.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          onClick={onRemove}
        >
          <Icon icon={Cancel01Icon} size={14} />
        </Button>
      )}
    </li>
  );
}

function AddCheck({ onAdd }: { onAdd: (check: OrchestratorCheck) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [kind, setKind] = useState<OrchestratorCheck["kind"]>("look");
  const add = async () => {
    const draft = text;
    if (!draft.trim()) return;
    if (await onAdd({ kind, text: draft, expect: "" })) setText((current) => (current === draft ? "" : current));
  };
  return (
    <li className="flex items-center gap-2 px-3 py-2">
      <Icon icon={PlusSignIcon} size={14} className="shrink-0 text-ink-3" />
      <Input
        size={28}
        value={text}
        aria-label="Add a check"
        placeholder={kind === "rule" ? "A command that exits 0 when it holds" : "Add a check"}
        className={kind === "rule" ? "font-mono" : ""}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void add();
          }
        }}
      />
      <Segmented label="Kind of check" value={kind} options={KINDS} onChange={setKind} />
    </li>
  );
}

/** The brief's done conditions, folded to one row; open, the owner can remove and add checks until the task starts. */
export function DoneWhen({ checks, taskId, editable }: { checks: OrchestratorCheck[]; taskId: string | null; editable: boolean }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!checks.length && !editable) return null;
  const summary = checksSummary(checks);
  const save = async (change: OrchestratorChecksChange) => {
    if (!taskId) return false;
    const problem = "add" in change ? checkProblem(change.add, checks) : null;
    setError(problem);
    if (problem) return false;
    return changeTaskChecks(taskId, change).then(
      () => true,
      (cause: Error) => (setError(cause.message), false),
    );
  };
  return (
    <div data-done-when className="mt-3 overflow-hidden rounded-card border border-line bg-inset">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="group/fold flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-hover focus-visible:outline-offset-[-2px]"
      >
        <Icon icon={CheckListIcon} size={16} className="shrink-0 text-ink-2" />
        <span className="grid min-w-0 flex-1">
          <span className="truncate text-13 font-medium text-ink">{checks.length ? summary.title : "No checks yet"}</span>
          {summary.detail && <span className="truncate text-12 text-ink-3">{summary.detail}</span>}
        </span>
        <Icon
          icon={ArrowDown01Icon}
          size={16}
          className={`shrink-0 text-ink-3 transition-[color,rotate] duration-slow ease-enter group-hover/fold:text-ink ${open ? "rotate-180" : ""}`}
        />
      </button>
      <div
        data-done-when-body
        inert={!open}
        className="grid transition-[grid-template-rows,opacity] duration-slow ease-enter"
        style={{ gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0 }}
      >
        <div className="min-w-0 overflow-hidden">
          <ul className="divide-y divide-line border-t border-line">
            {checks.map((check) => (
              <CheckRow key={check.text} check={check} onRemove={editable ? () => void save({ remove: check.text }) : null} />
            ))}
            {editable && checks.length < BRIEF_CHECKS_MAX && <AddCheck onAdd={(check) => save({ add: check })} />}
          </ul>
          {editable && (
            <p className="border-t border-line px-3 py-2 text-12 text-ink-3">The agent must show each check passing. You can change them until it starts.</p>
          )}
          <InlineError size={12} className="px-3 pb-2">
            {error}
          </InlineError>
        </div>
      </div>
    </div>
  );
}
