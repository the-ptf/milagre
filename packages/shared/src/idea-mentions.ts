import type { OrchestratorMessage, OrchestratorSettings } from "./orchestrator.mjs";
import { spokenAnswer } from "./orchestrator-voice.mjs";

/** An idea said out loud: the message it is, and the words that ask about it. */
export type SpokenIdea = { id: string; line: string };

/** How long a call stays silent before Angelo brings an idea up. */
const QUIET_MS = 4000;

/** The ideas this app already said out loud, on any call or in Glasses mode: each is brought up once. */
const broughtUp = new Set<string>();

const ASKS = {
  en: { opening: "I have an idea.", question: "Want me to do it?" },
  pt: { opening: "Tenho uma ideia.", question: "Quer que eu faça?" },
} as const;

/** The newest idea to say out loud, or null while something else waits on the owner or they turned it off. */
export function ideaToBringUp(
  messages: readonly OrchestratorMessage[],
  settings: Pick<OrchestratorSettings, "ideasVoice" | "callLanguage">,
  waiting: number,
): SpokenIdea | null {
  if (settings.ideasVoice !== true || waiting > 0) return null;
  const message = messages.findLast((entry) => entry.kind === "idea" && entry.idea?.status === "open" && !broughtUp.has(entry.id));
  if (!message) return null;
  const { opening, question } = ASKS[settings.callLanguage === "pt" ? "pt" : "en"];
  return { id: message.id, line: `${opening} ${spokenAnswer(message.text)} ${question}` };
}

/** Claims an idea for one voice to say; false when it was said already. */
export function claimIdea(id: string): boolean {
  if (broughtUp.has(id)) return false;
  broughtUp.add(id);
  return true;
}

/** Gives a claim back when the question never reached the owner, so it can be brought up another time. */
export function releaseIdea(id: string) {
  broughtUp.delete(id);
}

/** Runs `mention` once the call has been quiet for a while, and again later while the caller is busy; returns the cancel. */
export function mentionWhenQuiet(mention: () => "said" | "busy" | null, quietMs = QUIET_MS): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const wait = () => {
    timer = setTimeout(() => {
      if (mention() === "busy") wait();
    }, quietMs);
  };
  wait();
  return () => clearTimeout(timer);
}

/** How long after Angelo asked the next words can still answer it, and how far apart Glasses mode asks. */
const ANSWER_MS = 2 * 60_000;
const APART_MS = 30 * 60_000;

/**
 * The idea Glasses mode asked about last. `start` spaces the asking, heard or not, `ask` opens the question once it
 * played, and `take` gives it to the next thing the wearer says.
 */
export function createIdeaAsk(now: () => number = Date.now) {
  let open: string | null = null;
  let at = Number.NEGATIVE_INFINITY;
  return {
    free: () => now() - at >= APART_MS,
    start() {
      open = null;
      at = now();
    },
    ask(id: string) {
      open = id;
      at = now();
    },
    take() {
      const id = open;
      open = null;
      return now() - at <= ANSWER_MS ? id : null;
    },
  };
}
