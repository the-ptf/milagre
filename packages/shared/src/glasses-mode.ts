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

const YES = new Set(["sim", "confirmo", "confirmar", "pode", "ok", "okay", "yes", "yep", "approve", "allow", "autorizo", "autoriza", "manda", "vai"]);

const NO = new Set(["nao", "negativo", "cancela", "cancelar", "no", "nope", "deny", "recusa", "recusar", "para", "stop"]);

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

export type GlassesLanguage = "en" | "pt";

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

export type GlassesDialogAction = { type: "open"; prompt: GlassesPrompt } | { type: "heard"; text: string } | { type: "cancel" };

export type GlassesDialogEffect =
  | { type: "speak"; line: string }
  | { type: "answer"; text: string }
  | { type: "approve"; decision: PermissionDecision }
  | { type: "deny"; decision: PermissionDecision };

export function glassesDialogReduce(
  state: GlassesDialogState,
  action: GlassesDialogAction,
  language: GlassesLanguage,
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
        effects: [{ type: "speak", line: spokenGlassesConfirmPrompt(language) }],
      };
    return { state, effects: [{ type: "speak", line: spokenGlassesRepeatPrompt(language) }] };
  }
  if (state.step === "confirm") {
    if (isGlassesAffirmative(text)) return { state: { step: "idle" }, effects: [{ type: "approve", decision: state.decision }] };
    if (isGlassesNegative(text)) return { state: { step: "idle" }, effects: [{ type: "deny", decision: "deny" }] };
    return { state, effects: [{ type: "speak", line: spokenGlassesConfirmPrompt(language) }] };
  }
  return { state: { step: "idle" }, effects: [{ type: "answer", text }] };
}

const SPOKEN = {
  en: {
    asks: "asks",
    needsPermission: "needs permission",
    nothingRunning: "Nothing is running right now",
    oneRunning: "One task is running",
    oneRunningDetail: (detail: string) => `One task running: ${detail}`,
    manyRunning: (count: number) => `${count} tasks are running`,
    needsYou: (detail: string) => `Needs you: ${detail}`,
    oneWaiting: "One thing needs you",
    manyWaiting: (count: number) => `${count} things need you`,
    nothingWaiting: "Nothing is waiting on you",
    confirm: "Confirm? Say yes to send or no to cancel.",
    repeat: "I didn't catch that. Say allow or deny.",
    listening: "Go ahead.",
    problems: {
      "not-heard": "I didn't hear anything.",
      "not-understood": "I couldn't make that out.",
      "not-sent": "That didn't reach your computer.",
      "no-answer": "No answer yet. It will be in the chat.",
      "no-microphone": "I can't use the microphone. Open Milagre on your phone, then try again.",
    },
  },
  pt: {
    asks: "pergunta",
    needsPermission: "pede permissão",
    nothingRunning: "Nada está rodando agora",
    oneRunning: "Uma tarefa está rodando",
    oneRunningDetail: (detail: string) => `Uma tarefa rodando: ${detail}`,
    manyRunning: (count: number) => `${count} tarefas estão rodando`,
    needsYou: (detail: string) => `Precisa de você: ${detail}`,
    oneWaiting: "Uma coisa precisa de você",
    manyWaiting: (count: number) => `${count} coisas precisam de você`,
    nothingWaiting: "Nada esperando sua resposta",
    confirm: "Confirma? Diga sim para enviar ou não para cancelar.",
    repeat: "Não entendi. Diga permitir ou negar.",
    listening: "Pode falar.",
    problems: {
      "not-heard": "Não ouvi nada.",
      "not-understood": "Não consegui entender.",
      "not-sent": "Isso não chegou ao seu computador.",
      "no-answer": "Ainda sem resposta. Vai aparecer na conversa.",
      "no-microphone": "Não consigo usar o microfone. Abra o Milagre no celular e tente de novo.",
    },
  },
} as const;

export function spokenGlassesPromptSummary(prompt: GlassesPrompt, language: GlassesLanguage): string {
  const words = SPOKEN[language];
  const title = shortLabel(prompt.title, 48) || "Chat";
  const verb = prompt.kind === "approval" ? words.needsPermission : words.asks;
  return `${title} ${verb}: ${shortLabel(prompt.text, MAX_SPOKEN - title.length - verb.length - 3)}`;
}

export function spokenGlassesStatusSummary(
  {
    running,
    waiting,
    runningDetail,
    waitingDetail,
  }: {
    running: number;
    waiting: number;
    runningDetail?: string | null;
    waitingDetail?: string | null;
  },
  language: GlassesLanguage,
): string {
  const words = SPOKEN[language];
  const parts: string[] = [];
  if (running === 0) parts.push(words.nothingRunning);
  else if (running === 1) parts.push(runningDetail ? words.oneRunningDetail(shortLabel(runningDetail, 120)) : words.oneRunning);
  else parts.push(words.manyRunning(running));
  if (waiting === 1) parts.push(waitingDetail ? words.needsYou(shortLabel(waitingDetail, 100)) : words.oneWaiting);
  else if (waiting > 1) parts.push(words.manyWaiting(waiting));
  else parts.push(words.nothingWaiting);
  return parts.join(". ");
}

export function spokenGlassesConfirmPrompt(language: GlassesLanguage): string {
  return SPOKEN[language].confirm;
}

export function spokenGlassesRepeatPrompt(language: GlassesLanguage): string {
  return SPOKEN[language].repeat;
}

export function spokenGlassesListening(language: GlassesLanguage): string {
  return SPOKEN[language].listening;
}

export type GlassesProblem = "not-heard" | "not-understood" | "not-sent" | "no-answer" | "no-microphone";

export function spokenGlassesProblem(problem: GlassesProblem, language: GlassesLanguage): string {
  return SPOKEN[language].problems[problem];
}

function shortLabel(value: string, max: number): string {
  const withoutControls = [...value].map((ch) => (ch.charCodeAt(0) < 32 ? " " : ch)).join("");
  const trimmed = withoutControls.replace(/\s+/g, " ").trim();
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
