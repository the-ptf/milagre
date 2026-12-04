import { Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Copy01Icon, PlayIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { ipcErrorMessage } from "@milagre/shared/result";
import { terminalCommand } from "@milagre/shared/terminal-command";
import { openTerminal, TerminalRunContext } from "../../lib/terminal-actions";
import { resolveCodeLanguage } from "../../lib/code-languages";
import { diffRows } from "../../lib/message-fences";
import { highlight, isLanguageReady, loadLanguage } from "./highlighter";
import { IconButton } from "../primitives/Button";
import { useCopied } from "../../lib/use-copied";

const ROW_TINT = { add: "bg-[var(--diff-add)]", remove: "bg-[var(--diff-remove)]", context: "" } as const;
const ROW_MARKER = { add: "+", remove: "−", context: " " } as const;
const MARKER_COLOR = { add: "text-diff-add", remove: "text-diff-remove", context: "" } as const;

const NEAR_MARGIN = 800;
const STREAM_SETTLE_MS = 120;

function scrollParent(node: HTMLElement): HTMLElement | null {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

export function CodeBlock({
  code,
  fence,
  diff = false,
  streaming = false,
  label,
  copyCode,
}: {
  code: string;
  fence?: string;
  diff?: boolean;
  streaming?: boolean;
  label?: string;
  copyCode?: string;
}) {
  const rows = useMemo(() => (diff ? diffRows(code) : null), [code, diff]);
  const source = rows ? rows.map((row) => row.text).join("\n") : code;
  const language = resolveCodeLanguage(fence);
  const [, setLoadedCount] = useState(0);
  const { copied, copy } = useCopied(copyCode ?? code);
  const terminalChat = useContext(TerminalRunContext);
  const command = terminalChat && !diff && !streaming ? terminalCommand(fence, copyCode ?? code) : null;
  const [runError, setRunError] = useState("");
  const languageReady = language !== undefined && isLanguageReady(language);

  const frame = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node || near) return;
    const root = scrollParent(node);
    const area = root?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    const rect = node.getBoundingClientRect();
    if (rect.bottom > area.top - NEAR_MARGIN && rect.top < area.bottom + NEAR_MARGIN) {
      setNear(true);
      return;
    }
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { root, rootMargin: `${NEAR_MARGIN}px 0px` },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near || !language || languageReady) return;
    let live = true;
    loadLanguage(language).then(
      () => {
        if (live) setLoadedCount((count) => count + 1);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [near, language, languageReady]);

  const [settled, setSettled] = useState(source);
  useEffect(() => {
    if (!streaming || settled === source) return;
    const timer = window.setTimeout(() => setSettled(source), STREAM_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [streaming, source, settled]);
  const target = streaming ? settled : source;

  const highlighted = useMemo(() => (near && language && languageReady ? highlight(target, language) : undefined), [near, target, language, languageReady]);
  let lines = highlighted;
  let tail: string | undefined;
  if (highlighted && target !== source) {
    const complete = target.lastIndexOf("\n");
    if (rows || complete < 0 || !source.startsWith(target)) lines = undefined;
    else {
      lines = highlighted.slice(0, target.slice(0, complete).split("\n").length);
      tail = source.slice(complete + 1);
    }
  }

  return (
    <div ref={frame} className="markdown-code my-2 overflow-hidden rounded-control border border-line bg-inset">
      <div className="flex h-7 items-center justify-between border-b border-line pr-1.5 pl-3 text-11 text-ink-3">
        <span className="font-mono">{label ?? (fence?.toLowerCase() || "text")}</span>
        <span className="flex items-center">
          {terminalChat && command && (
            <IconButton
              label={runError ? `Couldn't run in Terminal: ${runError}` : "Run in Terminal"}
              icon={PlayIcon}
              size={24}
              onClick={() => {
                setRunError("");
                openTerminal(terminalChat, undefined, command).catch((error) => setRunError(ipcErrorMessage(error)));
              }}
            />
          )}
          <IconButton label={copied ? "Copied" : "Copy code"} icon={copied ? Tick02Icon : Copy01Icon} size={24} onClick={copy} />
        </span>
      </div>
      {rows ? (
        <pre className="overflow-x-auto py-1.5 font-mono text-[length:var(--code-size)] leading-[1.6]">
          <code className="block min-w-max">
            {rows.map((row, index) => (
              <span key={index} className={`flex pr-3 ${ROW_TINT[row.kind]}`}>
                <span aria-hidden className={`w-6 shrink-0 select-none text-center ${MARKER_COLOR[row.kind]}`}>
                  {ROW_MARKER[row.kind]}
                </span>
                <span className="whitespace-pre">
                  {lines?.[index]
                    ? lines[index].map((token, tokenIndex) => (
                        <span key={tokenIndex} className={token.className}>
                          {token.content}
                        </span>
                      ))
                    : row.text || "\u200b"}
                </span>
                {index < rows.length - 1 && "\n"}
              </span>
            ))}
          </code>
        </pre>
      ) : (
        <pre className="overflow-x-auto px-3 py-2 font-mono text-[length:var(--code-size)] leading-[1.6]">
          <code>
            {lines
              ? lines.map((line, index) => (
                  <Fragment key={index}>
                    {index > 0 && "\n"}
                    {line.map((token, tokenIndex) => (
                      <span key={tokenIndex} className={token.className}>
                        {token.content}
                      </span>
                    ))}
                  </Fragment>
                ))
              : code}
            {tail !== undefined && `\n${tail}`}
          </code>
        </pre>
      )}
    </div>
  );
}
