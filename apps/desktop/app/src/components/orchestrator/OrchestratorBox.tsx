import type { ComponentProps } from "react";
import { ORCHESTRATOR_MAX_IMAGES, type OrchestratorSendResult } from "@milagre/shared/orchestrator";
import { sendOrchestratorTask, useSentPrompts } from "../../lib/orchestrator-store";
import { QuickPromptBox } from "../QuickPromptBox";

type Props = Omit<ComponentProps<typeof QuickPromptBox<OrchestratorSendResult>>, "submit" | "maxImages" | "label" | "placeholder"> & { placeholder?: string };

const submit = (text: string, images: { id: string; name: string; dataUrl: string }[]) => sendOrchestratorTask(text, images);

export function OrchestratorBox({ placeholder = "Ask for anything, in any Project…", size = "large", ...props }: Props) {
  const history = useSentPrompts();
  return (
    <QuickPromptBox
      {...props}
      angelo={{ history }}
      draftKey="angelo-box"
      size={size}
      submit={submit}
      maxImages={ORCHESTRATOR_MAX_IMAGES}
      label="What should Angelo do?"
      placeholder={placeholder}
    />
  );
}
