import type { OutboxAttachment } from "@milagre/shared/outbox";
import type { ImageAttachment } from "@milagre/shared/model";
import { formatImageMention, promptParts } from "@milagre/shared/prompt-parts";
import { shiftImageMentions } from "@milagre/shared/prompt-mentions";
import type { Client } from "./client";

export type Attachment = { id: string; name: string; uri: string; image?: ImageAttachment; base64?: string; path?: string; video?: boolean };
import { MAX_ATTACHMENT_BYTES } from "@milagre/shared/limits";
export const MAX_PHOTO_BYTES = MAX_ATTACHMENT_BYTES;
export const MAX_FILE_BYTES = MAX_ATTACHMENT_BYTES;
const uploads = new WeakMap<Attachment, { client: Client; projectPath: string; name: string; base64: string; id: string }>();
type Uploaded = Awaited<ReturnType<Client["upload"]>>;
export type UploadProgress = { sentBytes: number; totalBytes: number };
type Running = { client: Client; projectPath: string; progress: UploadProgress; cancelled: boolean; done: Promise<Uploaded | null> };
const running = new Map<string, Running>();
const preparing = new Set<string>();
const PREPARING: UploadProgress = { sentBytes: 0, totalBytes: 0 };
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const attachmentBase64 = (item: Attachment) => item.image?.dataUrl?.split(",")[1] ?? item.base64;

/**
 * Uploads picked attachments right away, so the composer can show their progress and Send only waits for what is left.
 * An attachment still being read on the phone counts as an upload at 0%, so its chip shows the moment it is picked.
 */
export const attachmentUploads = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  progress: (id: string): UploadProgress | undefined => running.get(id)?.progress ?? (preparing.has(id) ? PREPARING : undefined),
  pending: (items: readonly Attachment[]) => items.some((item) => running.has(item.id) || preparing.has(item.id)),
  prepare(ids: readonly string[]) {
    for (const id of ids) preparing.add(id);
    changed();
  },
  isPreparing: (id: string) => preparing.has(id),
  start(client: Client, projectPath: string, items: readonly Attachment[]) {
    for (const item of items) {
      preparing.delete(item.id);
      const base64 = attachmentBase64(item);
      if (!base64 || (item.path && !item.image) || running.has(item.id)) continue;
      const entry: Running = {
        client,
        projectPath,
        progress: { sentBytes: 0, totalBytes: (base64.length * 3) / 4 },
        cancelled: false,
        done: Promise.resolve(null),
      };
      running.set(item.id, entry);
      const live = () => !entry.cancelled;
      entry.done = client
        .upload(
          projectPath,
          item.name,
          base64,
          (sentBytes, totalBytes) => {
            if (!live()) return;
            entry.progress = { sentBytes, totalBytes };
            changed();
          },
          live,
        )
        .then((uploaded) => {
          if (uploaded.id && live()) uploads.set(item, { client, projectPath, name: item.name, base64, id: uploaded.id });
          return live() ? uploaded : null;
        })
        .catch(() => null)
        .finally(() => {
          if (running.get(item.id) !== entry) return;
          running.delete(item.id);
          changed();
        });
    }
    changed();
  },
  cancel(id: string) {
    const entry = running.get(id);
    if (preparing.delete(id) && !entry) changed();
    if (!entry) return;
    entry.cancelled = true;
    running.delete(id);
    changed();
  },
};
/** A picked attachment the composer can show at once, and the file it becomes once read and resized. */
export type PendingAttachment = { placeholder: Attachment; ready: Promise<Attachment> };
type DraftStore = {
  setAttachments: (update: (current: Record<string, Attachment[]>) => Record<string, Attachment[]>) => void;
  setDrafts: (update: (current: Record<string, string>) => Record<string, string>) => void;
};

/**
 * Adds the placeholders to a Chat's draft with their image mentions, then swaps each for its ready attachment and hands it
 * to `upload`, or drops it and its mention when reading it failed. Resolves with the first failure's message.
 * The draft's chips can't be removed while this runs (the composer disables them during a pick), so a local copy of the
 * list numbers image mentions without waiting for React to commit, and removing a chip shows as a cancelled preparation.
 */
export async function keepPendingAttachments(
  store: DraftStore,
  chatId: string,
  attachments: readonly Attachment[],
  pending: readonly PendingAttachment[],
  upload: (item: Attachment) => void,
) {
  const setHeld = (update: (current: Attachment[]) => Attachment[]) => store.setAttachments((all) => ({ ...all, [chatId]: update(all[chatId] || []) }));
  const setDraft = (update: (current: string) => string) => store.setDrafts((all) => ({ ...all, [chatId]: update(all[chatId] || "") }));
  const added = pending.map((item) => item.placeholder);
  const addedImages = added.filter((item) => item.image).length;
  let list = appendAttachments([...attachments], added);
  attachmentUploads.prepare(added.map((item) => item.id));
  setHeld(() => list);
  if (addedImages) setDraft((current) => appendImageMentions(current, attachments.filter((item) => item.image).length, addedImages));
  const settled = await Promise.allSettled(
    pending.map(async ({ placeholder, ready }) => {
      try {
        const item = await ready;
        if (!attachmentUploads.isPreparing(placeholder.id)) return;
        setHeld((current) => current.map((other) => (other.id === placeholder.id ? item : other)));
        upload(item);
      } catch (failure) {
        attachmentUploads.cancel(placeholder.id);
        const imageIndex = placeholder.image ? list.filter((other) => other.image).findIndex((other) => other.id === placeholder.id) + 1 : 0;
        list = list.filter((other) => other.id !== placeholder.id);
        setHeld((current) => current.filter((other) => other.id !== placeholder.id));
        if (imageIndex > 0) setDraft((current) => shiftImageMentions(current, imageIndex));
        throw failure;
      }
    }),
  );
  const failed = settled.find((result) => result.status === "rejected");
  return failed && (failed.reason instanceof Error ? failed.reason.message : String(failed.reason));
}
export function appendAttachments(current: Attachment[], added: Attachment[]) {
  return [...current, ...added];
}
export function appendImageMentions(draft: string, existingImages: number, addedImages: number): string {
  if (addedImages <= 0) return draft;
  const mentions = Array.from({ length: addedImages }, (_, index) => formatImageMention(existingImages + index + 1)).join(" ");
  const lead = draft.length > 0 && !/\s$/.test(draft) ? " " : "";
  return `${draft}${lead}${mentions} `;
}
export async function prepareAttachments(
  client: Client,
  projectPath: string,
  attachments: Attachment[],
  retry: <T>(upload: () => Promise<T>) => Promise<T> = (upload) => upload(),
) {
  const files: string[] = [];
  const images: ImageAttachment[] = [];
  for (const item of attachments) {
    if (item.path && !item.image) {
      files.push(item.path);
      continue;
    }
    const base64 = attachmentBase64(item);
    if (!base64) throw new Error("Attachment data is missing. Attach the file again.");
    const inFlight = running.get(item.id);
    const early = inFlight?.client === client && inFlight.projectPath === projectPath ? await inFlight.done : null;
    if (early) {
      if (item.image) images.push({ id: item.image.id, name: item.image.name, path: early.path });
      else files.push(early.path);
      continue;
    }
    const saved = uploads.get(item);
    const matches = saved?.client === client && saved.projectPath === projectPath && saved.name === item.name && saved.base64 === base64;
    const reused = matches ? await retry(() => client.reuseUpload(projectPath, saved.id)) : null;
    const uploaded = reused ?? (await retry(() => client.upload(projectPath, item.name, base64)));
    if (uploaded.id) uploads.set(item, { client, projectPath, name: item.name, base64, id: uploaded.id });
    if (item.image) images.push({ id: item.image.id, name: item.image.name, path: uploaded.path });
    else files.push(uploaded.path);
  }
  return { files, images };
}
export async function prepareAnswerImages(client: Client, projectPath: string, images: Record<string, Attachment[]> | undefined) {
  const prepared: Record<string, ImageAttachment[]> = {};
  for (const [id, list] of Object.entries(images ?? {})) if (list.length) prepared[id] = (await prepareAttachments(client, projectPath, list)).images;
  return Object.keys(prepared).length ? prepared : undefined;
}
export function attachmentPrompt(body: string, files: string[]) {
  return files.length ? `${body || "Please review the attached files."}\n\nAttached files:\n${files.join("\n")}` : body || "Describe the attached images.";
}

export function mentionAttachment(root: string, path: string): Attachment {
  if (!root.startsWith("/") || !path || path.startsWith("/") || path.split("/").some((part) => part === ".." || part === "."))
    throw new Error("Mention a file inside the project.");
  const absolute = `${root.replace(/\/$/, "")}/${path}`;
  return { id: `mention:${absolute}`, name: path.split("/").pop()!, uri: absolute, path: absolute };
}
export function addMention(current: Attachment[], root: string, path: string): { next: Attachment[]; error?: string } {
  let item: Attachment;
  try {
    item = mentionAttachment(root, path);
  } catch (failure) {
    return { next: current, error: (failure as Error).message };
  }
  if (current.some((other) => other.path === item.path)) return { next: current };
  return { next: [...current, item] };
}
export function mentionAttachments(body: string, root: string, attached: Attachment[], isFile: (path: string) => boolean) {
  let next = attached;
  for (const part of promptParts(body, { skills: [], files: isFile })) {
    if (part.kind !== "file") continue;
    const result = addMention(next, root, part.path);
    next = result.next;
  }
  return { added: next.slice(attached.length) };
}

export function outboxAttachments(items: Attachment[]): OutboxAttachment[] {
  return items.map((item) => {
    const base64 = item.image?.dataUrl?.split(",")[1] ?? item.base64;
    if (base64 === undefined && !item.path && !item.image?.path) throw new Error(`Attachment data is missing for ${item.name}. Attach it again.`);
    return {
      name: item.name,
      ...(item.image ? { imageId: item.image.id } : {}),
      ...(base64 !== undefined ? { base64 } : { path: item.path ?? item.image?.path }),
    };
  });
}
