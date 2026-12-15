import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { IMAGE_ERRORS, IMAGE_TYPES, MAX_ATTACHMENT_BYTES } from "@milagre/shared/limits";
import type { ImageAttachment } from "../model";
import { readImage } from "./usePastedImages";

export type QuickImage = Required<Pick<ImageAttachment, "id" | "name" | "dataUrl">>;

function problemWith(file: File) {
  if (!IMAGE_TYPES.includes(file.type)) return IMAGE_ERRORS.type;
  if (file.size > MAX_ATTACHMENT_BYTES) return IMAGE_ERRORS.size;
  return null;
}

const hasFiles = (transfer: DataTransfer) => Array.from(transfer.types).includes("Files");

export function useQuickImages(max: number) {
  const [images, setImages] = useState<QuickImage[]>([]);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(0);
  const committed = useRef<QuickImage[]>([]);
  const commit = (next: QuickImage[]) => {
    committed.current = next;
    setImages(next);
  };

  /** Reads the usable files in and resolves to the 1-based numbers they take, for `[Image #N]` chips. */
  async function add(files: File[]): Promise<number[]> {
    if (!files.length) return [];
    const problem = files.map(problemWith).find(Boolean);
    const usable = files.filter((file) => !problemWith(file));
    const room = max - committed.current.length;
    setError(problem ?? (usable.length > room ? `Attach at most ${max} images.` : ""));
    if (room <= 0 || !usable.length) return [];
    setReading((count) => count + 1);
    try {
      const read = (await Promise.all(usable.slice(0, room).map(readImage))) as QuickImage[];
      const start = committed.current.length;
      const accepted = read.slice(0, Math.max(0, max - start));
      if (accepted.length < read.length) setError(`Attach at most ${max} images.`);
      commit([...committed.current, ...accepted]);
      return accepted.map((_, index) => start + index + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return [];
    } finally {
      setReading((count) => count - 1);
    }
  }

  return {
    images,
    error,
    /** Photos still being read in, which a send waits for so it doesn't leave them behind. */
    reading: reading > 0,
    add,
    /** The photos as of the last change, ahead of the render that shows them. */
    current: () => committed.current,
    remove: (id: string) => {
      commit(committed.current.filter((image) => image.id !== id));
      setError("");
    },
    clear: () => {
      commit([]);
      setError("");
    },
    /** Puts back a list `current()` gave, as an undo does. */
    restore: (list: QuickImage[]) => {
      commit(list);
      setError("");
    },
    onPaste(event: ClipboardEvent<HTMLElement>) {
      const files = Array.from(event.clipboardData.items)
        .filter((item) => item.kind === "file")
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null);
      if (!files.length) return Promise.resolve([]);
      event.preventDefault();
      return add(files);
    },
    onDragOver(event: DragEvent<HTMLElement>) {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDrop(event: DragEvent<HTMLElement>) {
      if (!hasFiles(event.dataTransfer)) return Promise.resolve([]);
      event.preventDefault();
      return add(Array.from(event.dataTransfer.files));
    },
  };
}
