import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { File } from "expo-file-system";
import * as Clipboard from "expo-clipboard";
import * as Device from "expo-device";
import { Platform } from "react-native";
import { MAX_FILE_BYTES, MAX_PHOTO_BYTES, type Attachment, type PendingAttachment } from "./attachments";
import { askForMicrophone } from "./voice-recorder";

const RECORDED_VIDEO_SECONDS = 120;

/** UIKit throws instead of opening a camera an iOS simulator doesn't have. */
function needCamera(task: string) {
  if (Platform.OS === "ios" && !Device.isDevice) throw new Error(`This simulator has no camera. Use a phone to ${task}.`);
}

export type PastedImage = { uri: string; width: number; height: number; error?: string };

export function discardPastedImage(image: PastedImage) {
  if (image.uri) {
    try {
      new File(image.uri).delete();
    } catch {}
  }
}

export async function preparePastedImage(image: PastedImage): Promise<Attachment> {
  return pendingPastedImage(image).ready;
}

/** Throws at once for an image the field couldn't read; the pasted file is deleted once the photo is ready or fails. */
export function pendingPastedImage(image: PastedImage): PendingAttachment {
  if (image.error) {
    discardPastedImage(image);
    throw new Error(image.error);
  }
  const pending = pendingPhoto({ ...image, fileName: "Pasted image.png" }, 0);
  return observe({ ...pending, ready: pending.ready.finally(() => discardPastedImage(image)) });
}

const attachmentId = (index: number) => `${Date.now()}-${index}`;
const photoName = (fileName: string | null | undefined, index: number) => (fileName || `Photo ${index + 1}`).replace(/\.[^.]+$/, "") + ".jpg";

function pendingPhoto(asset: { uri: string; width: number; height: number; fileName?: string | null }, index: number): PendingAttachment {
  const id = attachmentId(index);
  const name = photoName(asset.fileName, index);
  return { placeholder: { id, name, uri: asset.uri, image: { id, name } }, ready: preparePhoto(asset, index, id) };
}

function pendingVideo(asset: ImagePicker.ImagePickerAsset, index: number, tooBig?: string): PendingAttachment {
  const file = new File(asset.uri);
  const name = videoName(asset.fileName, index, asset.uri);
  if (file.size > MAX_FILE_BYTES) {
    discardPicked(file);
    throw new Error(`${name} is larger than 50 MiB. ${tooBig ?? "Trim it in Photos, then attach it again."}`);
  }
  const placeholder: Attachment = { id: attachmentId(index), name, uri: asset.uri, video: true };
  return { placeholder, ready: file.base64().then((base64) => ({ ...placeholder, base64 })) };
}

function pendingFile(asset: DocumentPicker.DocumentPickerAsset, index: number): PendingAttachment {
  const file = new File(asset.uri);
  if (file.size > MAX_FILE_BYTES) throw new Error(`${asset.name} is larger than 50 MiB.`);
  const placeholder: Attachment = { id: attachmentId(index), name: asset.name, uri: asset.uri };
  return { placeholder, ready: file.base64().then((base64) => ({ ...placeholder, base64 })) };
}

/** A read nobody waits for anymore (a later asset failed, or the Chat changed) must not surface as an unhandled rejection. */
function observe(pending: PendingAttachment) {
  pending.ready.catch(() => {});
  return pending;
}

/** Checks every picked asset, so each oversized one is discarded, before failing with the first problem. */
function pendingAll<T>(assets: readonly T[], pending: (asset: T, index: number) => PendingAttachment): PendingAttachment[] {
  const results = assets.map((asset, index) => {
    try {
      return pending(asset, index);
    } catch (failure) {
      return failure instanceof Error ? failure : new Error(String(failure));
    }
  });
  for (const result of results) if (!(result instanceof Error)) observe(result);
  const failed = results.find((result) => result instanceof Error);
  if (failed) throw failed;
  return results as PendingAttachment[];
}

const readyAttachments = (pending: readonly PendingAttachment[]) => Promise.all(pending.map((item) => item.ready));

export async function pickAttachments(kind: "photos" | "camera" | "files" | "paste"): Promise<Attachment[]> {
  return readyAttachments(await pickPendingAttachments(kind));
}

/** Returns as soon as the system picker closes; each attachment's data is still being read. */
export async function pickPendingAttachments(kind: "photos" | "camera" | "files" | "paste"): Promise<PendingAttachment[]> {
  if (kind === "paste") {
    const image = await Clipboard.getImageAsync({ format: "png" });
    if (!image) throw new Error("Copy an image first, then allow paste access if asked. You can also choose it from Photo Library.");
    return [observe(pendingPhoto({ uri: image.data, width: image.size.width, height: image.size.height, fileName: "Pasted image.png" }, 0))];
  }
  if (kind === "photos" || kind === "camera") {
    if (kind === "camera") needCamera("take a photo");
    if (kind === "camera" && !(await ImagePicker.requestCameraPermissionsAsync()).granted) throw new Error("Allow camera access in Settings to take a photo.");
    const result =
      kind === "camera"
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"] })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ["images", "videos"],
            allowsMultipleSelection: true,
            selectionLimit: 0,
            // iOS exports 720p H.264 MP4. Android keeps the picked video's format.
            videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
          });
    if (result.canceled) return [];
    return pendingAll(result.assets, (asset, index) => (asset.type === "video" ? pendingVideo(asset, index) : pendingPhoto(asset, index)));
  }
  const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: true });
  if (result.canceled) return [];
  return pendingAll(result.assets, pendingFile);
}

/** Records one video with the system camera, sound included, after asking for the camera and the microphone. */
export async function recordVideo(): Promise<Attachment[]> {
  needCamera("record a video");
  if (!(await ImagePicker.requestCameraPermissionsAsync()).granted) throw new Error("Allow camera access in Settings to record a video.");
  if (!(await askForMicrophone()).granted) throw new Error("Allow microphone access in Settings to record a video with sound.");
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["videos"],
    videoMaxDuration: RECORDED_VIDEO_SECONDS,
    // Medium keeps two minutes under the 50 MiB limit on iOS. Android records at the camera app's quality.
    videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium,
  });
  if (result.canceled) return [];
  return readyAttachments(pendingAll(result.assets, (asset, index) => pendingVideo(asset, index, "Record a shorter one.")));
}

/** Keep the picked name but use the exported file's extension; Android does not transcode every format to MP4. */
function videoName(fileName: string | null | undefined, index: number, uri = "") {
  const extension = /\.([a-z\d]+)$/i.exec(uri.split(/[?#]/)[0] ?? "")?.[1] ?? /\.([a-z\d]+)$/i.exec(fileName ?? "")?.[1] ?? "mp4";
  return `${(fileName || `Video ${index + 1}`).replace(/\.[^.]+$/, "")}.${extension}`;
}

function discardPicked(file: File) {
  try {
    file.delete();
  } catch {}
}

async function preparePhoto(asset: { uri: string; width: number; height: number; fileName?: string | null }, index: number, id: string): Promise<Attachment> {
  const context = ImageManipulator.manipulate(asset.uri);
  let rendered: Awaited<ReturnType<typeof context.renderAsync>> | undefined;
  try {
    context.resize(asset.width > asset.height ? { width: Math.min(asset.width, 1024) } : { height: Math.min(asset.height, 1024) });
    rendered = await context.renderAsync();
    let photo = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.7, base64: true });
    if (((photo.base64?.length || 0) * 3) / 4 > MAX_PHOTO_BYTES) photo = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.35, base64: true });
    if (!photo.base64 || (photo.base64.length * 3) / 4 > MAX_PHOTO_BYTES)
      throw new Error("This photo is too detailed to send here. Use Files to attach the original.");
    const name = photoName(asset.fileName, index);
    return { id, name, uri: photo.uri, image: { id, name, dataUrl: `data:image/jpeg;base64,${photo.base64}` } };
  } finally {
    rendered?.release();
    context.release();
  }
}
