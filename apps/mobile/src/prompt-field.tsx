import { saveLastDictation } from "./last-dictation";
import { useDictationShortcut } from "./dictation-shortcut";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useFocusEffect } from "expo-router";
import * as Font from "expo-font";
import { Pressable, Text, View } from "react-native";
import Animated, { Easing, FadeInDown, ReduceMotion } from "react-native-reanimated";
import type { SkillCatalog } from "@milagre/shared/model";
import { promptParts, type PromptPart } from "@milagre/shared/prompt-parts";
import { MentionStatus } from "./prompt-mention-menu";
import { SuggestionList } from "./prompt-suggestions";
import { useComposerSuggestions } from "./composer-suggestions";
import { rankSkillMatches } from "@milagre/shared/skill-catalog";
import {
  PROMPT_PLACEHOLDER,
  projectsNamed,
  type MentionChat,
  type MentionComputer,
  type MentionProject,
  type ShownPrompt,
  draftComputerMentions,
  draftSelection,
  editImageMentions,
  editShownPrompt,
  shownComputerMention,
  shownProjectMention,
  shownPrompt,
  shownQuoteMention,
  shownSelection,
} from "@milagre/shared/prompt-mentions";
import { ArrowRightToLineIcon } from "./icon-data";
import { Icon } from "./icons";
import { withAlpha } from "@milagre/shared/themes";
import { fileKind, IMAGE_COLOR } from "@milagre/shared/file-kinds";
import { promptSkillAtSelection, promptSkillParts, promptSkillQuery } from "@milagre/shared/prompt-skills";
import type { Client } from "./client";
import { fileQueryAt, mentionPaths, type KnownFiles } from "./file-mentions";
import { useRpc } from "./use-rpc";
import { Field, ListRow, useAnnounce, useStyles } from "./ui";
import { composerLedge, duration, easing, lineHeight, radius, space, type } from "./design-tokens";
import { useTheme } from "./theme";
import { useImagePaste } from "./use-image-paste";
import { useOnScreenReturn, useReturnKey } from "./hardware-keys";
import type { PastedImage } from "./attachment-picker";
import {
  NOTICE_SECONDS,
  provisionalRange,
  correctTake,
  revertTake,
  splitProvisional,
  startTake,
  writeTake,
  type DictationTake,
  type Selection as TextRange,
} from "@milagre/shared/voice-dictation";
import { useVoiceDictation } from "./voice-dictation-hook";
import { useDictationAction } from "./chat-display-setting";

import { ComposerMicrophone } from "./composer-microphone";
import { openComposerVoiceMenu } from "./voice-menu";
import { useFieldSize } from "./dock-room";

const NO_CHATS: readonly MentionChat[] = [];
const micAlone = (mic: ReactNode) => mic;
const NO_COMPUTERS: readonly MentionComputer[] = [];
const NO_PROJECTS: readonly MentionProject[] = [];
const GLYPHS = "MilagreChipGlyphs";
const GLYPH_FONT = { [GLYPHS]: require("../assets/fonts/MilagreChipGlyphs.ttf") };

/** The field shows each chat mention as `@<title>`; the draft keeps `@chat:<id>`. */
function useShownField(marks: readonly PromptPart[], chats: readonly MentionChat[], restore: TextRange | undefined) {
  const shown = useMemo(() => shownPrompt(marks, (id) => chats.find((chat) => chat.id === id)?.title), [marks, chats]);
  const shownRestore = useMemo(() => restore && shownSelection(shown.spans, restore), [restore, shown]);
  return { shown, shownRestore };
}

function draftEdit(draft: string, shown: ShownPrompt, text: string, images: number, quotes: number | undefined, selection: TextRange) {
  const typed = editShownPrompt(draft, shown, text, shownSelection(shown.spans, selection));
  const edit = editImageMentions(draft, typed.value, images, selection, quotes);
  const at = edit.caret ?? typed.caret;
  return { value: edit.value, caret: at === null ? null : { start: at, end: at } };
}

function shownPart(shown: ShownPrompt, part: PromptPart) {
  if (part.kind === "project") return shownProjectMention(part.name);
  if (part.kind === "computer") return shownComputerMention(part.name);
  if (part.kind === "quote") return shownQuoteMention(part.index);
  const span = part.kind === "chat" ? shown.spans.find((item) => item.start === part.start) : undefined;
  return span ? shown.text.slice(span.shownStart, span.shownEnd) : part.text;
}

function glyphColor(part: PromptPart, colors: ReturnType<typeof useTheme>["colors"]) {
  if (part.kind === "image") return IMAGE_COLOR;
  if (part.kind === "file") return fileKind(part.path).color;
  return part.kind === "skill" ? colors.accentInk : colors.ink2;
}

type FieldMarksProps = { marks: readonly PromptPart[]; provisional: Parameters<typeof splitProvisional>[1]; shown: ShownPrompt; glyphs: boolean };
function fieldMarks({ marks, provisional, shown, glyphs }: FieldMarksProps, colors: ReturnType<typeof useTheme>["colors"]) {
  return splitProvisional(marks, provisional).map(({ part, text, provisional: revising }, index) =>
    part.kind === "text" ? (
      <Text key={index} style={revising ? { color: colors.ink2, backgroundColor: colors.hover } : { color: colors.ink }}>
        {text}
      </Text>
    ) : part.kind === "orchestrator" ? (
      <Text key={index} style={{ color: colors.accentInk, backgroundColor: colors.accentTint }}>
        {part.text}
      </Text>
    ) : part.kind === "quote" ? (
      <Text key={index} style={{ color: colors.ink, backgroundColor: colors.hover }}>
        <Text style={glyphs ? { fontFamily: GLYPHS, color: colors.ink2 } : undefined}>{shownPart(shown, part)[0]}</Text>
        {shownPart(shown, part).slice(1)}
      </Text>
    ) : glyphs ? (
      <Text
        key={index}
        style={part.kind === "skill" ? { color: colors.accentInk, backgroundColor: colors.accentTint } : { color: colors.ink, backgroundColor: colors.hover }}
      >
        <Text
          style={{
            fontFamily: GLYPHS,
            color: glyphColor(part, colors),
          }}
        >
          {shownPart(shown, part)[0]}
        </Text>
        {part.kind === "image" ? (
          <>
            {part.text.slice(1, -1)}
            <Text style={{ fontFamily: GLYPHS }}>{part.text.slice(-1)}</Text>
          </>
        ) : (
          shownPart(shown, part).slice(1)
        )}
      </Text>
    ) : (
      <Text
        key={index}
        style={{
          color: colors.accentInk,
          backgroundColor: part.kind === "file" || part.kind === "image" ? withAlpha(colors.accent, 0.14) : colors.accentTint,
        }}
      >
        {shownPart(shown, part)}
      </Text>
    ),
  );
}

function useChipGlyphs() {
  const [ready, setReady] = useState(() => Font.isLoaded(GLYPHS));
  useEffect(() => {
    if (ready) return;
    let live = true;
    Font.loadAsync(GLYPH_FONT)
      .then(() => live && setReady(true))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [ready]);
  return ready;
}

function readMarks(draft: string, options: Parameters<typeof promptParts>[1], lookups: number) {
  return { lookups, parts: promptParts(draft, options) };
}

const openSkills = (scale: number) =>
  scale <= 0
    ? undefined
    : FadeInDown.duration(Math.round(duration.fast * scale))
        .easing(Easing.bezier(...easing.enter))
        .withInitialValues({ opacity: 0, transform: [{ translateY: 6 }] })
        .reduceMotion(ReduceMotion.System);

const FIELD_BOX = { minHeight: 44, paddingHorizontal: 12, paddingVertical: 6 } as const;
/** In the round composer the field sits in a 40 pt row with its text centred. */
const PILL_FIELD_BOX = { minHeight: 40, paddingHorizontal: space.sm, paddingVertical: space.md, textAlignVertical: "center" } as const;
/**
 * Fabric measures a focused input by the text native last reported, and clearing a draft in code (a send that keeps
 * the keyboard up) is synced only after that measure, so the empty pill kept the sent message's height. Empty, it
 * holds one line: its short placeholder.
 */
function fieldStyle(fontSize: number, pill: boolean, empty: boolean, cap: number) {
  const lineHeight = Math.round(fontSize * 1.375);
  const box = pill ? PILL_FIELD_BOX : FIELD_BOX;
  const maxHeight = pill && empty ? Math.max(box.minHeight, lineHeight + 2 * box.paddingVertical) : cap;
  return { fontSize, lineHeight, maxHeight, ...box };
}

/** Native attributed text keeps skill colors in the editable input, including wrapped/scrolled lines. */
export function PromptField({
  client,
  chats = NO_CHATS,
  computers = NO_COMPUTERS,
  currentId,
  projectPath,
  skillScope,
  draft,
  onChangeText,
  onImagePaste,
  commands,
  known,
  attachmentNames,
  quoteTexts,
  quotes,
  images = 0,
  onMention,
  onSubmit,
  onFocus,
  onBlur,
  placeholder = PROMPT_PLACEHOLDER,
  suggestion,
  onAcceptSuggestion,
  chatTitle,
  provider,
  focusRequest = 0,
  onTouchStart,
  renderSurface,
  renderControls = micAlone,
  pill,
  angelo,
}: {
  chats?: readonly MentionChat[];
  computers?: readonly MentionComputer[];
  currentId?: number;
  client: Client;
  projectPath: string;
  skillScope?: string;
  draft: string;
  onChangeText: (value: string) => void;
  onImagePaste?: (image: PastedImage) => void;
  commands?: readonly { name: string; description: string }[];
  known?: KnownFiles;
  attachmentNames?: string[];
  quoteTexts?: string[];
  /** How many quotes the draft holds, so its `[Quote #N]` tokens show as chips. */
  quotes?: number;
  images?: number;
  onMention?: (path: string) => void;
  /** Return on a hardware keyboard; Shift+Return and the on-screen keyboard still add a line. */
  onSubmit?: () => void;
  /** The field took the keyboard (an iPad split gives the keyboard to this pane). */
  onFocus?: () => void;
  /** The field gave the keyboard up. */
  onBlur?: () => void;
  placeholder?: string;
  suggestion?: string;
  onAcceptSuggestion?: (text: string) => void;
  chatTitle?: string;
  provider?: string;
  renderSurface?: (content: ReactNode, suggestions: ReactNode) => ReactNode;
  renderControls?: (mic: ReactNode) => ReactNode;
  pill?: Pill;
  /** Angelo's composer: `@` offers its Projects, `/` your own skills without a Project, and no `@Angelo` row. */
  angelo?: { projects: readonly MentionProject[] };
  /** Each new value takes the keyboard with the caret at the end of the draft (Ask from a message selection). */
  focusRequest?: number;
  /** A finger came down on the field, before it focuses and the keyboard starts to open. */
  onTouchStart?: () => void;
}) {
  const { colors, motionScale, typeScale } = useTheme();
  const styles = useStyles();
  const { inputSize, cap } = useFieldSize(typeScale);
  const paste = useImagePaste(onImagePaste);
  const glyphs = useChipGlyphs();
  const scope = skillScope ?? projectPath;
  const { data, loading, error, refresh } = useRpc<SkillCatalog>(scope || angelo ? client : null, "skills:list", [scope || null]);
  const skillList = data?.skills;
  const skills = useMemo(() => (commands?.length ? [...commands, ...(skillList ?? [])] : skillList), [commands, skillList]);
  const skillNames = useMemo(() => (skills ?? []).map((skill) => skill.name), [skills]);
  const parts = useMemo(() => promptSkillParts(draft, skillNames), [draft, skillNames]);
  const [selection, setSelection] = useState({ start: draft.length, end: draft.length });
  const [focused, setFocused] = useState(false);
  const nameable = computers.length > 1 ? computers : NO_COMPUTERS;
  const mentionProjects = angelo?.projects ?? NO_PROJECTS;
  const typing = (onMention || chats.length || nameable.length || mentionProjects.length) && focused ? fileQueryAt(draft, selection.start)?.query : undefined;
  const lookups = useMentionLookups(client, projectPath, draft, known, typing);
  const { parts: marks } = useMemo(
    () =>
      readMarks(
        draft,
        {
          skills: skillNames,
          files: (path) => !!known?.has(projectPath, path),
          images,
          quotes,
          chats: (id) => chats.some((chat) => chat.id === id && chat.available),
          computers: draftComputerMentions(draft, computers),
          projects: (name) => projectsNamed(name, mentionProjects).length > 0,
        },
        lookups,
      ),
    [draft, skillNames, known, projectPath, lookups, images, quotes, chats, computers, mentionProjects],
  );
  const [requested, setRequested] = useState<{ draft: string; selection: typeof selection } | null>(null);
  const latestDraft = useRef(draft);
  useEffect(() => {
    latestDraft.current = draft;
  }, [draft]);
  useEffect(() => {
    if (!focusRequest) return;
    const end = { start: latestDraft.current.length, end: latestDraft.current.length };
    setRequested({ draft: latestDraft.current, selection: end });
    setSelection(end);
    paste.ref.current?.focus();
  }, [focusRequest, paste.ref]);
  // Until the field has reported a caret, dictation starts after the restored draft.
  const placed = useRef(false);
  useFocusEffect(
    useCallback(() => {
      const value = latestDraft.current;
      const end = { start: value.length, end: value.length };
      setSelection(end);
      setRequested({ draft: value, selection: end });
      placed.current = false;
    }, []),
  );
  const [dictationAction] = useDictationAction();
  const dictatedSend = useRef<{ value: string; projectPath: string; currentId: number | undefined } | null>(null);
  useEffect(() => {
    const pending = dictatedSend.current;
    if (!pending) return;
    dictatedSend.current = null;
    if (pending.value === draft && pending.projectPath === projectPath && pending.currentId === currentId && dictationAction === "send") onSubmit?.();
  });
  const take = useRef<DictationTake | null>(null);
  const [provisional, setProvisional] = useState<TextRange | null>(null);
  function applyEdit({ value, caret }: { value: string; caret: number }) {
    const selection = { start: caret, end: caret };
    setRequested({ draft: value, selection });
    setSelection(selection);
    onChangeText(value);
  }
  const write = (text: string, settled: number) => {
    const current = take.current;
    if (!current) return null;
    const written = writeTake(current, latestDraft.current, text, settled);
    if (!written) return null;
    take.current = written.take;
    setProvisional(provisionalRange(written.take));
    applyEdit(written);
    return written;
  };
  const writeLatest = useRef(write);
  const discardLatest = useRef<() => void>(() => {});
  const dictationScope = JSON.stringify([projectPath, currentId]);
  const delivered = useRef<{ client: Client; scope: string; draft: string } | null>(null);
  const correcting = useRef<{ id: number; take: DictationTake } | null>(null);
  const corrections = useRef(0);
  useEffect(
    () => () => {
      correcting.current = null;
    },
    [],
  );
  const [fixing, setFixing] = useState<string | null>(null);
  const endCorrection = useCallback(() => {
    correcting.current = null;
    setFixing(null);
  }, []);
  useEffect(() => {
    if (correcting.current) endCorrection();
  }, [projectPath, currentId, endCorrection]);
  useEffect(() => {
    const pending = correcting.current;
    if (!pending || draft === pending.take.produced) return;
    endCorrection();
  }, [draft, endCorrection]);
  const dictation = useVoiceDictation(
    (text, anchor, correction) => {
      saveLastDictation(text, correction?.text);
      take.current ??= startTake(latestDraft.current, anchor.selection);
      const written = writeLatest.current(text, text.length);
      take.current = null;
      if (written) delivered.current = { client, scope: dictationScope, draft: written.value };
      const sendAfter = dictationAction === "send";
      const sentFrom = { projectPath, currentId };
      if (!written || !correction) {
        setProvisional(null);
        if (written && sendAfter) dictatedSend.current = { value: written.value, ...sentFrom };
        return;
      }
      const id = (corrections.current += 1);
      correcting.current = { id, take: written.take };
      setFixing(correction.model);
      void correction.text.then((fixed) => {
        const pending = correcting.current;
        if (pending?.id !== id) return;
        endCorrection();
        const corrected = correctTake(pending.take, latestDraft.current, fixed);
        if (corrected) {
          delivered.current = { client, scope: dictationScope, draft: corrected.value };
          applyEdit(corrected);
        }
        if (sendAfter) dictatedSend.current = { value: corrected?.value ?? pending.take.produced, ...sentFrom };
      });
    },
    projectPath ? { client, cwd: projectPath, chatTitle, provider, chatId: currentId } : undefined,
  );
  const partialText = dictation.partial.text;
  const partialSettled = dictation.partial.settled;
  const discardDictation = () => {
    const current = take.current;
    void dictation.cancel();
    take.current = null;
    setProvisional(null);
    if (!current) return;
    const back = revertTake(current, latestDraft.current);
    setRequested({ draft: back.value, selection: back.selection });
    setSelection(back.selection);
    onChangeText(back.value);
  };
  const dictating = dictation.phase !== "idle";
  const startDictation = () => {
    endCorrection();
    const end = draft.length;
    const anchor = placed.current ? selection : { start: end, end };
    take.current = startTake(draft, anchor);
    setProvisional(null);
    void dictation.start({ draft, selection: anchor, attachments: attachmentNames, quotes: quoteTexts });
  };
  const finishWhenRecording = useRef(false);
  const { phase: dictationPhase, stop: stopDictation } = dictation;
  useEffect(() => {
    if (dictationPhase === "idle") finishWhenRecording.current = false;
    if (dictationPhase !== "recording" || !finishWhenRecording.current) return;
    finishWhenRecording.current = false;
    void stopDictation();
  }, [dictationPhase, stopDictation]);
  useDictationShortcut({
    focused: () => focused,
    dictating: () => dictating,
    available: () => dictation.available,
    toggle: () => {
      if (!dictating) startDictation();
      else if (dictationPhase === "recording") void stopDictation();
      else if (dictationPhase === "preparing") finishWhenRecording.current = true;
      else if (dictationPhase === "downloading") discardDictation();
    },
  });

  useEffect(() => {
    writeLatest.current = write;
    discardLatest.current = discardDictation;
  });
  useEffect(() => {
    if (take.current && partialText) writeLatest.current(partialText, partialSettled);
  }, [partialText, partialSettled]);
  useEffect(() => {
    if (!dictating && take.current) discardLatest.current();
  }, [dictating]);
  const { error: dictationError, dismiss: dismissDictationError } = dictation;
  useEffect(() => {
    if (!dictationError || dictationError.kind === "permission") return;
    const timer = setTimeout(dismissDictationError, NOTICE_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [dictationError, dismissDictationError]);
  const [rendered, setRendered] = useState({ draft, parts: marks, restore: selection as typeof selection | undefined });
  // Recoloring after the catalog loads must preserve a selected range. Ordinary edits keep native caret control.
  const changed = rendered.draft !== draft || rendered.parts !== marks;
  const restore = requested?.draft === draft ? requested.selection : changed ? (rendered.draft === draft ? selection : undefined) : rendered.restore;
  if (changed) setRendered({ draft, parts: marks, restore });
  const { shown, shownRestore } = useShownField(marks, chats, restore);
  const name = focused ? promptSkillAtSelection(parts, selection) : null;
  const skill = name ? skills?.find((item) => item.name.toLowerCase() === name) : null;
  const query = focused
    ? promptSkillQuery(
        draft,
        selection,
        (skills ?? []).map((item) => item.name),
      )
    : null;
  const fileToken = focused && !query ? fileQueryAt(draft, selection.start) : null;
  const chooseMention = (mention: string, path?: string) => {
    if (!fileToken) return;
    const suffix = draft.slice(fileToken.end);
    const gap = suffix.startsWith(" ") ? "" : " ";
    const next = `${draft.slice(0, fileToken.start)}${mention}${gap}${suffix}`;
    const caret = fileToken.start + mention.length + 1;
    if (path) onMention?.(path);
    applyEdit({ value: next, caret });
  };
  const choose = (name: string) => {
    if (!query) return;
    const command = `/${name}`;
    const suffix = draft.slice(query.end);
    const [, punctuation = "", whitespace = ""] = /^([.,!?;:()[\]{}]*)(\s?)/.exec(suffix) ?? [];
    const gap = whitespace || " ";
    const next = `${draft.slice(0, query.start)}${command}${punctuation}${gap}${suffix.slice(punctuation.length + whitespace.length)}`;
    const caret = query.start + command.length + punctuation.length + gap.length;
    applyEdit({ value: next, caret });
  };
  const files = useFileSearch(client, projectPath, onMention ? (fileToken?.query ?? null) : null);
  const mentionFiles = onMention ? files : null;
  const menu = useComposerSuggestions({
    client,
    destination: JSON.stringify([client.url, projectPath, skillScope, currentId]),
    skillToken: query,
    skills: query ? rankSkillMatches(skills ?? [], query.query, (item) => item) : [],
    chooseSkill: choose,
    mentionToken: fileToken,
    files: mentionFiles,
    chats,
    computers: nameable,
    currentId,
    angelo,
    chooseMention,
    onSubmit,
  });
  const enter = useReturnKey(paste.ref, menu.onReturn, menu.returnAction);
  const onScreenReturn = useOnScreenReturn(menu.onReturn, menu.returnAction);
  useFieldAnnouncements(dictation.download !== null, skill && !query ? skill : null);

  const mic = (
    <ComposerMicrophone
      dictation={dictation}
      fixing={fixing}
      startDictation={startDictation}
      discardDictation={discardDictation}
      openMenu={() =>
        openComposerVoiceMenu({
          client,
          cwd: projectPath,
          before: delivered.current?.client === client && delivered.current.scope === dictationScope ? delivered.current.draft : "",
          draft,
          selection: placed.current ? selection : { start: draft.length, end: draft.length },
          insert(edit) {
            if (latestDraft.current !== draft) return;
            endCorrection();
            applyEdit(edit);
          },
        })
      }
    />
  );

  const surface = (
    <>
      {suggestion && !draft && !query && !fileToken && onAcceptSuggestion && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Use suggested prompt: ${suggestion}`}
          accessibilityHint="Puts the suggestion in the message field without sending it"
          onPress={() => {
            const end = { start: suggestion.length, end: suggestion.length };
            setRequested({ draft: suggestion, selection: end });
            setSelection(end);
            onAcceptSuggestion(suggestion);
            paste.ref.current?.focus();
          }}
          style={({ pressed }) => ({
            minHeight: 44,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 12,
            marginBottom: 4,
            borderRadius: radius.control,
            borderCurve: "continuous",
            backgroundColor: pressed ? colors.hover : "transparent",
          })}
        >
          <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.ink3, fontSize: inputSize }}>
            {suggestion}
          </Text>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 6,
              paddingVertical: 2,
              borderRadius: radius.control,
              borderCurve: "continuous",
              borderWidth: 1,
              borderColor: colors.lineStrong,
            }}
          >
            <Icon icon={ArrowRightToLineIcon} color={colors.ink3} size={12} />
            <Text style={{ color: colors.ink3, fontSize: type.caption1, fontWeight: "500" }}>Use</Text>
          </View>
        </Pressable>
      )}
      <FieldRow pill={pill} oneLine={fieldStyle(inputSize, true, true, cap).maxHeight} mic={mic} dictate={startDictation} dictating={dictating}>
        <Field
          bare
          {...paste}
          onLayout={() => {
            paste.onLayout();
            enter.attach();
          }}
          label="Message"
          hideLabel
          {...onScreenReturn}
          placeholder={placeholder}
          multiline
          autoCorrect
          spellCheck
          autoCapitalize="sentences"
          onChangeText={(text) => {
            const { value, caret } = draftEdit(draft, shown, text, images, quotes, selection);
            setRequested(caret ? { draft: value, selection: caret } : null);
            if (caret) setSelection(caret);
            onChangeText(value);
          }}
          onSelectionChange={(event) => {
            placed.current = true;
            setSelection(draftSelection(shown.spans, event.nativeEvent.selection));
            setRequested(null);
            setRendered((current) => (current.restore ? { ...current, restore: undefined } : current));
          }}
          selection={shownRestore}
          onFocus={() => {
            paste.onFocus();
            enter.attach();
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => {
            setFocused(false);
            onBlur?.();
          }}
          style={fieldStyle(inputSize, Boolean(pill), !draft, cap)}
        >
          <Text style={{ fontSize: inputSize, color: colors.ink }}>{fieldMarks({ marks, provisional, shown, glyphs }, colors)}</Text>
        </Field>
      </FieldRow>
      {skill && !query ? (
        <View
          style={{
            marginHorizontal: 12,
            marginBottom: 6,
            padding: 12,
            borderRadius: radius.control,
            borderCurve: "continuous",
            backgroundColor: colors.accentTint,
            gap: 4,
          }}
        >
          <Text style={{ color: colors.accentInk, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>/{skill.name}</Text>
          <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{skill.description}</Text>
        </View>
      ) : null}
      {renderControls(mic)}
    </>
  );
  const suggestions = renderPromptSuggestions(query ? "Skills" : fileToken && "Mentions", {
    menu,
    colors,
    motionScale,
    overlay: Boolean(renderSurface),
    loading,
    error,
    refresh,
    mentionFiles,
    muted: styles.muted,
  });
  const render = renderSurface ?? standaloneField;
  return <View onTouchStart={onTouchStart}>{render(surface, suggestions)}</View>;
}

function standaloneField(surface: ReactNode, suggestions: ReactNode) {
  return (
    <>
      {suggestions}
      {surface}
    </>
  );
}

function renderPromptSuggestions(
  label: "Skills" | "Mentions" | null,
  {
    menu,
    colors,
    motionScale,
    overlay,
    loading,
    error,
    refresh,
    mentionFiles,
    muted,
  }: {
    menu: ReturnType<typeof useComposerSuggestions>;
    colors: ReturnType<typeof useTheme>["colors"];
    motionScale: number;
    overlay: boolean;
    loading: boolean;
    error: string;
    refresh: () => void;
    mentionFiles: ReturnType<typeof useFileSearch> | null;
    muted: ReturnType<typeof useStyles>["muted"];
  },
) {
  if (!label) return null;
  let status: ReactNode = null;
  if (label === "Mentions") status = <MentionStatus files={mentionFiles} empty={!menu.items.length} />;
  else if (error && !loading) status = <ListRow title="Could not load skills" subtitle="Tap to retry" chevron={false} onPress={refresh} />;
  else if (loading || !menu.items.length) status = <Text style={[muted, { padding: 12 }]}>{loading ? "Loading skills…" : "No matching skills"}</Text>;
  return (
    <Animated.View
      entering={openSkills(motionScale)}
      style={
        overlay
          ? {
              ...composerLedge,
              paddingBottom: space.xl,
              borderColor: colors.line,
              backgroundColor: colors.surface,
              overflow: "hidden",
            }
          : undefined
      }
    >
      <SuggestionList
        label={label}
        items={menu.items}
        selected={menu.selected}
        menuKey={menu.key}
        onSelect={menu.select}
        style={overlay ? { maxHeight: 180 } : { maxHeight: 180, backgroundColor: colors.surface, borderRadius: radius.card, borderCurve: "continuous" }}
      >
        {status}
      </SuggestionList>
    </Animated.View>
  );
}

/** Read once as the download starts and as a skill is picked, on both platforms (a live region speaks only on Android). */
function useFieldAnnouncements(downloading: boolean, skill: { name: string; description: string } | null) {
  useAnnounce(downloading ? "Downloading the speech model" : null);
  useAnnounce(skill ? `/${skill.name}. ${skill.description}` : null);
}

/** One row instead of controls below the field: `leading` before it, `renderTrailing` after it, given the mic and a way to dictate. */
type Pill = {
  leading: ReactNode;
  renderTrailing: (mic: ReactNode, dictate: () => void, dictating: boolean) => ReactNode;
  /** The text on its own full-width row, the buttons on a row under it: what the pill does once the text wraps. */
  stacked?: boolean;
  onRowHeight?: (height: number) => void;
  onWrap?: () => void;
};

function FieldRow({
  pill,
  oneLine,
  mic,
  dictate,
  dictating,
  children,
}: {
  pill?: Pill;
  oneLine: number;
  mic: ReactNode;
  dictate: () => void;
  dictating: boolean;
  children: ReactNode;
}) {
  if (!pill) return <View>{children}</View>;
  const leading = pill.leading;
  const trailing = pill.renderTrailing(mic, dictate, dictating);
  const row = { flexDirection: "row", alignItems: "center", gap: space.sm } as const;
  return (
    <View style={{ gap: space.sm }}>
      <View onLayout={(event) => pill.onRowHeight?.(event.nativeEvent.layout.height)} style={row}>
        {pill.stacked ? null : leading}
        <View
          onLayout={(event) => {
            if (event.nativeEvent.layout.height > oneLine + 4) pill.onWrap?.();
          }}
          style={{ flex: 1, minWidth: 0, paddingHorizontal: pill.stacked ? space.sm : 0 }}
        >
          {children}
        </View>
        {pill.stacked ? null : trailing}
      </View>
      {pill.stacked ? (
        <View style={[row, { justifyContent: "space-between" }]}>
          {leading}
          {trailing}
        </View>
      ) : null}
    </View>
  );
}

function useMentionLookups(client: Client, root: string, draft: string, known: KnownFiles | undefined, typing: string | undefined) {
  const [answers, setAnswers] = useState(0);
  useEffect(() => {
    if (!known || !root) return;
    const timer = setTimeout(() => {
      // The token under the caret is still being typed; it is looked up once the caret leaves it.
      for (const path of known.unchecked(
        root,
        mentionPaths(draft).filter((item) => item !== typing),
      ))
        void known.lookup(client, root, path).then(() => setAnswers((count) => count + 1));
    }, 150);
    return () => clearTimeout(timer);
  }, [client, root, draft, known, typing]);
  return answers;
}

/** The Project's files matching an `@` query, or nothing while `query` is null. */
function useFileSearch(client: Client, root: string, query: string | null) {
  const [state, setState] = useState<{ client: Client; root: string; query: string; items: string[]; error: string } | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (query === null || !root) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      client
        .call<string[]>("project:files", [root, query])
        .then((items) => !cancelled && setState({ client, root, query, items: items.slice(0, 40), error: "" }))
        .catch((error: Error) => !cancelled && setState({ client, root, query, items: [], error: error.message || "failed" }));
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, root, query, revision]);
  const retry = () => setRevision((value) => value + 1);
  const matches = state?.client === client && state.root === root && state.query === query;
  return matches ? { items: state.items, error: state.error, loading: false, retry } : { items: [], error: "", loading: true, retry };
}
