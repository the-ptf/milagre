import type { PermissionDecision } from "./model.ts";

const MAX_SPOKEN = 160;

export function normalizeGlassesSpeech(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STATUS_PATTERNS = [
  /\bo que (o )?milagre esta fazendo\b/,
  /\bcomo esta (o )?milagre\b/,
  /\bstatus (do |da )?milagre\b/,
  /\bo que esta (rodando|acontecendo)\b/,
  /\bwhat(?:'s| is) (?:milagre |the milagre )?doing\b/,
  /\bwhat(?:'s| is) running\b/,
];

export function isGlassesStatusQuery(text: string): boolean {
  const said = normalizeGlassesSpeech(text);
  return STATUS_PATTERNS.some((pattern) => pattern.test(said));
}

const YES = new Set([
  "sim",
  "confirmo",
  "confirmar",
  "pode",
  "ok",
  "okay",
  "yes",
  "yep",
  "approve",
  "allow",
  "autorizo",
  "autoriza",
  "manda",
  "vai",
]);

const NO = new Set([
  "nao",
  "negativo",
  "cancela",
  "cancelar",
  "no",
  "nope",
  "deny",
  "recusa",
  "recusar",
  "para",
  "stop",
]);

export function isGlassesAffirmative(text: string): boolean {
  const said = normalizeGlassesSpeech(text);
  if (!said) return false;
  const words = said.split(" ");
  return words.some((word) => YES.has(word)) && !words.some((word) => NO.has(word));
}

export function isGlassesNegative(text: string): boolean {
  const said = normalizeGlassesSpeech(text);
  if (!said) return false;
  return said.split(" ").some((word) => NO.has(word));
}

export function parseGlassesApprovalIntent(text: string): PermissionDecision | null {
  const said = normalizeGlassesSpeech(text);
  if (!said) return null;
  if (isGlassesAffirmative(said)) return "allow";
  if (isGlassesNegative(said)) return "deny";
  if (/\b(negar|recusar|cancelar)\b/.test(said)) return "deny";
  if (/\b(permitir|aprovar|autorizar|deixa|libera)\b/.test(said)) return "allow";
  return null;
}

export type GlassesPromptKind = "question" | "approval";

export type GlassesPrompt = {
  key: string;
  kind: GlassesPromptKind;
  title: string;
  text: string;
};

export type GlassesDialogState =
  | { step: "idle" }
  | { step: "answer"; prompt: GlassesPrompt }
  | { step: "confirm"; prompt: GlassesPrompt; decision: PermissionDecision };

export type GlassesDialogAction =
  | { type: "open"; prompt: GlassesPrompt }
  | { type: "heard"; text: string }
  | { type: "cancel" };

export type GlassesDialogEffect =
  | { type: "speak"; line: string }
  | { type: "answer"; text: string }
  | { type: "approve"; decision: PermissionDecision }
  | { type: "deny"; decision: PermissionDecision };

export function glassesDialogReduce(
  state: GlassesDialogState,
  action: GlassesDialogAction,
): { state: GlassesDialogState; effects: GlassesDialogEffect[] } {
  if (action.type === "cancel") return { state: { step: "idle" }, effects: [] };
  if (action.type === "open") return { state: { step: "answer", prompt: action.prompt }, effects: [] };
  if (action.type !== "heard" || state.step === "idle") return { state, effects: [] };
  const text = action.text.trim();
  if (!text) return { state, effects: [] };
  if (state.step === "answer" && state.prompt.kind === "approval") {
    const intent = parseGlassesApprovalIntent(text);
    if (intent === "deny") return { state: { step: "idle" }, effects: [{ type: "deny", decision: "deny" }] };
    if (intent === "allow")
      return {
        state: { step: "confirm", prompt: state.prompt, decision: "allow" },
        effects: [{ type: "speak", line: spokenGlassesConfirmPrompt() }],
      };
    return { state, effects: [{ type: "speak", line: spokenGlassesRepeatPrompt() }] };
  }
  if (state.step === "confirm") {
    if (isGlassesAffirmative(text)) return { state: { step: "idle" }, effects: [{ type: "approve", decision: state.decision }] };
    if (isGlassesNegative(text)) return { state: { step: "idle" }, effects: [{ type: "deny", decision: "deny" }] };
    return { state, effects: [{ type: "speak", line: spokenGlassesConfirmPrompt() }] };
  }
  return { state: { step: "idle" }, effects: [{ type: "answer", text }] };
}

export function spokenGlassesPromptSummary(prompt: GlassesPrompt): string {
  const title = shortLabel(prompt.title, 48) || "Chat";
  if (prompt.kind === "approval") return `${title} pede permissão: ${shortLabel(prompt.text, MAX_SPOKEN - title.length - 20)}`;
  return `${title} pergunta: ${shortLabel(prompt.text, MAX_SPOKEN - title.length - 12)}`;
}

export function spokenGlassesStatusSummary({
  running,
  waiting,
  runningDetail,
  waitingDetail,
}: {
  running: number;
  waiting: number;
  runningDetail?: string | null;
  waitingDetail?: string | null;
}): string {
  const parts: string[] = [];
  if (running === 0) parts.push("Nada está rodando agora");
  else if (running === 1) parts.push(runningDetail ? `Uma tarefa rodando: ${shortLabel(runningDetail, 120)}` : "Uma tarefa está rodando");
  else parts.push(`${running} tarefas estão rodando`);
  if (waiting > 0) parts.push(waiting === 1 ? (waitingDetail ? `Precisa de você: ${shortLabel(waitingDetail, 100)}` : "Uma coisa precisa de você") : `${waiting} coisas precisam de você`);
  else parts.push("Nada esperando sua resposta");
  return parts.join(". ");
}

export function spokenGlassesConfirmPrompt(): string {
  return "Confirma? Diga sim para enviar ou não para cancelar.";
}

export function spokenGlassesRepeatPrompt(): string {
  return "Não entendi. Diga permitir ou negar.";
}

export function spokenGlassesTaskSent(): string {
  return "Enviei para o Milagre.";
}

export function spokenGlassesListening(): string {
  return "Pode falar.";
}

function shortLabel(value: string, max: number): string {
  // oxlint-disable-next-line no-control-regex -- strip controls from spoken summaries.
  const trimmed = value.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

const RECOMMENDED = /\s*\(recommended\)\s*$/i;

export function matchGlassesOption(transcript: string, labels: readonly string[]): string | null {
  const said = normalizeGlassesSpeech(transcript);
  if (!said) return null;
  const options = labels.map((label) => label.replace(RECOMMENDED, "").trim()).filter(Boolean);
  let best: { label: string; score: number } | null = null;
  for (const label of options) {
    const normalized = normalizeGlassesSpeech(label);
    if (!normalized) continue;
    if (said === normalized || said.includes(normalized) || normalized.includes(said)) return label;
    const score = overlapScore(said, normalized);
    if (!best || score > best.score) best = { label, score };
  }
  if (best && best.score >= 0.55) return best.label;
  return null;
}

function overlapScore(a: string, b: string): number {
  const left = new Set(a.split(" ").filter(Boolean));
  const right = new Set(b.split(" ").filter(Boolean));
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / Math.max(left.size, right.size);
}

export function glassesPromptFromNeeds(item: {
  key: string;
  title: string;
  kind: GlassesPromptKind;
  text: string;
}): GlassesPrompt {
  return { key: item.key, kind: item.kind, title: item.title, text: item.text };
}