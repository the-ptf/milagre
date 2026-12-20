import { useState } from "react";
import { File01Icon } from "@hugeicons/core-free-icons";
import { Button } from "../primitives/Button";
import { Icon } from "../primitives/Icon";

/** What an agent is told, in full, behind a "See the …" button. */
export function PromptDisclosure({ name, text }: { name: string; text: string }) {
  const [full, setFull] = useState(false);
  return (
    <>
      <Button variant="quiet" size={24} aria-expanded={full} data-prompt-disclosure className="mt-2 -ml-2 self-start" onClick={() => setFull((open) => !open)}>
        <Icon icon={File01Icon} size={14} />
        {full ? `Hide the ${name}` : `See the ${name}`}
      </Button>
      {full && (
        <pre className="mt-1 max-h-72 overflow-auto rounded-control bg-inset p-3 font-mono text-12 leading-5 break-words whitespace-pre-wrap text-ink-2">
          {text}
        </pre>
      )}
    </>
  );
}
