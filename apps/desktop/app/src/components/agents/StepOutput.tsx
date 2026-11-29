import { useMemo, useState } from "react";
import type { ChatStep } from "../../model";
import { stepSections } from "@milagre/shared/tool-activity";
import { parsePatch } from "@milagre/shared/diff-parse";
import { CodeBlock } from "../markdown/CodeBlock";
import { Button } from "../primitives/Button";
import { StepDiff } from "./StepDiff";

export function StepOutput({ step, detail }: { step: ChatStep; detail?: string }) {
  const [all, setAll] = useState(false);
  const sections = stepSections(step, detail);
  const hunks = useMemo(() => (step.kind === "edit" && sections.output ? parsePatch(sections.output) : []), [step.kind, sections.output]);
  const lines = sections.output.replace(/\n$/, "").split("\n");
  const clipped = !all && lines.length > 40;
  const consoleOutput = step.kind === "shell" || step.kind === "setup";
  const output = clipped ? (consoleOutput ? lines.slice(-40) : lines.slice(0, 40)).join("\n") : sections.output;
  const input = sections.input && sections.input !== step.file ? sections.input : "";
  return (
    <div className="min-w-0">
      {input && <CodeBlock code={input} fence={consoleOutput ? "bash" : step.source ? "json" : "text"} label={sections.inputLabel} />}
      {hunks.length > 0 ? (
        <StepDiff hunks={hunks} path={step.file ?? ""} copyText={sections.output} />
      ) : (
        sections.output && (
          <CodeBlock
            code={output}
            copyCode={sections.output}
            fence={step.kind === "edit" ? "diff" : consoleOutput ? "console" : undefined}
            label={`${sections.outputLabel}${clipped ? ` · ${consoleOutput ? "last" : "first"} 40 of ${lines.length} lines` : ""}`}
          />
        )
      )}
      {clipped && hunks.length === 0 && (
        <Button variant="quiet" size={24} onClick={() => setAll(true)} className="mb-2">
          Show {lines.length - 40} {consoleOutput ? "earlier" : "more"} lines
        </Button>
      )}
    </div>
  );
}
