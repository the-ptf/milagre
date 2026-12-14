import { imageLabel, projectMentionLabel, skillLabel, type PromptPart } from "@milagre/shared/prompt-parts";

/**
 * What VoiceOver reads for a sent prompt. The chips are inline Views, which the native text reads as U+FFFC, so the
 * bubble carries this label instead: a skill reads as "skill Tldr", a file as "file App.tsx". Undefined when the
 * prompt has no chips, so plain text keeps reading as itself.
 */
export function promptAccessibilityLabel(parts: readonly PromptPart[], chatTitle: (id: number) => string = () => "Chat"): string | undefined {
  if (parts.every((part) => part.kind === "text")) return undefined;
  const label = parts
    .map((part) => {
      if (part.kind === "skill") return `skill ${skillLabel(part.name)}`;
      if (part.kind === "file") return `file ${part.path.split("/").findLast(Boolean) ?? part.path}`;
      if (part.kind === "chat") return `Chat ${chatTitle(part.id)}`;
      if (part.kind === "computer") return `computer ${part.name}`;
      if (part.kind === "project") return `Project ${projectMentionLabel(part.name)}`;
      if (part.kind === "orchestrator") return "Angelo";
      if (part.kind === "image") return imageLabel(part.index);
      return part.text;
    })
    .join("");
  return label.replace(/\s+/g, " ").trim();
}
