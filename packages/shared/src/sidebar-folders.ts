export type SidebarFolder = { id: string; name: string; closed: boolean };
export type FolderLayout = { folders: SidebarFolder[]; order: string[]; parents: Record<string, string> };
export type FolderLine = { key: string; folder?: SidebarFolder; parent?: string };
export const emptyLayout = (): FolderLayout => ({ folders: [], order: [], parents: {} });

export function readLayout(raw: string | null): FolderLayout {
  try {
    const value = JSON.parse(raw ?? "null");
    if (
      value &&
      Array.isArray(value.folders) &&
      value.folders.every((f: SidebarFolder) => f && typeof f.id === "string" && typeof f.name === "string") &&
      Array.isArray(value.order) &&
      value.order.every((k: string) => typeof k === "string") &&
      value.parents &&
      typeof value.parents === "object"
    )
      return value;
  } catch {}
  return emptyLayout();
}

export function addFolder(layout: FolderLayout, id: string, name: string): FolderLayout {
  if (!name.trim() || layout.folders.some((folder) => folder.id === id)) return layout;
  return { ...layout, folders: [...layout.folders, { id, name: name.trim(), closed: false }], order: [id, ...layout.order] };
}

export function toggleFolder(layout: FolderLayout, id: string): FolderLayout {
  return { ...layout, folders: layout.folders.map((folder) => (folder.id === id ? { ...folder, closed: !folder.closed } : folder)) };
}

export function folderLines(layout: FolderLayout, keys: string[]): FolderLine[] {
  const folders = new Map(layout.folders.map((folder) => [folder.id, folder]));
  const available = new Set(keys);
  const sorted = [...new Set([...layout.order, ...folders.keys(), ...keys])];
  const children = new Map<string, FolderLine[]>();
  const roots: FolderLine[] = [];
  for (const key of sorted) {
    const folder = folders.get(key);
    if (folder) roots.push({ key, folder });
    else if (available.has(key)) {
      const parent = layout.parents[key];
      if (!parent || !folders.has(parent)) roots.push({ key });
      else {
        const group = children.get(parent) ?? [];
        group.push({ key, parent });
        children.set(parent, group);
      }
    }
  }
  return roots.flatMap((row) => (row.folder && !row.folder.closed ? [row, ...(children.get(row.key) ?? [])] : [row]));
}

export function placeItem(layout: FolderLayout, keys: string[], key: string, target: string | null, edge: "before" | "after" | "inside"): FolderLayout {
  if (!keys.includes(key) || key === target) return layout;
  const folder = layout.folders.find((entry) => entry.id === target);
  if (target && !folder && !keys.includes(target)) return layout;
  if (edge === "inside" && !folder) return layout;
  const parents = { ...layout.parents };
  const parent = edge === "inside" ? target : target && layout.parents[target];
  if (parent) parents[key] = parent;
  else delete parents[key];
  const order = [...new Set([...layout.order, ...layout.folders.map((entry) => entry.id), ...keys])].filter((entry) => entry !== key);
  const at = target && edge !== "inside" ? order.indexOf(target) + Number(edge === "after") : order.length;
  order.splice(at, 0, key);
  return { ...layout, parents, order };
}
