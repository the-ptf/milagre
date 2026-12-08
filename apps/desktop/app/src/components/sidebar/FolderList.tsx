import { useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { addFolder, folderLines, placeItem, readLayout, toggleFolder } from "@milagre/shared/sidebar-folders";

import { dragFolderItem, type FolderTarget } from "./folder-drag";

export function FolderList({ mode, entries }: { mode: string; entries: { key: string; body: ReactNode }[] }) {
  const storage = "milagre.sidebarFolders." + mode;
  const [layout, setLayout] = useState(() => readLayout(localStorage.getItem(storage)));
  const [name, setName] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<FolderTarget | null>(null);
  const save = (next: typeof layout) => {
    localStorage.setItem(storage, JSON.stringify(next));
    setLayout(next);
  };
  const bodies = new Map(entries.map((entry) => [entry.key, entry.body]));
  const keys = [...bodies.keys()];
  const start = (event: ReactPointerEvent<HTMLElement>, key: string) =>
    dragFolderItem(
      event,
      (target) => {
        setDrag(key);
        setOver(target);
      },
      (target) => {
        if (target) save(placeItem(layout, keys, key, target.key, target.edge));
        setDrag(null);
        setOver(null);
      },
    );
  return (
    <div data-folder-list={mode}>
      {name === null ? (
        <button type="button" className="mx-2 rounded-control px-2 py-1 text-12 text-ink-3 hover:bg-hover" onClick={() => setName("")}>
          New folder
        </button>
      ) : (
        <form
          className="mx-2 flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) {
              save(addFolder(layout, "folder:" + crypto.randomUUID(), name));
              setName(null);
            }
          }}
        >
          <input
            autoFocus
            aria-label="Folder name"
            placeholder="Folder name"
            className="min-w-0 flex-1 rounded-control bg-hover px-2 text-13"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setName(null);
            }}
          />
          <button type="submit" disabled={!name.trim()}>
            Create
          </button>
        </form>
      )}
      {folderLines(layout, keys).map(({ key, folder, parent }) => (
        <div
          key={key}
          data-sidebar-folder-item={key}
          className={`group/folderrow relative ${parent ? "ml-3 border-l border-line" : ""} ${drag && over?.key === key ? (over.edge === "inside" ? "bg-hover" : over.edge === "before" ? "border-t border-accent" : "border-b border-accent") : ""}`}
          data-folder-header={folder ? "" : undefined}
          data-folder-parent={parent}
          onPointerDownCapture={(e) => {
            if (mode === "projects" && layout.order.length && (e.target as HTMLElement).closest("[data-scope-toggle]")) start(e, key);
          }}
        >
          {folder ? (
            <button
              type="button"
              aria-expanded={!folder.closed}
              className="mx-2 flex h-8 items-center gap-2 px-2 text-13 text-ink-2"
              onClick={() => save(toggleFolder(layout, key))}
            >
              {folder.closed ? "▸" : "▾"} {folder.name}
            </button>
          ) : (
            <>
              {bodies.get(key)}
              <button
                type="button"
                data-folder-handle=""
                aria-label={`Drag to move ${mode === "projects" ? "Project" : "Chat"}`}
                className="absolute right-0 top-0 z-10 cursor-grab rounded-control bg-surface px-1 text-ink-3 opacity-0 group-hover/folderrow:opacity-100 focus:opacity-100"
                onPointerDown={(e) => start(e, key)}
              >
                ⠿
              </button>
            </>
          )}
        </div>
      ))}
      {drag && (
        <div className="mx-2 rounded-control border border-line p-2 text-12 text-ink-2" data-sidebar-folder-root="">
          Move to top level
        </div>
      )}
    </div>
  );
}
