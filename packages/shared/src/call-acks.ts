/** Short words the call says the moment a question stands, while the answer is still being written. */
export const CALL_ACKS = {
  en: ["Okay.", "Hmm.", "Right.", "Let's see."],
  pt: ["Tá.", "Hmm.", "Certo.", "Deixa eu ver."],
} as const;

/** Takes turns through the call language's words, so the same one isn't said twice running. */
export function callAcks(language: "en" | "pt") {
  const words = CALL_ACKS[language];
  let next = 0;
  return {
    words,
    take: () => words[next++ % words.length] ?? words[0],
  };
}
