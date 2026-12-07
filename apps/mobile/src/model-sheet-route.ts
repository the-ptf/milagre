import { router } from "expo-router";

export function openModelSheet({ chatId, model, provider, on, busy }: { chatId: string; model: string; provider: string; on?: string; busy: boolean }) {
  router.push({ pathname: "/model-sheet", params: { chatId, model, provider, ...(on ? { on } : {}), ...(busy ? { busy: "1" } : {}) } });
}
