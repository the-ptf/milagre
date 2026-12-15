const OPEN_DOCUMENTS = "milagre:open-documents";
const OPEN_CONNECTORS = "milagre:open-connectors-settings";
const OPEN_ACCOUNTS = "milagre:open-accounts-settings";

export function requestDocumentsPanel(url?: string) {
  window.dispatchEvent(new CustomEvent<string | undefined>(OPEN_DOCUMENTS, { detail: url }));
}

export function onDocumentsPanelRequest(open: (url?: string) => unknown) {
  const handle = (event: Event) => open((event as CustomEvent<string | undefined>).detail);
  window.addEventListener(OPEN_DOCUMENTS, handle);
  return () => window.removeEventListener(OPEN_DOCUMENTS, handle);
}

export function requestConnectorsSettings() {
  window.dispatchEvent(new Event(OPEN_CONNECTORS));
}

export function onConnectorsSettingsRequest(open: () => unknown) {
  window.addEventListener(OPEN_CONNECTORS, open);
  return () => window.removeEventListener(OPEN_CONNECTORS, open);
}

export function requestAccountsSettings() {
  window.dispatchEvent(new Event(OPEN_ACCOUNTS));
}

export function onAccountsSettingsRequest(open: () => unknown) {
  window.addEventListener(OPEN_ACCOUNTS, open);
  return () => window.removeEventListener(OPEN_ACCOUNTS, open);
}
