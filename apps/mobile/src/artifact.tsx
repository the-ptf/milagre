import { commentActivity } from "./comment-activity";
import { useWebViewRevival } from "./webview-revival";
import { HtmlReply } from "./html-reply";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DomWebView, type DomWebViewRef } from "@expo/dom-webview";
import { ArrowRight01Icon, Cancel01Icon, CheckmarkCircle02Icon, File01Icon, PaintBoardIcon } from "./icon-data";
import {
  artifactShell,
  artifactTab,
  designFeedbackText,
  newCommentId,
  onArtifactTab,
  artifactDownload,
  sentNumbers,
  type Artifact,
  type ArtifactComment,
  type HtmlArtifact,
  type DesignFeedback,
  type PagePin,
  resolutionNotes,
} from "@milagre/shared/artifact";
import type { ArtifactRef } from "@milagre/shared/model";
import type { ArtifactStep } from "@milagre/shared/reply-parts";
import { usePanelTabs, type DesignsTab } from "./panel-tabs";
import { File, Paths } from "expo-file-system";
import { useSession } from "./session";
import { useArtifactCatalog } from "./use-design-catalog";
import { Icon } from "./icons";
import { over } from "@milagre/shared/themes";
import { lineHeight, radius, space, type } from "./design-tokens";
import { DISABLED_OPACITY } from "./primitives/press-style";
import { ErrorNotice, PillButton, SheetHeader, tap, useStyles } from "./ui";
import { useTheme } from "./theme";
import { PELE_SCRIPT } from "./pele-script";
import { useShareAvailable } from "./use-share-available";
import { ArtifactPageTitle, artifactPageMenu, useChatDesigns } from "./artifact-page-menu";
import { useDesignLibrary } from "./design-library";
import { artifactPageActions } from "./artifact-page-actions";
import { readArtifactEvent, rememberPage, rememberedTab } from "./artifact-pages";
import { pageWithFiles, usePageFiles } from "./artifact-files";
import { useCommentDrafts, type DraftNote } from "./comment-drafts";
import { CommentLayer } from "./comment-layer";
import type { PillAnchor } from "./comment-pill";
import { ViewerToolbar, useViewerChrome } from "./viewer-toolbar";
import { useCommentThreads } from "./comment-threads";
import { CommentNumber } from "./feedback-comment-number";
import { useVisibleRunChatKeys } from "./visible-run-chats";
import { DesignPreview, useDesignDocument } from "./design-preview";
import { pageFileName } from "./page-file-name";

let feedbackRequestId = 0;

export function DesignFeedbackCard({
  feedback,
  chatId,
  moved = 0,
  renderImages,
}: {
  feedback: DesignFeedback;
  chatId?: string;
  moved?: number;
  renderImages?: (numbers: number[]) => ReactNode;
}) {
  const { colors } = useTheme();
  const { client } = useSession();
  const openTab = usePanelTabs();
  const picks = [feedback.choice, feedback.unchoice].flatMap((ref) => (ref ? [ref] : []));
  const format = useArtifactCatalog(client, chatId, [...picks, ...feedback.comments.map((comment) => comment.design)]);
  const choice = feedback.choice && format(feedback.choice) ? feedback.choice : null;
  const unchoice = feedback.unchoice && format(feedback.unchoice) ? feedback.unchoice : null;
  const [hostComments, setHostComments] = useState<{ resolutions: Map<string, string>; deleted: Set<string> }>(() => ({
    resolutions: new Map(),
    deleted: new Set(),
  }));
  const comments = feedback.comments.filter((comment) => format(comment.design) && !(comment.id && hostComments.deleted.has(comment.id)));
  const plain = designFeedbackText({
    choice: feedback.choice && !choice ? feedback.choice : null,
    unchoice: feedback.unchoice && !unchoice ? feedback.unchoice : null,
    comments: feedback.comments.filter((comment) => !format(comment.design)),
  });
  const feedbackLabel = [...(choice ? [choice] : []), ...(unchoice ? [unchoice] : []), ...comments.map((comment) => comment.design)].some(
    (ref) => format(ref) === "html",
  )
    ? "Feedback on the artifact"
    : "Feedback on the designs";
  const { resolutions } = hostComments;
  const ids = feedback.comments.some((comment) => comment.id && format(comment.design));
  useEffect(() => {
    if (!client || !chatId || !ids) return;
    let live = true;
    client
      .call<ArtifactComment[]>("artifact:comments", [{ chatId }])
      .then(
        (all) =>
          live && setHostComments({ resolutions: resolutionNotes(all), deleted: new Set(all.flatMap((comment) => (comment.deletedAt ? [comment.id] : []))) }),
      )
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, chatId, ids, moved]);
  if (!choice && !unchoice && !comments.length && feedback.comments.some((comment) => comment.id && hostComments.deleted.has(comment.id)))
    return plain ? (
      <Text selectable style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
        {plain}
      </Text>
    ) : null;
  if (!choice && !unchoice && !comments.length)
    return (
      <Text selectable style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
        {designFeedbackText(feedback)}
      </Text>
    );
  return (
    <View style={{ gap: space.md }}>
      <View
        accessibilityLabel={feedbackLabel}
        style={{
          minWidth: 240,
          borderRadius: radius.sheet,
          borderCurve: "continuous",
          borderWidth: 1,
          borderColor: colors.line,
          backgroundColor: colors.surface,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: space.sm,
            paddingHorizontal: space.xl,
            paddingVertical: space.md,
            borderBottomWidth: 1,
            borderColor: colors.line,
          }}
        >
          <Icon icon={PaintBoardIcon} tone="ink2" size={12} />
          <Text style={{ color: colors.ink2, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>{feedbackLabel}</Text>
        </View>
        {[
          { taken: true, design: choice },
          { taken: false, design: unchoice },
        ].map(
          ({ taken, design }) =>
            design && (
              <View
                key={taken ? "choice" : "unchoice"}
                style={{ flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.xl, paddingVertical: space.lg }}
              >
                <Icon icon={taken ? CheckmarkCircle02Icon : Cancel01Icon} tone={taken ? "accent" : "ink3"} size={16} />
                <Text style={{ flex: 1, color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }} numberOfLines={1}>
                  {`${taken ? "Chose" : "Took back"} ${design.title}`}
                </Text>
                <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>
                  {format(design) === "html" ? "Artifact" : `v${design.version}`}
                </Text>
              </View>
            ),
        )}
        {comments.map((comment, index) => {
          const resolved = comment.id ? resolutions.get(comment.id) : undefined;
          const openable = !!format(comment.design) && !!client && !!chatId && !chatId.includes("#new:");
          return (
            <Pressable
              key={index}
              accessibilityRole={openable ? "button" : undefined}
              accessibilityLabel={openable ? `Open comment ${index + 1} on ${comment.tab?.title ?? comment.design.title}` : undefined}
              disabled={!openable}
              onPress={() => {
                if (!openable) return;
                openDesigns(openTab, {
                  hostId: client.url,
                  chatId,
                  id: comment.design.id,
                  html: format(comment.design) === "html",
                  version: String(comment.design.version),
                  tab: comment.tab?.id,
                  comment: comment.id,
                  requestId: String(++feedbackRequestId),
                });
              }}
              style={{
                flexDirection: "row",
                gap: space.lg,
                paddingHorizontal: space.xl,
                paddingVertical: space.lg,
                borderTopWidth: 1,
                borderColor: colors.line,
              }}
            >
              <CommentNumber number={index + 1} resolved={resolved !== undefined} />
              <View style={{ flex: 1, gap: space.xxs }}>
                <Text
                  selectable
                  style={{
                    color: resolved === undefined ? colors.ink : colors.ink3,
                    fontSize: type.subheadline,
                    lineHeight: lineHeight.subheadline,
                    textDecorationLine: resolved === undefined ? "none" : "line-through",
                  }}
                >
                  {comment.text}
                </Text>
                {comment.images && renderImages?.(comment.images)}
                {resolved !== undefined && (
                  <View
                    accessibilityLabel={`Resolved: ${resolved}`}
                    style={{
                      flexDirection: "row",
                      gap: 4,
                      alignItems: "flex-start",
                    }}
                  >
                    <Icon icon={CheckmarkCircle02Icon} tone="green" size={12} />
                    <Text selectable style={{ flex: 1, color: colors.greenInk, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
                      {resolved}
                    </Text>
                  </View>
                )}
                <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>
                  {comment.design.title}
                  {format(comment.design) === "design" ? ` · v${comment.design.version}` : " · Artifact"}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      {plain ? (
        <Text selectable style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
          {plain}
        </Text>
      ) : null}
    </View>
  );
}

export function ArtifactCards({ steps, chatId, chosen }: { steps: ArtifactStep[]; chatId?: string; chosen?: string }) {
  const { colors } = useTheme();
  const { client } = useSession();
  const format = useArtifactCatalog(
    client,
    chatId,
    steps.map((step) => step.artifact),
  );
  const openTab = usePanelTabs();
  const inline = steps.filter((step) => step.artifact.inline);
  if (inline.length)
    return (
      <View style={{ gap: 8 }}>
        {inline.map((step) => (
          <HtmlReply key={step.id} chatId={chatId} page={step.artifact} />
        ))}
        <ArtifactCards steps={steps.filter((step) => !step.artifact.inline)} chatId={chatId} chosen={chosen} />
      </View>
    );
  const html = steps.findLast((step) => format(step.artifact) === "html");
  const designs = steps.filter((step) => format(step.artifact) === "design");
  if (html)
    return (
      <View style={{ gap: space.md }}>
        <ArtifactCard step={html} chatId={chatId} kind="html" />
        {designs.length > 0 && <ArtifactCards steps={designs} chatId={chatId} chosen={chosen} />}
      </View>
    );
  steps = designs;
  if (steps.length === 0) return null;
  if (steps.length === 1) return <ArtifactCard step={steps[0]!} chatId={chatId} chosen={chosen} />;
  const first = steps[0]!.artifact;
  const openable = !!client && !!chatId && !chatId.includes("#new:");
  const titles = steps.map((step) => step.artifact.title).join(", ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${steps.length} designs: ${titles}. Open full screen`}
      disabled={!openable}
      onPress={() =>
        openDesigns(openTab, { hostId: client!.url, chatId: chatId!, id: first.id, version: String(first.version), ...(chosen ? { chosen } : {}) })
      }
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: space.lg,
        padding: space.lg,
        borderRadius: radius.card,
        borderCurve: "continuous",
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: pressed ? over(colors.hover, colors.surface) : colors.surface,
        opacity: openable ? 1 : DISABLED_OPACITY.row,
      })}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: radius.control,
          borderCurve: "continuous",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.canvas,
        }}
      >
        <Icon icon={PaintBoardIcon} tone="ink2" size={18} />
      </View>
      <View style={{ flex: 1, gap: space.xxs }}>
        <Text style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}>{steps.length} designs</Text>
        <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>
          {titles}
        </Text>
      </View>
      <Icon icon={ArrowRight01Icon} tone="ink3" size={16} />
    </Pressable>
  );
}

/** Opens a page of a Chat's Artifact (its canvas, or its HTML page) in the right panel docked beside it on an iPad, full screen on a phone. */
export function openDesigns(openTab: ReturnType<typeof usePanelTabs>, target: DesignsTab) {
  if (openTab) {
    openTab({ kind: "designs", target });
    return;
  }
  const { html, ...params } = target;
  router.push({ pathname: "/artifact-sheet", params: { ...params, ...(html ? { kind: "html" } : {}) } });
}

function ArtifactCard({ step, chatId, chosen, kind = "design" }: { step: ArtifactStep; chatId?: string; chosen?: string; kind?: "design" | "html" }) {
  const { colors } = useTheme();
  const { client } = useSession();
  const openTab = usePanelTabs();
  const { id, version, title } = step.artifact;
  const openable = !!client && !!chatId && !chatId.includes("#new:");
  const isChosen = kind === "design" && chosen === `${id}:${version}`;
  const document = useDesignDocument(kind === "design" ? client : null, chatId, id, version);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        kind === "html" ? `Artifact ${title}. Open full screen` : `Design ${title}, version ${version}${isChosen ? ", chosen" : ""}. Open full screen`
      }
      disabled={!openable}
      onPress={() =>
        openDesigns(openTab, {
          hostId: client!.url,
          chatId: chatId!,
          id,
          ...(kind === "html" ? { html: true } : { version: String(version) }),
          ...(chosen ? { chosen } : {}),
        })
      }
      style={({ pressed }) => ({
        borderRadius: radius.card,
        borderCurve: "continuous",
        borderWidth: 1,
        borderColor: isChosen ? colors.accent : colors.line,
        backgroundColor: pressed ? over(colors.hover, colors.surface) : colors.surface,
        opacity: openable ? 1 : DISABLED_OPACITY.row,
        overflow: "hidden",
      })}
    >
      {document && <DesignPreview document={document} />}
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg, padding: space.lg }}>
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: radius.control,
            borderCurve: "continuous",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.canvas,
          }}
        >
          <Icon icon={kind === "html" ? File01Icon : PaintBoardIcon} tone="ink2" size={18} />
        </View>
        <View style={{ flex: 1, gap: space.xxs }}>
          <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}>
            {title}
          </Text>
          <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>
            {kind === "html" ? "Artifact" : `Design · version ${version}`}
            {isChosen ? " · chosen" : ""}
          </Text>
        </View>
        <Icon icon={ArrowRight01Icon} tone="ink3" size={16} />
      </View>
    </Pressable>
  );
}

const pageSubtitle = (page: { tabs?: unknown[] } | null, tab: { title: string } | null) => (page?.tabs && page.tabs.length > 1 && tab ? tab.title : "Artifact");

const refOf = (page: Artifact): ArtifactRef => ({ id: page.id, version: page.version, title: page.title, format: page.format });

/**
 * `onClose` is set where the page is a tab of the right panel docked beside its Chat (an iPad), and closes the tab;
 * `onPage` shows another page of the Artifact in that tab.
 */
export function ArtifactSheet({
  hostId,
  chatId,
  id,
  tab: targetTab,
  comment: commentId,
  requestId,
  onClose,
  onPage,
}: {
  hostId?: string;
  chatId?: string;
  id?: string;
  tab?: string;
  comment?: string;
  requestId?: string;
  onClose?: () => void;
  onPage?: (target: DesignsTab) => void;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { client, snapshot } = useSession();
  const insets = useSafeAreaInsets();
  const close = useCallback(() => (onClose ? onClose() : router.back()), [onClose]);
  const source = client && chatId && id && (!hostId || hostId === client.url) ? client : null;
  const [state, setState] = useState<{ artifact: Artifact | null; error: string }>({ artifact: null, error: "" });
  const sharing = useShareAvailable(source, hostId, chatId);
  const library = useDesignLibrary(source, chatId);

  const [revision, setRevision] = useState(0);
  const pageRevision = commentActivity(snapshot, chatId, "artifact");
  useVisibleRunChatKeys(client, chatId ? [chatId] : []);
  useEffect(() => {
    const watch = AppState.addEventListener("change", (status) => {
      if (status === "active") setRevision((value) => value + 1);
    });
    return () => watch.remove();
  }, []);
  const [stored, setSent] = useState<ArtifactComment[]>([]);
  const threads = useCommentThreads(source, hostId, chatId, [stored, setSent]);
  const { sent } = threads;
  useEffect(() => {
    if (!source || !id) return;
    let live = true;
    source
      .call<Artifact>("artifact:get", [{ chatId, id }])
      .then((artifact) => {
        if (artifact.format !== "html") throw new Error("This page is no longer available.");
        if (live) setState({ artifact, error: "" });
      })
      .catch((error: unknown) => live && setState({ artifact: null, error: error instanceof Error ? error.message : "Could not load this page." }));
    source
      .call<ArtifactComment[]>("artifact:comments", [{ chatId }])
      .then((comments) => live && setSent(Array.isArray(comments) ? comments : []))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [source, chatId, id, revision, pageRevision, requestId]);
  const artifact = source && state.artifact?.format === "html" ? state.artifact : null;
  const [tabId, setTabId] = useState<string | null>(() => targetTab ?? rememberedTab(hostId, chatId, id) ?? null);
  const tab = artifact ? artifactTab(artifact, tabId) : null;
  const files = usePageFiles(source, chatId, artifact?.assets);
  const designs = useChatDesigns(source, chatId, `${revision}:${pageRevision}`);
  const pageId = artifact?.id;
  const shownTab = tab?.id;
  useEffect(() => {
    if (hostId && chatId && pageId && shownTab !== undefined) rememberPage(hostId, chatId, pageId, shownTab);
  }, [hostId, chatId, pageId, shownTab]);

  const feedbackKey = hostId && chatId ? `${hostId}|${chatId}|artifacts` : null;
  const drafts = useCommentDrafts(feedbackKey);
  const { notes, focus: composer, setFocus: setComposer } = drafts;
  const [anchor, setAnchor] = useState<PillAnchor | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const request = JSON.stringify([targetTab, commentId, requestId]);
  const [previousRequest, setPreviousRequest] = useState(request);
  if (previousRequest !== request) {
    setPreviousRequest(request);
    setTabId(targetTab ?? null);
    setComposer(null);
  }
  const pendingComment = useRef<string | null>(null);
  useEffect(() => {
    pendingComment.current = commentId ?? null;
  }, [targetTab, commentId, requestId]);

  const page = useRef<DomWebViewRef>(null);
  const ready = useRef(false);
  const [epoch, setEpoch] = useState(0);
  const [commenting, setCommenting] = useState(false);
  // A different tab mounts a new WebView. Wait for its helper before sending pins or a reveal.
  useEffect(() => {
    ready.current = false;
  }, [artifact?.id, artifact?.version, tab?.id]);
  const command = useCallback((message: Record<string, unknown> & { t: string }) => {
    if (!ready.current || !page.current) return;
    page.current.injectJavaScript(`window.milagreArtifact&&window.milagreArtifact.run(${JSON.stringify(message)});true;`);
  }, []);
  useEffect(() => {
    command({ t: "mode", input: "touch", comment: commenting, draft: colors.orange });
  }, [command, epoch, commenting, colors.orange]);

  const numbers = useMemo(() => sentNumbers(sent), [sent]);
  const pins = useMemo(
    () => artifactPins({ artifact, tab, sent, notes, numbers, open: composer?.key, showResolved, colors }),
    [artifact, tab, sent, notes, numbers, composer?.key, showResolved, colors],
  );
  const revealing = useRef<string | null>(null);
  const pinsKey = JSON.stringify(pins);
  const opened = composer?.key ?? null;
  useEffect(() => {
    if (!ready.current) return;
    command({ t: "pins", pins: JSON.parse(pinsKey), watch: opened });
    if (revealing.current) {
      command({ t: "reveal", k: revealing.current });
      revealing.current = null;
    }
  }, [pinsKey, opened, command, epoch]);
  // Comments may arrive after the page. A new request also works in an already-mounted iPad dock.
  useEffect(() => {
    if (!ready.current || !artifact || !tab || !pendingComment.current) return;
    const comment = sent.find((item) => item.id === pendingComment.current);
    if (!comment || comment.design.id !== artifact.id || comment.design.version !== artifact.version || !onArtifactTab(comment, artifact, tab)) return;
    pendingComment.current = null;
    if (comment.x === undefined || comment.y === undefined) return;
    const key = `sent:${comment.id}`;
    revealing.current = key;
    setComposer({ key, kind: "read" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setComposer is a state setter, the same every render
  }, [artifact, tab, sent, epoch, commentId, requestId]);

  const onMessage = useCallback(
    (data: string) => {
      const message = readArtifactEvent(data);
      if (!message) return;
      switch (message.t) {
        case "download": {
          const file = artifactDownload(artifact?.assets, message, (asset) => files.uris?.get(asset.name));
          const uri = file && files.uris?.get(file.asset.name);
          if (file && uri) router.push({ pathname: "/file-preview", params: { uri, name: file.name } });
          return;
        }
        case "ready":
          ready.current = true;
          setEpoch((value) => value + 1);
          return;
        case "press": {
          if (!artifact || !tab || composer) return;
          tap();
          const key = newCommentId();
          drafts.add({
            key,
            design: refOf(artifact),
            x: message.x,
            y: message.y,
            ...(message.w && message.h ? { w: message.w, h: message.h } : {}),
            text: "",
            ...(message.a ? { anchor: message.a } : {}),
            ...(message.near ? { near: message.near } : {}),
            ...(message.q ? { quote: message.q } : {}),
            ...(artifact.tabs ? { tab: { id: tab.id, title: tab.title } } : {}),
          });
          setAnchor(null);
          revealing.current = key;
          return;
        }
        case "hold":
          tap();
          return;
        case "anchor":
          if (message.k === composer?.key) setAnchor({ x: message.sx, y: message.sy, bottom: message.sb });
          return;
        case "pin": {
          if (composer) return;
          const note = notes.find((item) => item.key === message.k);
          const comment = message.k.startsWith("sent:") ? sent.find((item) => `sent:${item.id}` === message.k) : undefined;
          if (!note && !comment) return;
          setAnchor(null);
          revealing.current = message.k;
          setComposer({ key: message.k, kind: note ? "edit" : "read" });
          return;
        }
      }
    },
    [artifact, tab, composer, drafts, notes, sent, setComposer, files.uris],
  );
  const pages = artifactPageMenu({
    hostId,
    chatId,
    designs,
    page: artifact && { id: artifact.id, title: artifact.title, tabs: (artifact.tabs ?? []).map((item) => ({ id: item.id, title: item.title })) },
    library,
    current: { kind: "page", tab: tab?.id ?? "" },
    onPage,
    onTab: (next) => {
      drafts.keep();
      setTabId(next);
    },
  });
  const tools = source ? (
    <ViewerToolbar
      onComment={() => {
        drafts.keep();
        setCommenting(true);
      }}
    />
  ) : null;
  const more = artifactPageActions({
    source,
    hostId,
    chatId,
    page: artifact,
    tab: tab?.id,
    sharing,
    library,
    showResolved,
    onShowResolved: setShowResolved,
    onPage,
  });
  const chrome = useViewerChrome({ docked: !!onClose, close, tools, more });

  return (
    <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.surface }}>
      <SheetHeader
        center={
          <ArtifactPageTitle title={artifact?.title ?? "Artifact"} subtitle={pageSubtitle(artifact, tab)} sections={pages.sections} onSelect={pages.choose} />
        }
        leading={chrome.leading}
        trailing={chrome.trailing}
      />
      <View style={{ flex: 1, backgroundColor: colors.paper }}>
        {!source ? (
          <Text style={[styles.muted, { padding: space.xl }]}>Reconnect to your computer to open this page.</Text>
        ) : state.error ? (
          <View style={{ padding: space.xl }}>
            <ErrorNotice message={state.error} retry={() => setRevision((value) => value + 1)} retryTitle="Retry" />
          </View>
        ) : artifact && tab && files.error ? (
          <View style={{ padding: 20, gap: 16 }}>
            <Text accessibilityRole="alert" style={{ color: colors.redInk }}>
              {files.error}
            </Text>
            <PillButton title="Retry" onPress={() => setRevision((value) => value + 1)} />
          </View>
        ) : artifact && tab && files.uris ? (
          <ArtifactWebView
            key={`${artifact.id}:${artifact.version}:${tab.id}`}
            ref={page}
            html={artifact.assets ? pageWithFiles(tab.html, artifact.assets, files.uris) : tab.html}
            files={!!artifact.assets}
            onMessage={onMessage}
          />
        ) : artifact && tab ? (
          <Text accessibilityRole="progressbar" style={[styles.muted, { padding: 20 }]}>
            {`Loading the page's files… ${files.total ? Math.floor((files.received / files.total) * 100) : 0}%`}
          </Text>
        ) : (
          <Text style={[styles.muted, { padding: space.xl }]}>Loading page…</Text>
        )}
        {source && (
          <CommentLayer
            drafts={drafts}
            threads={threads}
            kind="artifacts"
            anchor={composer ? anchor : null}
            commenting={commenting}
            hint="Tap, hold and drag, or select text"
            bottom={insets.bottom + space.md}
            bar={chrome.bar}
            onStop={() => setCommenting(false)}
          />
        )}
      </View>
    </View>
  );
}

/** An Artifact page's pins: sent comments in ink (green once resolved, hidden unless shown), drafts in orange. */
function artifactPins({
  artifact,
  tab,
  sent,
  notes,
  numbers,
  open,
  showResolved,
  colors,
}: {
  artifact: HtmlArtifact | null;
  tab: ReturnType<typeof artifactTab> | null;
  sent: ArtifactComment[];
  notes: DraftNote[];
  numbers: Map<string, number>;
  open: string | undefined;
  showResolved: boolean;
  colors: ReturnType<typeof useTheme>["colors"];
}): PagePin[] {
  if (!artifact || !tab) return [];
  const done = sent.flatMap((comment) =>
    comment.design.id !== artifact.id ||
    comment.design.version !== artifact.version ||
    comment.x === undefined ||
    comment.y === undefined ||
    (!showResolved && comment.resolved !== undefined && open !== `sent:${comment.id}`) ||
    !onArtifactTab(comment, artifact, tab)
      ? []
      : [
          {
            k: `sent:${comment.id}`,
            x: comment.x,
            y: comment.y,
            ...(comment.anchor ? { a: comment.anchor } : {}),
            ...(comment.quote ? { q: comment.quote, on: open === `sent:${comment.id}` } : {}),
            ...(comment.w && comment.h ? { w: comment.w, h: comment.h, line: comment.resolved ? colors.greenInk : colors.ink, solid: true } : {}),
            n: numbers.get(comment.id) ?? 1,
            fill: comment.resolved ? colors.greenInk : colors.ink,
            ink: comment.resolved ? colors.onGreen : colors.onInk,
            label: `Sent comment${comment.resolved ? ", resolved" : ""}: ${comment.text}`,
          },
        ],
  );
  const waiting = notes.flatMap((note, index) =>
    note.x === undefined || note.y === undefined || !onArtifactTab(note, artifact, tab)
      ? []
      : [
          {
            k: note.key,
            x: note.x,
            y: note.y,
            ...(note.anchor ? { a: note.anchor } : {}),
            ...(note.quote ? { q: note.quote, on: open === note.key } : {}),
            ...(note.w && note.h ? { w: note.w, h: note.h, line: colors.orange } : {}),
            n: index + 1,
            fill: colors.orange,
            ink: colors.onOrange,
            label: `Comment ${index + 1}`,
          },
        ],
  );
  return [...done, ...waiting];
}

/**
 * The page inside artifactShell, from a cache file of its own. The page's own scripts run in its sandboxed frame with
 * an opaque origin, so they can't read the phone's files (this web view grants a file: page read access to all of
 * them), make requests, or navigate the page or its own frame away. The shell's one script passes the page helper's
 * messages through, which `onMessage` reads by their shape; the Expo modules bridge stays off. Mermaid blocks draw
 * with Pele, which the shell's page carries.
 */
function ArtifactWebView({
  ref,
  html,
  files = false,
  onMessage,
}: {
  ref?: React.Ref<DomWebViewRef>;
  html: string;
  files?: boolean;
  onMessage?: (data: string) => void;
}) {
  const { colors } = useTheme();
  const revival = useWebViewRevival();
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const prepared = useMemo(() => {
    const page = artifactShell(html, { diagrams: PELE_SCRIPT, ...(files ? { assets: "file:" } : {}) });
    const file = new File(Paths.cache, pageFileName("artifact", id, page));
    try {
      file.writeSync(page);
      return { file, uri: file.uri };
    } catch {
      return null;
    }
  }, [html, id, files]);
  useEffect(
    () => () => {
      try {
        if (prepared?.file.exists) prepared.file.delete();
      } catch {}
    },
    [prepared],
  );
  const uri = prepared?.uri;
  if (revival.failed || !prepared)
    return (
      <View style={{ padding: space.xl }}>
        <ErrorNotice message="Could not prepare this page." />
      </View>
    );
  if (!uri) return null;
  return (
    <DomWebView
      key={revival.key}
      ref={ref}
      source={{ uri }}
      style={{ flex: 1, backgroundColor: colors.paper }}
      containerStyle={{ flex: 1 }}
      useExpoModulesBridge={false}
      allowsInlineMediaPlayback
      automaticallyAdjustContentInsets={false}
      contentInsetAdjustmentBehavior="never"
      onMessage={onMessage ? (event) => onMessage(event.nativeEvent.data) : undefined}
      onContentProcessDidTerminate={revival.gone}
      onRenderProcessGone={revival.gone}
    />
  );
}
