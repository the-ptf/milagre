import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { reviewCounts, type PrReview, type ReviewFinding } from "@milagre/shared/pr-review";
import type { PullRequestDetail } from "@milagre/shared/pull-request-review";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient } from "./use-orchestrator-client";
import { useOrchestratorBoard } from "./use-orchestrator-board";
import { mentionsUrl, reviewPrompt, reviewingUrls } from "./pull-requests-page";
import { repoOf } from "./pr-review";
import type { Client } from "./client";
import { Mascot } from "./mascot";
import { lineHeight, radius, space, type } from "./design-tokens";
import { useReviewAgent } from "./review-agent";
import { useRpc } from "./use-rpc";
import { useSession } from "./session";
import { PillButton, ErrorNotice, pressStyle, useStyles } from "./ui";
import { useTheme } from "./theme";

/** Angelo's latest review of `url`, read from the computer that ran it while the review agent is on. */
export function usePrAgentReview(client: Client | null | undefined, url: string) {
  const session = useSession();
  const { enabled } = useReviewAgent(session.client);
  const { data, refresh } = useRpc<PrReview>(enabled && url ? (client ?? null) : null, "pr-reviews:read", [url], true);
  const review = data && data.url === url ? data : null;
  return { enabled: !!enabled, review, open: reviewCounts(review).open, refresh };
}

/** Sends the PR to Angelo to review; `available` is false while the Orchestrator is off. */
export function useReviewForMe(pr: PullRequestDetail | null, report: boolean) {
  const home = useOrchestratorClient();
  const { snapshot, store, confirmed } = useOrchestrator(home.client);
  const url = pr?.url ?? "";
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const tasks = useMemo(() => snapshot?.tasks.filter((task) => mentionsUrl(task.prompt, url)) ?? [], [snapshot?.tasks, url]);
  const { items } = useOrchestratorBoard(tasks, home.hostId, confirmed);
  const send = async () => {
    if (!pr || !store) return;
    setSending(true);
    setError("");
    try {
      await store.send(reviewPrompt({ ...pr, repo: repoOf(pr.url) }, { report }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start the review.");
    } finally {
      setSending(false);
    }
  };
  return {
    available: !!snapshot?.settings.enabled && !!store && !!pr,
    name: snapshot?.settings.name || "Angelo",
    color: snapshot?.settings.mascotColor ?? "",
    reviewing: sending || reviewingUrls([url], items).has(url),
    error,
    send,
  };
}

export function ReviewButton({ color, reviewing, onPress }: { color: string; reviewing: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const shape = {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    height: 28,
    borderRadius: radius.full,
    borderCurve: "continuous",
    flexShrink: 0,
  } as const;
  if (reviewing)
    return (
      <View accessible accessibilityLabel="Angelo reviewing" style={[shape, { paddingHorizontal: space.md, backgroundColor: colors.field }]}>
        <ActivityIndicator size="small" color={colors.ink3} />
        <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>Reviewing</Text>
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Review for me"
      accessibilityHint="Sends this pull request to Angelo to review"
      hitSlop={{ top: 8, bottom: 8 }}
      onPress={onPress}
      style={({ pressed }) => [
        shape,
        { paddingLeft: space.xs, paddingRight: space.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
        pressStyle({ pressed }),
      ]}
    >
      <Mascot size={20} color={color || undefined} mood="happy" />
      <Text style={{ color: colors.ink, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>Review for me</Text>
    </Pressable>
  );
}

/** Angelo's findings with Fix in Chat, Dismiss and Restore, under the status card's Angelo row. */
export function FindingsList({ client, review, refresh }: { client: Client; review: PrReview; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const styles = useStyles();
  const { colors } = useTheme();
  async function act(finding: ReviewFinding, action: "fix" | "open" | "dismissed") {
    setError("");
    setBusy(true);
    try {
      if (action === "fix") await client.call("pr-reviews:fix", [{ url: review.url, id: finding.id }]);
      else await client.call("pr-reviews:set-status", [{ url: review.url, ids: [finding.id], status: action }]);
      refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update this finding.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: space.lg }}>
      {!!review.summary && <Text style={styles.muted}>{review.summary}</Text>}
      {review.findings.map((finding) => (
        <View key={finding.id} style={{ gap: space.xs }}>
          <Text style={[styles.caption, { color: finding.severity === "high" ? colors.redInk : colors.ink3 }]}>
            {finding.severity} · {finding.path}
            {finding.line ? `:${finding.line}` : ""}
          </Text>
          <Text style={[styles.label, finding.status === "dismissed" && { color: colors.ink2 }]}>{finding.title}</Text>
          {finding.status === "dismissed" ? (
            <View style={{ flexDirection: "row" }}>
              <PillButton size="small" secondary title="Restore finding" disabled={busy} onPress={() => void act(finding, "open")} />
            </View>
          ) : (
            <>
              {!!finding.body && <Text style={styles.text}>{finding.body}</Text>}
              {!!finding.suggestion && <Text style={styles.muted}>{finding.suggestion}</Text>}
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm, paddingTop: space.xs }}>
                {finding.status === "open" ? (
                  <PillButton size="small" secondary title="Fix in Chat" disabled={busy} onPress={() => void act(finding, "fix")} />
                ) : (
                  <Text style={styles.caption}>Sent for a fix</Text>
                )}
                <PillButton size="small" secondary title="Dismiss" disabled={busy} onPress={() => void act(finding, "dismissed")} />
              </View>
            </>
          )}
        </View>
      ))}
      {!!error && <ErrorNotice message={error} />}
    </View>
  );
}

/** Hands every open finding to a Chat to fix, as each finding's Fix in Chat does. */
export async function fixOpenFindings(client: Client, review: PrReview) {
  for (const finding of review.findings.filter((entry) => entry.status === "open")) await client.call("pr-reviews:fix", [{ url: review.url, id: finding.id }]);
}
