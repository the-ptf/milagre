interface Window {
  /** A light trackpad tap on Force Touch Macs (electron/haptics.cjs); does nothing elsewhere. Absent outside Electron. */
  milagreHaptics?: { tap: () => void };
}
