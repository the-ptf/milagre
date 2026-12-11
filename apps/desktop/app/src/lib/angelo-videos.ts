import { uploadAttachment, type AttachmentUploadRequest } from "@milagre/shared/attachment-upload";
import { MAX_ATTACHMENT_BYTES } from "@milagre/shared/limits";
import { ANGELO_UPLOAD_SCOPE, type OrchestratorVideo } from "@milagre/shared/orchestrator";
import { retryKind, retrySend } from "@milagre/shared/send-retry";

export const tooLong = (bytes: number) => bytes > MAX_ATTACHMENT_BYTES;

/** The payload of a data URL, whose type can carry commas of its own (`codecs=avc1,mp4a.40.2`). */
export const dataUrlBase64 = (url: string) => url.slice(url.indexOf(";base64,") + ";base64,".length);

function base64Of(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(dataUrlBase64(String(reader.result))));
    reader.addEventListener("error", () => reject(new Error("Could not read the video. Attach it again.")));
    reader.readAsDataURL(blob);
  });
}

/** Saves an attached video on this computer's host, where Angelo's task Chat can open it. */
export async function uploadAngeloVideo(file: File, onProgress?: (sent: number, total: number) => void): Promise<OrchestratorVideo> {
  if (tooLong(file.size)) throw new Error(`${file.name} is larger than 50 MiB. Trim it, then attach it again.`);
  const base64 = await base64Of(file);
  const saved = await uploadAttachment(
    async (request: AttachmentUploadRequest) => {
      const result = await retrySend(() => window.milagre.uploadAttachment(request), { retryable: (error) => retryKind(error) !== null });
      if (result.error) throw new Error(result.error.message);
      return result.file ?? null;
    },
    { projectPath: ANGELO_UPLOAD_SCOPE, name: file.name, base64 },
    undefined,
    onProgress,
  );
  return { name: file.name, path: saved.path };
}
