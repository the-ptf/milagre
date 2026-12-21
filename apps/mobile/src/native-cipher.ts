import { AESEncryptionKey, AESSealedData, aesDecryptAsync } from "expo-crypto";

/** Opens a large body off the JavaScript thread: the channel's own cipher runs in JavaScript and freezes the app for about 190 ms per MB. */
export async function openBody(key: Uint8Array, sealed: Uint8Array): Promise<Uint8Array> {
  return aesDecryptAsync(AESSealedData.fromCombined(sealed), await AESEncryptionKey.import(key), { output: "bytes" });
}
