import { appendNotionPage } from "@milagre/shared/use-notion-pages";
import { NotionPagePicker } from "./NotionPagePicker";
import type { ComponentProps } from "react";
import { useDraftQuotes, useDraftText, type DraftStore } from "../lib/draft-store";
import { PromptComposer } from "./PromptComposer";
import { QuestionPromptComposer, type ComposerQuestionProps } from "./agents/ComposerQuestion";

type DraftProps = Omit<ComponentProps<typeof PromptComposer>, "draft" | "onDraftChange" | "quotes" | "header" | "sendReady"> & {
  store: DraftStore;
  chatScope: { key: string; chatId?: number | string | null };
  question?: ComposerQuestionProps;
};

/**
 * PromptComposer with its draft read from a store: the one subscriber to the draft, so a keystroke re-renders the prompt
 * and not ChatComposer around it, nor the App that owns the store. While the agent waits on a question the prompt is
 * its answer instead, and the draft waits in the store until the question is answered or skipped.
 */
export function DraftPromptComposer({ store, question, chatScope, ...props }: DraftProps) {
  if (question) return <QuestionPromptComposer key={question.request.requestId} question={question} accountScope={chatScope.key} {...props} />;
  return <StoredPromptComposer store={store} chatScope={chatScope} accountScope={chatScope.key} {...props} />;
}

function StoredPromptComposer({ store, chatScope, ...props }: Omit<DraftProps, "question">) {
  const draft = useDraftText(store);
  const quotes = useDraftQuotes(store);
  const { key: scope, chatId: notionChat } = chatScope;
  const chat = typeof notionChat === "number" && notionChat > 0 ? notionChat : null;
  const provider = props.runningProvider ?? props.selectedModel.provider;
  const header = !props.offlineName && (
    <NotionPagePicker
      key={JSON.stringify([scope, chat, provider])}
      scope={scope}
      chat={chat}
      provider={provider}
      pick={(page) => store.setText(appendNotionPage(store.text(), page))}
    />
  );
  return <PromptComposer header={header} {...props} draft={draft} onDraftChange={store.setText} quotes={quotes} />;
}
