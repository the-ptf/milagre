import { BROWSER_MENTION, PARADISE_MENTION, ORCHESTRATOR_MENTION, PARADISE_NAME, matchesParadiseMention } from "@milagre/shared/prompt-parts";
import type { OrchestratorClient } from "./orchestrator-store";
import { MentionIcon } from "./prompt-chip";
import type { SuggestionItem } from "./prompt-suggestions";
import { useOrchestrator } from "./use-orchestrator";

/** The @ menu's Milagre rows whose name fits the query. */
export function useMilagreMentionItems(
  client: OrchestratorClient | null,
  query: string | undefined,
  inAngelo: boolean,
  onPick: (mention: string) => void,
): SuggestionItem[] {
  const orchestrator = !!useOrchestrator(query === undefined || inAngelo ? null : client).snapshot?.settings.enabled;
  if (query === undefined) return [];
  const fits = (name: string) => name.startsWith(query.toLowerCase());
  return [
    ...(orchestrator && fits("orchestrator")
      ? [
          {
            key: "orchestrator",
            leading: <MentionIcon kind="orchestrator" />,
            title: "Angelo",
            subtitle: "Hand this to Angelo",
            onPress: () => onPick(ORCHESTRATOR_MENTION),
          },
        ]
      : []),
    ...(matchesParadiseMention(query)
      ? [
          {
            key: "paradise",
            leading: <MentionIcon kind="paradise" />,
            title: PARADISE_NAME,
            subtitle: PARADISE_MENTION,
            onPress: () => onPick(PARADISE_MENTION),
          },
        ]
      : []),
    ...(fits("browser")
      ? [
          {
            key: "browser",
            leading: <MentionIcon kind="browser" />,
            title: "Browser",
            subtitle: "Use Milagre's Browser panel",
            onPress: () => onPick(BROWSER_MENTION),
          },
        ]
      : []),
  ];
}
