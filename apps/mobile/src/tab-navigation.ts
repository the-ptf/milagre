import { router, type Href } from "expo-router";

/** Back from a Chat to the page under it, the Chats list unless another screen opened it. */
export function backToList() {
  if (router.canGoBack()) router.back();
  else router.replace("/projects");
}

/** Opens a Chat over the Chats list from anywhere, so Back from it lands on the list. */
export function openChat(href: Href) {
  router.dismissTo("/projects");
  router.push(href);
}

/** Opens what a Chats list row or menu leads to: another tab, or a page over the list, which is already showing. */
export function openFromList(href: Href) {
  if (href === "/projects") return;
  if (typeof href === "string" && TAB_PAGES.has(href)) router.navigate(href);
  else router.push(href);
}

const TAB_PAGES = new Set<string>(["/routines", "/pull-requests", "/settings", "/search"]);

/** Shows a tab from anywhere: what is over the tabs closes first, so a Chat never ends up under a second set of tabs. */
export function openTab(href: "/projects" | "/routines" | "/pull-requests" | "/settings" | "/search") {
  router.dismissAll();
  router.navigate(href);
}

/** Opens a Settings page in the Settings tab from anywhere, a Chat or a sheet over it included. */
export function openSettingsPage(href: Href) {
  openTab("/settings");
  if (href !== "/settings") router.push(href);
}
