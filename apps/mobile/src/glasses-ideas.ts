import { isGlassesStatusQuery } from "@milagre/shared/glasses-mode";
import { claimIdea, createIdeaAsk, releaseIdea, type SpokenIdea } from "@milagre/shared/idea-mentions";

/**
 * Angelo's ideas in Glasses mode. A question counts as asked only once all of it played with no board prompt in the way;
 * the next thing the wearer says within a couple of minutes, whatever it is, then uses it up.
 */
export function createGlassesIdeas(now?: () => number) {
  const asked = createIdeaAsk(now);
  return {
    async announce(idea: SpokenIdea, { idle, chime, speak }: { idle: () => boolean; chime: () => Promise<void>; speak: (line: string) => Promise<boolean> }) {
      if (!idle() || !asked.free() || !claimIdea(idea.id)) return;
      asked.start();
      const played = await chime()
        .then(() => speak(idea.line))
        .catch(() => false);
      if (played && idle()) asked.ask(idea.id);
      else releaseIdea(idea.id);
    },
    /** What to say back to the wearer: the board's status, or Angelo's answer to words sent with the idea they may answer. */
    heard(text: string, { status, send }: { status: () => string; send: (idea: string | null) => Promise<string> }) {
      const idea = asked.take();
      return isGlassesStatusQuery(text) ? status() : send(idea);
    },
    /** Something else was asked since: the next words answer that. */
    forget() {
      asked.take();
    },
  };
}
