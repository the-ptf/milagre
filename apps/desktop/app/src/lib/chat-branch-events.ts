export function requestSideQuestion(chatId: string) {
  window.dispatchEvent(new CustomEvent("milagre:side-question", { detail: chatId }));
}

export const AGENT_START_EVENT = "milagre:agent-start";

/** Opens the Agents pill of Chat `chatId` on its New Subchat or Ask an advisor form. */
export function requestAgentStart(chatId: string, kind: "subchat" | "advisor") {
  window.dispatchEvent(new CustomEvent(AGENT_START_EVENT, { detail: { chatId, kind } }));
}
