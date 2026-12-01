import type { ComponentProps } from "react";
import { useDraftQuotes, useDraftText, type DraftStore } from "../lib/draft-store";
import { PromptComposer } from "./PromptComposer";
import { QuestionPromptComposer, type ComposerQuestionProps } from "./agents/ComposerQuestion";
import { ProviderSetupBar } from "./composer/ProviderSetupBar";

type DraftProps = Omit<ComponentProps<typeof PromptComposer>, "draft" | "onDraftChange" | "quotes" | "onRemoveQuote" | "header" | "sendReady"> & {
  store: DraftStore;
  question?: ComposerQuestionProps;
  /** Opens Settings › Accounts; without it (a read-only Chat) the prompt says nothing about the provider's sign-in. */
  onOpenAccounts?: () => void;
};

/**
 * PromptComposer with its draft read from a store: the one subscriber to the draft, so a keystroke re-renders the prompt
 * and not ChatComposer around it, nor the App that owns the store. While the agent waits on a question the prompt is
 * its answer instead, and the draft waits in the store until the question is answered or skipped.
 */
export function DraftPromptComposer({ store, question, onOpenAccounts, ...props }: DraftProps) {
  if (question) return <QuestionPromptComposer key={question.request.requestId} question={question} {...props} />;
  return (
    <>
      {onOpenAccounts && (
        <ProviderSetupBar
          provider={props.selectedModel.provider}
          cliStatus={props.cliStatus}
          onOpenAccounts={onOpenAccounts}
          onCheckAgain={props.onModelPickerOpen}
          onInstall={props.onUpdateCli}
          installing={props.updatingCli === props.selectedModel.provider}
        />
      )}
      <StoredPromptComposer store={store} {...props} />
    </>
  );
}

function StoredPromptComposer({ store, ...props }: Omit<DraftProps, "question" | "onOpenAccounts">) {
  const draft = useDraftText(store);
  const quotes = useDraftQuotes(store);
  return (
    <PromptComposer
      {...props}
      draft={draft}
      onDraftChange={store.setText}
      quotes={quotes}
      onRemoveQuote={(id) => store.setQuotes(quotes.filter((quote) => quote.id !== id))}
    />
  );
}
