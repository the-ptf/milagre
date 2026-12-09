// @ts-check
const APP_LINK = /^milagre:\/\/(?:chat[/?]|fleet\?)/i;

/**
 * Receives `milagre://chat` links opened from outside the app and holds them until a window listens.
 * @param {{
 *   app: Pick<Electron.App, "on" | "isPackaged" | "setAsDefaultProtocolClient">,
 *   argv?: readonly string[],
 *   focus: () => void,
 * }} options
 */
function createChatLinks({ app, argv = process.argv, focus }) {
  /** @type {string[]} */
  const pending = [];
  /** @type {Electron.WebContents | null} */
  let listener = null;
  const watched = new WeakSet();
  /** @param {unknown} url */
  const receive = (url) => {
    if (typeof url !== "string" || !APP_LINK.test(url)) return false;
    if (listener && !listener.isDestroyed()) {
      focus();
      listener.send("deep-link:open-chat", url);
    } else pending.push(url);
    return true;
  };
  app.on("open-url", (event, url) => {
    if (receive(url)) event.preventDefault();
  });
  app.on("second-instance", (_event, args) => args.forEach(receive));
  argv.forEach(receive);
  if (app.isPackaged) app.setAsDefaultProtocolClient("milagre");
  return {
    receive,
    /** The window's listener is up: it takes every link that came before it, and the next ones. @param {Electron.WebContents} contents */
    ready(contents) {
      listener = contents;
      if (!watched.has(contents)) {
        watched.add(contents);
        const forget = () => {
          if (listener === contents) listener = null;
        };
        contents.once("destroyed", forget);
        contents.on("did-start-navigation", (_event, _url, _inPlace, mainFrame) => {
          if (mainFrame) forget();
        });
      }
      const links = pending.splice(0);
      if (links.length) focus();
      return links;
    },
  };
}

/**
 * Restores, shows and focuses the window, for a notification or a link that wants it in front.
 * @param {Electron.BrowserWindow | null} window
 * @param {{ focusApp: () => void }} background
 */
function bringForward(window, background) {
  if (!window) return null;
  if (window.isMinimized()) window.restore();
  window.show();
  background.focusApp();
  window.focus();
  return window;
}

module.exports = { bringForward, createChatLinks };
