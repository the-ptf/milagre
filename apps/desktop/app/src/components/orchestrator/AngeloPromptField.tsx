import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type Ref } from "react";
import { ANGELO_COMMANDS } from "@milagre/shared/orchestrator";
import { matchingMentionComputers, matchingMentionProjects, mentionedProject } from "@milagre/shared/prompt-mentions";
import { formatComputerMention, formatFileMention, formatProjectMention, promptParts } from "@milagre/shared/prompt-parts";
import { rankSkillMatches } from "@milagre/shared/skill-catalog";
import { insertPromptToken, promptToken } from "../../lib/file-mentions";
import { milagreMention, milagreMentionRows } from "../../lib/milagre-mentions";
import { useOrchestratorNames } from "../../lib/orchestrator-names";
import { useMentionComputers } from "../ChatMentions";
import { PromptMenu, type PromptMenuRow } from "../composer/PromptMenu";
import { PromptEditor, type PromptEditorHandle } from "../PromptEditor";
import { useKnownFiles } from "../useKnownFiles";
import { useProjectFiles } from "../useProjectFiles";
import { useSkills } from "../useSkills";

const SCOPE_ORDER = ["workspace", "bundled", "user"];

/**
 * Angelo's prompt: the main composer's editor with `/` for its commands and skills, and `@` for a Project, a computer,
 * the mentioned Project's files, Paradise or the Browser. ↑ on the first line walks back through what you sent.
 */
export function AngeloPromptField({
  value,
  onChange,
  onKeyDown,
  onPaste,
  onSelect,
  history,
  label,
  placeholder,
  disabled,
  className,
  wrapperClassName = "",
  ref,
}: {
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onPaste: (event: ClipboardEvent<HTMLDivElement>) => void;
  onSelect?: () => void;
  history: readonly string[];
  label: string;
  placeholder: string;
  disabled: boolean;
  className: string;
  wrapperClassName?: string;
  ref?: Ref<PromptEditorHandle>;
}) {
  const editor = useRef<PromptEditorHandle | null>(null);
  const [caret, setCaret] = useState(value.length);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(0);
  const [engaged, setEngaged] = useState(false);
  const browsing = useRef<{ index: number; stash: string } | null>(null);
  const { projects } = useOrchestratorNames();
  const computers = useMentionComputers();
  const project = mentionedProject(value, projects);
  const token = dismissed ? null : promptToken(value, Math.min(caret, value.length));
  const menu = token?.kind ?? null;
  const query = token?.query ?? "";
  const files = useProjectFiles(project?.path ?? "", query, menu === "at" && Boolean(project));
  const known = useKnownFiles(project?.path ?? "", project ? value : "", menu === "at" ? value.slice(token!.start + 1, token!.end) : null);
  const catalog = useSkills(project?.path ?? null, menu === "slash" || /(^|\s)\//.test(value));
  const skills = useMemo(
    () => [
      ...ANGELO_COMMANDS.map((command) => ({ name: command.name, description: command.description, group: "Angelo" })),
      ...catalog.skills
        .map((skill) => ({
          ...skill,
          group: skill.scope === "workspace" ? `${project?.name ?? "Project"} skills` : skill.scope === "bundled" ? "Milagre skills" : "Your skills",
        }))
        .sort((a, b) => SCOPE_ORDER.indexOf(a.scope) - SCOPE_ORDER.indexOf(b.scope)),
    ],
    [project?.name, catalog.skills],
  );
  const skillDescriptions = useMemo(() => new Map(skills.map((skill) => [skill.name.toLowerCase(), skill.description])), [skills]);
  const parts = useMemo(
    () =>
      promptParts(value, {
        skills: skills.map((skill) => skill.name),
        files: (path) => known.known.has(path),
        computers: (name) => computers.some((computer) => computer.name.toLowerCase() === name.toLowerCase()),
        projects: (name) => projects.some((entry) => entry.name.toLowerCase() === name.toLowerCase()),
      }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `known` is a Set that grows in place; `version` counts its growth.
    [value, skills, known.known, known.version, computers, projects],
  );
  const rows: PromptMenuRow[] =
    menu === "slash"
      ? rankSkillMatches(
          skills.map((skill) => ({ key: `skill:${skill.group}:${skill.name}`, name: `/${skill.name}`, desc: skill.description, group: skill.group })),
          query,
          (row) => ({ name: row.name, description: row.desc }),
        )
      : menu === "at"
        ? [
            ...matchingMentionProjects(projects, query).map((entry) => ({
              key: `project:${entry.path}`,
              name: entry.name,
              desc: "Send the work here",
              project: entry.name,
            })),
            ...(computers.length > 1 ? matchingMentionComputers(computers, query) : []).map((computer) => ({
              key: `computer:${computer.id}`,
              name: computer.name,
              desc: computer.self ? "This Mac" : computer.online ? "Online" : "Offline",
              computer: computer.name,
            })),
            ...(project ? files.files.slice(0, 5).map((path) => ({ key: `file:${path}`, name: path.split("/").at(-1) || path, desc: path, path })) : []),
            ...milagreMentionRows(true, query).filter((row) => row.key !== "orchestrator"),
          ]
        : [];

  useEffect(() => {
    setActive(0);
    setEngaged(false);
  }, [menu, query, project?.path]);

  const setRef = (handle: PromptEditorHandle | null) => {
    editor.current = handle;
    if (typeof ref === "function") ref(handle);
    else if (ref) ref.current = handle;
  };

  function pick(row: PromptMenuRow) {
    if (!token) return;
    const mention =
      menu === "slash"
        ? row.name
        : row.project
          ? formatProjectMention(row.project)
          : row.computer
            ? formatComputerMention(row.computer)
            : row.path
              ? formatFileMention(row.path)
              : milagreMention(row);
    if (!mention) return;
    if (row.path) known.markKnown(row.path);
    onChange(insertPromptToken(value, token, mention));
    editor.current?.setSelection(token.start + mention.length + 1);
    setDismissed(true);
    editor.current?.focus();
  }

  function recall(event: KeyboardEvent<HTMLDivElement>) {
    const up = event.key === "ArrowUp";
    if ((!up && event.key !== "ArrowDown") || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
    const field = editor.current;
    if (!field || !(up ? field.isCaretOnFirstLine() : field.isCaretOnLastLine())) return false;
    const current = browsing.current;
    if (!current && !up) return false;
    const index = (current?.index ?? history.length) + (up ? -1 : 1);
    if (index < 0) return false;
    event.preventDefault();
    const stash = current?.stash ?? value;
    const next = index < history.length ? (history[index] ?? stash) : stash;
    browsing.current = index < history.length ? { index, stash } : null;
    setDismissed(true);
    onChange(next);
    field.setSelection(next.length);
    return true;
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (menu && rows.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setEngaged(true);
        setActive((current) => (current + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        const row = rows[active] ?? rows[0];
        if (row) pick(row);
        return;
      }
    }
    if (menu && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(true);
      return;
    }
    if (recall(event)) return;
    if (event.key === "Enter" && !event.shiftKey) browsing.current = null;
    onKeyDown(event);
  }

  return (
    <div className={`min-w-0 flex-1 ${wrapperClassName}`}>
      {menu && (
        <PromptMenu
          label={menu === "slash" ? "Commands and skills" : "Projects, computers and files"}
          rows={rows}
          active={active}
          engaged={engaged}
          mentions={menu === "at"}
          groups={!query}
          onActive={setActive}
          onEngaged={setEngaged}
          onPick={pick}
          inside={
            rows.length === 0 && (
              <div className="flex h-8 items-center px-2 text-12 text-ink-3">
                {menu === "slash" && catalog.loading ? "Loading skills…" : `No matches for "${query}"`}
              </div>
            )
          }
          footer={
            menu === "slash" &&
            !project && <div className="mt-1 border-t border-line px-2 pt-1.5 pb-1 text-11 text-ink-3">Mention a Project with @ to see its skills too</div>
          }
        />
      )}
      <PromptEditor
        ref={setRef}
        value={value}
        parts={parts}
        skillDescriptions={skillDescriptions}
        onChange={(next, position) => {
          setCaret(position);
          setDismissed(false);
          onChange(next);
          onSelect?.();
        }}
        onSelect={(position) => {
          setCaret(position);
          onSelect?.();
        }}
        onKeyDown={keyDown}
        onPaste={onPaste}
        disabled={disabled}
        maxHeight={160}
        label={label}
        placeholder={placeholder}
        className={className}
      />
    </div>
  );
}
