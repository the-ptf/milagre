import { uploadAttachment, type AttachmentUploadRequest } from "@milagre/shared/attachment-upload";
import { MAX_ATTACHMENT_BYTES } from "@milagre/shared/limits";
import { ANGELO_UPLOAD_SCOPE, type OrchestratorVideo } from "@milagre/shared/orchestrator";
import { retryKind, retrySend } from "@milagre/shared/send-retry";

/** Two minutes at this bitrate stays under the 50 MiB attachment limit. */
export const VIDEO_SECONDS = 120;
export const VIDEO_BITS_PER_SECOND = 2_500_000;
const TYPES = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];

/** MP4 where Chromium can record it, which agents and players open everywhere; WebM otherwise. */
export function recordingType(supported: (type: string) => boolean) {
  return TYPES.find(supported) ?? "";
}

export function videoName(type: string, at: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}.${pad(at.getMinutes())}.${pad(at.getSeconds())}`;
  return `Video ${stamp}.${type.startsWith("video/mp4") ? "mp4" : "webm"}`;
}

export const tooLong = (bytes: number) => bytes > MAX_ATTACHMENT_BYTES;

/** What a refused or missing camera says, and whether the system settings can fix it. */
export function cameraProblem(error: unknown): { message: string; settings: boolean } {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return { message: "Milagre can't use the camera or microphone. Allow both in your system's privacy settings, then try again.", settings: true };
  if (name === "NotFoundError" || name === "OverconstrainedError") return { message: "No camera or microphone was found.", settings: false };
  if (name === "NotReadableError") return { message: "Another app is using the camera. Close it, then try again.", settings: false };
  return { message: error instanceof Error && error.message ? error.message : "The camera didn't start. Try again.", settings: false };
}

/** The payload of a data URL, whose type can carry commas of its own (`codecs=avc1,mp4a.40.2`). */
export const dataUrlBase64 = (url: string) => url.slice(url.indexOf(";base64,") + ";base64,".length);

function base64Of(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(dataUrlBase64(String(reader.result))));
    reader.addEventListener("error", () => reject(new Error("Could not read the video. Record it again.")));
    reader.readAsDataURL(blob);
  });
}

/** Saves a recorded video on this computer's host, where Angelo's task Chat can open it. */
export async function uploadAngeloVideo(file: File, onProgress?: (sent: number, total: number) => void): Promise<OrchestratorVideo> {
  if (tooLong(file.size)) throw new Error("This video is larger than 50 MiB. Record a shorter one.");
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
