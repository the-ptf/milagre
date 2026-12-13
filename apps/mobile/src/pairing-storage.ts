import * as SecureStore from "expo-secure-store";
import { afterFirstUnlockStorage } from "./secure-store-keys";

export const pairingStorage = afterFirstUnlockStorage({
  getItemAsync: SecureStore.getItemAsync,
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }),
  deleteItemAsync: SecureStore.deleteItemAsync,
});
