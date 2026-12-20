import { router } from "expo-router";

export function openModelSheet({ busy, ...params }: { chatId: string; hostId: string; model: string; provider: string; on?: string; busy: boolean }) {
  router.push({ pathname: "/model-sheet", params: { ...params, ...(busy ? { busy: "1" } : {}) } });
}
