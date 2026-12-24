import { commentActivity } from "./comment-activity";
import { useWebViewRevival } from "./webview-revival";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import Animated, { FadeOut, useAnimatedProps, useAnimatedStyle, useSharedValue, withRepeat, withTiming, Easing } from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DomWebView, type DomWebViewRef } from "@expo/dom-webview";
import { File, Paths } from "expo-file-system";
import {
  designGroups,
  designKitLabel,
  designShowsKit,
  designsCanvasShell,
  isInteractiveDesign,
  newCommentId,
  sentNumbers,
  type Artifact,
  type ArtifactComment,
  type ArtifactSummary,
} from "@milagre/shared/artifact";
import type { ArtifactRef } from "@milagre/shared/model";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { ErrorNotice, PullDown, tap, useStyles } from "./ui";
import { confirmSheet } from "./confirm-store";
import { duration, space } from "./design-tokens";
import { useReducedMotion } from "./motion";
import { markDesignDeleted } from "./use-design-catalog";
import { useShareAvailable } from "./use-share-available";
import { ArtifactPageTitle, artifactPageMenu, openArtifactShare, showArtifactPage, usePageTabs } from "./artifact-page-menu";
import { PARADISE_NAME } from "@milagre/shared/prompt-parts";
import { rememberCanvas } from "./artifact-pages";
import { addToLibrary, isLibraryAdd, libraryAddSections, useDesignLibrary } from "./design-library";
import type { DesignsTab } from "./panel-tabs";
import { loadCanvasDesign } from "./design-font-cache";
import { useDesignChoice } from "./design-choice";
import { useCommentThreads } from "./comment-threads";
import { canvasActionsMenu, designActionsMenu, designModeLabel, shownDesignMode } from "./design-modes-menu";
import { useCommentDrafts } from "./comment-drafts";
import { CommentLayer } from "./comment-layer";
import type { PillAnchor } from "./comment-pill";
import { TryStatus, ViewerToolbar, useViewerChrome } from "./viewer-toolbar";
import { useDesignShareActions } from "./design-share-actions";
import type { DesignMode } from "@milagre/shared/design-modes";
import { useVisibleRunChatKeys } from "./visible-run-chats";
import { useDesignBuildIn } from "./design-build-in";
import { pageFileName } from "./page-file-name";
import { ViewerActionsTrigger, ViewerHeader, isCompactViewer, useCompactCanvasTop } from "./compact-viewer-bar";
import { useSplitLayout } from "./split-context";

type CanvasView = { mode: "design" | "canvas"; id: string | null };
type CanvasCommand = Record<string, unknown> & { t: string };

const EMPTY_DESIGNS: Record<string, Artifact> = {};
const TOOLBAR_ROOM = 64;
function canvasMessage(data: string): Record<string, unknown> | null {
  try {
    const message: unknown = JSON.parse(data);
    return message && typeof message === "object" ? (message as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
const refOf = (design: Artifact): ArtifactRef => ({ id: design.id, version: design.version, title: design.title, format: design.format });

/**
 * `onClose` is set where the canvas is a tab of the right panel docked beside its Chat (an iPad), and closes the tab;
 * `onPage` shows another page of the Artifact in that tab.
 */
/** The screens whose drawn copy is missing or out of date, the one in view first. */
function designsToLoad(
  ordered: ArtifactSummary[],
  versions: Record<string, number | null>,
  loaded: Record<string, Artifact>,
  viewId: string | null | undefined,
) {
  return ordered
    .map((design) => {
      const pinned = versions[design.id] ?? null;
      const have = loaded[design.id];
      const target = pinned ?? design.version;
      return { design, target, stale: !have || have.version !== target || (pinned === null && !designShowsKit(have, design.kit?.version)) };
    })
    .filter((item) => item.stale)
    .sort((a, b) => Number(b.design.id === viewId) - Number(a.design.id === viewId));
}

export function DesignsSheet({
  hostId,
  chatId,
  id,
  version,
  chosen,
  comment: commentId,
  requestId,
  onClose,
  onPage,
}: {
  hostId?: string;
  chatId?: string;
  id?: string;
  version?: string;
  chosen?: string;
  comment?: string;
  requestId?: string;
  onClose?: () => void;
  onPage?: (target: DesignsTab) => void;
}) {
  const { colors, motionScale } = useTheme();
  const styles = useStyles();
  const { client, snapshot, reconnects } = useSession();
  const insets = useSafeAreaInsets();
  const close = useCallback(() => (onClose ? onClose() : router.back()), [onClose]);
  const compact = isCompactViewer(!!onClose, useSplitLayout().widthClass);
  const canvasTop = useCompactCanvasTop(compact);
  const source = client && chatId && id && (!hostId || hostId === client.url) ? client : null;
  const chatKey = hostId && chatId ? `${hostId}|${chatId}|designs` : null;

  const [summaries, setSummaries] = useState<ArtifactSummary[] | null>(null);
  const [htmlPage, setHtmlPage] = useState<ArtifactSummary | null>(null);
  const [listError, setListError] = useState("");
  const [versions, setVersions] = useState<Record<string, number | null>>(() => (id ? { [id]: version ? Number(version) : null } : {}));
  const [loadedState, setLoaded] = useState<{ source: typeof source; chatId: typeof chatId; designs: Record<string, Artifact> }>({
    source,
    chatId,
    designs: {},
  });
  const loaded = loadedState.source === source && loadedState.chatId === chatId ? loadedState.designs : EMPTY_DESIGNS;
  const [view, setView] = useState<CanvasView>({ mode: "design", id: id ?? null });
  const drafts = useCommentDrafts(chatKey);
  const { notes, setNotes, focus, setFocus } = drafts;
  const [anchor, setAnchor] = useState<PillAnchor | null>(null);
  const [stored, setSent] = useState<ArtifactComment[]>([]);
  const threads = useCommentThreads(source, hostId, chatId, [stored, setSent]);
  const choice = useDesignChoice(chosen, (text) => threads.post([], { kind: "designs", text }));
  const { sent } = threads;
  const [showResolved, setShowResolved] = useState(false);
  const pendingComment = useRef<string | null>(null);
  // A repeated history tap must work after dismissing the bubble in an already mounted iPad panel.
  useEffect(() => {
    pendingComment.current = commentId ?? null;
    setFocus(null);
    if (commentId && id && version) setVersions((current) => ({ ...current, [id]: Number(version) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setFocus is a state setter, the same every render
  }, [commentId, requestId, id, version]);

  const [painted, setPainted] = useState(false);

  const revision = commentActivity(snapshot, chatId, "artifact");
  const library = useDesignLibrary(source, chatId, reconnects);
  useVisibleRunChatKeys(client, chatId ? [chatId] : []);
  useEffect(() => {
    if (!source) return;
    let live = true;
    source
      .call<ArtifactSummary[]>("artifact:list", [{ chatId }])
      .then((list) => {
        if (!live) return;
        setListError("");
        setSummaries(list.filter((design) => design.format === "design"));
        setHtmlPage(list.find((item) => item.format === "html") ?? null);
      })
      .catch((error: unknown) => live && setListError(error instanceof Error ? error.message : "Could not load the designs."));
    source
      .call<ArtifactComment[]>("artifact:comments", [{ chatId }])
      .then((comments) => live && setSent(Array.isArray(comments) ? comments : []))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [source, chatId, revision, reconnects, library]);
  const sharing = useShareAvailable(source, hostId, chatId);
  const pageTabs = usePageTabs(source, chatId, htmlPage);

  const rows = useMemo(() => designGroups(summaries ?? []), [summaries]);
  const ordered = useMemo(() => rows.flatMap((row) => row.designs), [rows]);
  const shareActions = useDesignShareActions(hostId, chatId, ordered);

  const pendingLoads = useRef(new WeakMap<NonNullable<typeof source>, Map<string, Promise<Artifact>>>());
  useEffect(() => {
    if (!source || !summaries || !chatId) return;
    let live = true;
    let pending = pendingLoads.current.get(source);
    if (!pending) {
      pending = new Map();
      pendingLoads.current.set(source, pending);
    }
    const inFlight = pending;
    const wanted = designsToLoad(ordered, versions, loaded, view.id);
    const load = async (queue: typeof wanted) => {
      for (const { design, target } of queue) {
        if (!live) return;
        const key = JSON.stringify([chatId, design.id, target, design.kit?.version]);
        let promise = inFlight.get(key);
        if (!promise) {
          promise = loadCanvasDesign(source, { chatId, id: design.id, version: target }, reconnects);
          inFlight.set(key, promise);
        }
        try {
          const artifact = await promise;
          if (live && artifact.format === "design" && (artifact.document || isInteractiveDesign(artifact)))
            setLoaded((current) => ({
              source,
              chatId,
              designs: { ...(current.source === source && current.chatId === chatId ? current.designs : {}), [design.id]: artifact },
            }));
        } catch {
        } finally {
          if (inFlight.get(key) === promise) inFlight.delete(key);
        }
      }
    };
    void load(wanted.slice(0, 1)).then(() => {
      if (!live) return;
      const rest = wanted.slice(1);
      for (let lane = 0; lane < 3; lane++) void load(rest.filter((_, index) => index % 3 === lane));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, chatId, summaries, ordered, versions, reconnects]);

  const canvas = useRef<DomWebViewRef>(null);
  const ready = useRef(false);
  const [epoch, setEpoch] = useState(0);
  const [commenting, setCommenting] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const [modes, setModes] = useState<Record<string, DesignMode>>({});
  const command = useCallback((message: CanvasCommand) => {
    if (!ready.current || !canvas.current) return;
    canvas.current.injectJavaScript(`window.milagreCanvas&&window.milagreCanvas.run(${JSON.stringify(message)});true;`);
  }, []);
  const reveal = useCallback(
    (at: { design: { id: string }; x?: number; y?: number; h?: number }) => {
      setAnchor(null);
      command({ t: "reveal", id: at.design.id, x: at.x, y: at.y, ...(at.h ? { h: at.h } : {}) });
    },
    [command],
  );

  const layout = useMemo(
    () =>
      rows.map((row) => ({
        group: row.group ?? "",
        designs: row.designs.map((design) => ({ id: design.id, w: design.width, h: design.height })),
      })),
    [rows],
  );
  const layoutKey = JSON.stringify(layout);
  useEffect(() => {
    if (!summaries?.length) return;
    const bottom = insets.bottom + TOOLBAR_ROOM;
    command({ t: "set", rows: layout, focus: id, pad: { top: canvasTop, bottom }, ink: colors.ink3, accent: colors.accent, draft: colors.orange });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey, insets.bottom, canvasTop, colors.ink3, colors.accent, colors.orange, command, epoch]);

  useEffect(() => {
    command({ t: "comment", on: commenting });
  }, [command, epoch, commenting]);

  useEffect(() => {
    command({ t: "chosen", id: choice.chosenId, ink: colors.ink });
  }, [command, epoch, layoutKey, choice.chosenId, colors.ink]);

  const canvasDoc = useDesignBuildIn(source, chatId, summaries, colors.accent);
  const sentDocs = useRef(new Map<string, string>());
  const sentFonts = useRef(new Set<string>());
  useEffect(() => {
    sentDocs.current.clear();
    sentFonts.current.clear();
  }, [source, chatId]);
  useEffect(() => {
    if (!ready.current) return;
    const sendFont = (key: string, css: string) => {
      if (sentFonts.current.has(key)) return;
      command({ t: "fonts", key, css });
      sentFonts.current.add(key);
    };
    for (const artifact of Object.values(loaded)) {
      if (artifact.format === "design" && artifact.fontKey && artifact.fontCss) sendFont(artifact.fontKey, artifact.fontCss);
      const font = artifact.format === "design" ? artifact.fontKey : undefined;
      const key = `${artifact.version}:${artifact.html.length}:${font ?? ""}:${shownDesignMode(artifact, modes[artifact.id])}`;
      if (sentDocs.current.get(artifact.id) === key) continue;
      sentDocs.current.set(artifact.id, key);
      const doc = canvasDoc(artifact, modes[artifact.id], versions[artifact.id] == null);
      command({ t: "html", id: artifact.id, doc, ...(isInteractiveDesign(artifact) ? { run: true } : {}), ...(font ? { font } : {}) });
    }
  }, [loaded, modes, command, epoch, layoutKey, canvasDoc, versions]);

  const numbers = useMemo(() => sentNumbers(sent), [sent]);
  const pins = useMemo(() => {
    const shown = (designId: string) => loaded[designId]?.version;
    const area = (key: string, at: { w?: number; h?: number }, line: string, solid: boolean) =>
      at.w && at.h
        ? { w: at.w, h: at.h, line: focus && focus.key !== key ? colors.ink4 : line, tint: !focus || focus.key === key, ...(solid ? { solid } : {}) }
        : {};
    const waiting = notes.flatMap((note, index) =>
      note.x === undefined || note.y === undefined || shown(note.design.id) !== note.design.version
        ? []
        : [
            {
              k: note.key,
              id: note.design.id,
              x: note.x,
              y: note.y,
              ...area(note.key, note, colors.orange, false),
              n: index + 1,
              fill: colors.orange,
              ink: colors.onOrange,
              label: `Comment ${index + 1}`,
            },
          ],
    );
    const done = sent.flatMap((comment) =>
      comment.x === undefined ||
      comment.y === undefined ||
      shown(comment.design.id) !== comment.design.version ||
      (!showResolved && comment.resolved !== undefined && focus?.key !== `sent:${comment.id}`)
        ? []
        : [
            {
              k: `sent:${comment.id}`,
              id: comment.design.id,
              x: comment.x,
              y: comment.y,
              ...area(`sent:${comment.id}`, comment, comment.resolved ? colors.green : colors.ink, true),
              n: numbers.get(comment.id) ?? 1,
              fill: comment.resolved ? colors.green : colors.ink,
              ink: comment.resolved ? colors.onGreen : colors.onInk,
              label: `Sent comment${comment.resolved ? ", resolved" : ""}: ${comment.text}`,
            },
          ],
    );
    return [...done, ...waiting];
  }, [notes, sent, numbers, loaded, focus, showResolved, colors]);
  const pinsKey = JSON.stringify(pins);
  useEffect(() => {
    command({ t: "pins", pins: JSON.parse(pinsKey) });
  }, [pinsKey, command, epoch, layoutKey]);

  useEffect(() => {
    if (!ready.current || !pendingComment.current) return;
    const comment = sent.find((item) => item.id === pendingComment.current && item.design.id === id);
    if (!comment || comment.x === undefined || comment.y === undefined) return;
    if (loaded[comment.design.id]?.version !== comment.design.version) return;
    pendingComment.current = null;
    setFocus({ key: `sent:${comment.id}`, kind: "read" });
    reveal(comment);
  }, [sent, loaded, id, commentId, requestId, epoch, reveal, setFocus]);

  const onMessage = useCallback(
    (data: string) => {
      const message = canvasMessage(data);
      if (!message) return;
      const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
      switch (message.t) {
        case "ready":
          ready.current = true;
          setPlaying(null);
          sentDocs.current.clear();
          sentFonts.current.clear();
          setEpoch((value) => value + 1);
          return;
        case "painted":
          setPainted(true);
          return;
        case "play":
          setPlaying(typeof message.id === "string" ? message.id : null);
          return;
        case "view":
          if ((message.mode === "design" || message.mode === "canvas") && typeof message.id === "string") setView({ mode: message.mode, id: message.id });
          return;
        case "press": {
          const x = number(message.x);
          const y = number(message.y);
          const w = number(message.w);
          const h = number(message.h);
          const artifact = typeof message.id === "string" ? loaded[message.id] : undefined;
          if (!artifact || x === null || y === null || focus) return;
          tap();
          const note = { key: newCommentId(), design: refOf(artifact), x, y, ...(w && h ? { w, h } : {}), text: "" };
          drafts.add(note);
          reveal(note);
          return;
        }
        case "hold":
          tap();
          return;
        case "anchor": {
          const x = number(message.sx);
          const y = number(message.sy);
          if (x !== null && y !== null) setAnchor({ x, y, bottom: number(message.sb) });
          return;
        }
        case "pin": {
          const key = typeof message.k === "string" ? message.k : "";
          const note = notes.find((item) => item.key === key);
          const comment = key.startsWith("sent:") ? sent.find((item) => `sent:${item.id}` === key) : undefined;
          const target = note ?? comment;
          if (!target || target.x === undefined || target.y === undefined || focus) return;
          setFocus({ key, kind: note ? "edit" : "read" });
          reveal(target);
          return;
        }
      }
    },
    [drafts, focus, loaded, notes, reveal, sent, setFocus],
  );

  const shownId = view.id ?? id ?? null;
  const shown = shownId ? loaded[shownId] : undefined;
  const summary = ordered.find((design) => design.id === shownId);
  const row = rows.find((item) => item.designs.some((design) => design.id === shownId));

  const remove = (design: ArtifactRef) =>
    confirmSheet(`Delete ${design.title}?`, "Every version of this design and the comments on it are deleted.", [
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          if (!source || !chatId) return;
          source
            .call("artifact:delete", [{ chatId, id: design.id }])
            .then(() => {
              markDesignDeleted(source, chatId, design.id);
              setNotes((current) => current.filter((note) => note.design.id !== design.id));
              choice.forget(design.id);
              const index = ordered.findIndex((item) => item.id === design.id);
              const next = ordered[index + 1] ?? ordered[index - 1];
              setSummaries((current) => current?.filter((item) => item.id !== design.id) ?? null);
              if (next) command({ t: "focus", id: next.id });
              else close();
            })
            .catch((error: unknown) => Alert.alert("Could not delete the design", error instanceof Error ? error.message : String(error)));
        },
      },
      { text: "Cancel", style: "cancel" },
    ]);

  const canvasMode = view.mode === "canvas";
  const shownRef = shown && refOf(shown);
  const latest = shown && "latest" in shown ? shown.latest : (summary?.versions ?? 1);
  const menu = designActionsMenu({
    shown,
    latest,
    chosen: choice.isChosen(shownRef),
    sharing,
    presentation: shareActions.presentation,
    mode: shown && modes[shown.id],
    extra: libraryAddSections(library),
  });
  const addShownToLibrary = (action: string, designId: string) => {
    if (!source || !chatId || !hostId || !library) return;
    void addToLibrary(source, action, library.pages, { chatId, designId }).then(
      (entry) => entry && showArtifactPage({ hostId, chatId, id: entry.id, library: entry.page }, onPage),
    );
  };
  const choose = (action: string) => {
    if (action === "resolved") return setShowResolved(!showResolved);
    if (canvasMode && action === "share") return openArtifactShare(hostId, chatId, "workspace");
    if (!shownRef || shareActions.choose(action, shownRef.id)) return;
    if (action === "choose") choice.choose(shownRef);
    else if (action === "unchoose") choice.unchoose(shownRef);
    else if (action === "delete") remove(shownRef);
    else if (action.startsWith("mode:")) setModes((current) => ({ ...current, [shownRef.id]: action.slice("mode:".length) as DesignMode }));
    else if (isLibraryAdd(action)) addShownToLibrary(action, shownRef.id);
    else if (action.startsWith("version:")) {
      const number = Number(action.slice("version:".length));
      setVersions((current) => ({ ...current, [shownRef.id]: number >= latest ? null : number }));
    }
  };

  const position =
    row && summary && row.designs.length > 1
      ? `Option ${row.designs.indexOf(summary) < 26 ? String.fromCharCode(65 + row.designs.indexOf(summary)) : row.designs.indexOf(summary) + 1}`
      : "";
  const modeLabel = designModeLabel(shown, shown && modes[shown.id]);
  const title = canvasMode ? PARADISE_NAME : (summary?.title ?? shown?.title ?? PARADISE_NAME);
  const subtitle = canvasMode
    ? `${ordered.length} ${ordered.length === 1 ? "design" : "designs"}${rows.length > 1 ? ` · ${rows.length} screens` : ""}`
    : [row?.group, position, shown ? `v${shown.version}` : "", isInteractiveDesign(shown) ? "Interactive" : "", modeLabel, designKitLabel(shown)]
        .filter(Boolean)
        .join(" · ");
  const tryable = !canvasMode && isInteractiveDesign(shown);
  useEffect(() => {
    if (hostId && chatId && shownId) rememberCanvas(hostId, chatId, shownId, choice.chosen);
  }, [hostId, chatId, shownId, choice.chosen]);
  const pages = artifactPageMenu({
    hostId,
    chatId,
    designs: ordered,
    page: htmlPage && { id: htmlPage.id, title: htmlPage.title, tabs: pageTabs },
    library,
    current: { kind: "canvas" },
    onPage,
  });

  const trying = !!shown && playing === shown.id;
  const tools =
    source && ordered.length > 0 ? (
      <ViewerToolbar
        grid={{
          label: canvasMode ? "Open the design" : `Open ${PARADISE_NAME}`,
          onPress: () => command(canvasMode && shownId ? { t: "focus", id: shownId } : { t: "overview" }),
        }}
        onTry={
          tryable && shown
            ? () => {
                drafts.keep();
                setCommenting(false);
                command({ t: "play", id: shown.id });
              }
            : undefined
        }
        onComment={() => {
          drafts.keep();
          setCommenting(true);
        }}
      />
    ) : null;
  const moreMenu = canvasMode ? canvasActionsMenu(showResolved, sharing) : menu;
  const more = source && moreMenu.length > 0 && (
    <PullDown key="actions" label="Design actions" sections={moreMenu} onSelect={choose}>
      <ViewerActionsTrigger compact={compact} />
    </PullDown>
  );
  const chrome = useViewerChrome({ docked: !!onClose, close, tools, more });
  const pageTitle = <ArtifactPageTitle title={title} subtitle={subtitle} sections={pages.sections} onSelect={pages.choose} compact={compact} />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <ViewerHeader compact={compact} title={title} subtitle={subtitle} center={pageTitle} close={close} chrome={chrome} />
      <View style={{ flex: 1 }}>
        {!source ? (
          <Text style={[styles.muted, { padding: 16, paddingTop: 16 + canvasTop }]}>Reconnect to your computer to open this page.</Text>
        ) : listError && !summaries ? (
          <View style={{ padding: 16, paddingTop: 16 + canvasTop }}>
            <ErrorNotice message={listError} />
          </View>
        ) : (
          <>
            <DesignsCanvas ref={canvas} onMessage={onMessage} />
            {!painted && (
              <Animated.View
                pointerEvents="none"
                exiting={motionScale > 0 ? FadeOut.duration(Math.round(duration.base * motionScale)) : undefined}
                style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", backgroundColor: colors.surface }]}
              >
                <DrawingDesignIcon />
              </Animated.View>
            )}
          </>
        )}
        {source && (
          <CommentLayer
            drafts={drafts}
            threads={threads}
            kind="designs"
            anchor={focus ? anchor : null}
            commenting={commenting}
            bottom={insets.bottom + space.md}
            bar={trying ? <TryStatus onStop={() => command({ t: "play", id: null })} /> : chrome.bar}
            onStop={() => setCommenting(false)}
          />
        )}
      </View>
    </View>
  );
}

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const PALETTE =
  "M22 12C22 6.477 17.523 2 12 2C6.477 2 2 6.477 2 12C2 17.523 6.477 22 12 22C12.842 22 14 22.116 14 21C14 20.391 13.683 19.921 13.369 19.454C12.908 18.772 12.452 18.095 13 17C13.667 15.667 14.778 15.667 16.481 15.667C17.333 15.667 18.333 15.667 19.5 15.5C21.601 15.2 22 13.908 22 12Z";
const PALETTE_LENGTH = 72;
const DOT_LENGTH = 9.5;
const DRAW_MS = 1800;
const PULSE_MS = 1600;

function DrawingDesignIcon() {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(0);
    progress.set(
      withRepeat(withTiming(1, reduced ? { duration: PULSE_MS, easing: Easing.linear } : { duration: DRAW_MS, easing: Easing.inOut(Easing.quad) }), -1, false),
    );
  }, [progress, reduced]);
  const drawn = (length: number) => {
    "worklet";
    return reduced ? 0 : length * (1 - Math.min(1, progress.value / 0.55));
  };
  const outline = useAnimatedProps(() => ({ strokeDashoffset: drawn(PALETTE_LENGTH) }));
  const dot = useAnimatedProps(() => ({ strokeDashoffset: drawn(DOT_LENGTH) }));
  const fade = useAnimatedStyle(() => ({
    // oxlint-disable-next-line milagre-design/opacity-token -- animation: the palette icon's fade-out, not a press or disabled state
    opacity: reduced ? (progress.value < 0.5 ? 1 : 0.45) : progress.value > 0.85 ? 1 - (progress.value - 0.85) / 0.15 : 1,
  }));
  return (
    <Animated.View accessibilityRole="progressbar" accessibilityLabel="Loading the design" style={fade}>
      <Svg width={44} height={44} viewBox="0 0 24 24" fill="none" stroke={colors.ink3} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
        <AnimatedPath d={PALETTE} strokeDasharray={PALETTE_LENGTH} animatedProps={outline} />
        <AnimatedCircle cx={9.5} cy={8.5} r={1.5} strokeDasharray={DOT_LENGTH} animatedProps={dot} />
        <AnimatedCircle cx={16.5} cy={9.5} r={1.5} strokeDasharray={DOT_LENGTH} animatedProps={dot} />
        <AnimatedCircle cx={7} cy={15} r={0.25} strokeDasharray={DOT_LENGTH} animatedProps={dot} />
      </Svg>
    </Animated.View>
  );
}

/**
 * The canvas page from a cache file of its own. It runs only its fixed script (designsCanvasShell's policy allows it
 * by hash), and each design is a frame that runs none, so nothing a design holds can read the phone's files or post
 * to the app. The Expo modules bridge stays off; the app reads only the canvas script's messages, by their shape.
 * When the page reloads (its process was killed), it goes back to the place and zoom it last reported.
 */
export function DesignsCanvas({ ref, onMessage }: { ref: React.RefObject<DomWebViewRef | null>; onMessage: (data: string) => void }) {
  const { colors } = useTheme();
  const revival = useWebViewRevival();
  const place = useRef<unknown>(null);
  const receive = (data: string) => {
    const message = canvasMessage(data);
    if (message?.t === "at") {
      place.current = message;
      return;
    }
    if (message?.t === "ready" && place.current)
      ref.current?.injectJavaScript(`window.milagreCanvas&&window.milagreCanvas.run(${JSON.stringify({ t: "restore", at: place.current })});true;`);
    onMessage(data);
  };
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const prepared = useMemo(() => {
    const page = designsCanvasShell(colors.surface);
    const file = new File(Paths.cache, pageFileName("designs", id, page));
    try {
      file.writeSync(page);
      return { file, uri: file.uri };
    } catch {
      return null;
    }
  }, [id, colors.surface]);
  useEffect(
    () => () => {
      try {
        if (prepared?.file.exists) prepared.file.delete();
      } catch {}
    },
    [prepared],
  );
  if (revival.failed || !prepared)
    return (
      <View style={{ padding: 16 }}>
        <ErrorNotice message="Could not prepare the designs." />
      </View>
    );
  return (
    <DomWebView
      key={revival.key}
      ref={ref}
      source={{ uri: prepared.uri }}
      style={{ flex: 1, backgroundColor: colors.surface }}
      containerStyle={{ flex: 1 }}
      useExpoModulesBridge={false}
      automaticallyAdjustContentInsets={false}
      contentInsetAdjustmentBehavior="never"
      scrollEnabled={false}
      onMessage={(event) => receive(event.nativeEvent.data)}
      onContentProcessDidTerminate={revival.gone}
      onRenderProcessGone={revival.gone}
    />
  );
}
