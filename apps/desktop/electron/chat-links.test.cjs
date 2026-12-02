const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createChatLinks } = require("./chat-links.cjs");

const LINK = "milagre://chat?project=%2FUsers%2Fv%2Fapp&id=12";
const PAIR = `milagre://pair?address=${encodeURIComponent("https://mac.example.com")}&token=${"a".repeat(64)}`;

function fakeApp({ isPackaged = true } = {}) {
  const app = Object.assign(new EventEmitter(), { isPackaged, registered: [] });
  app.setAsDefaultProtocolClient = (scheme) => app.registered.push(scheme) > 0;
  return app;
}
function fakeWindow() {
  const contents = Object.assign(new EventEmitter(), { sent: [], destroyed: false });
  contents.send = (channel, value) => contents.sent.push([channel, value]);
  contents.isDestroyed = () => contents.destroyed;
  return contents;
}
const openUrl = (app, url) => {
  let handled = false;
  app.emit("open-url", { preventDefault: () => (handled = true) }, url);
  return handled;
};

test("a link opened before the window listens waits for it, and the window comes forward", () => {
  const app = fakeApp();
  let focused = 0;
  const links = createChatLinks({ app, argv: ["/Applications/Milagre.app/Contents/MacOS/Milagre"], focus: () => focused++ });
  assert.equal(openUrl(app, LINK), true);
  assert.deepEqual(links.ready(fakeWindow()), [LINK]);
  assert.equal(focused, 1);
  assert.deepEqual(app.registered, ["milagre"]);
});

test("a link opened while the window listens goes straight to it", () => {
  const app = fakeApp();
  let focused = 0;
  const links = createChatLinks({ app, argv: [], focus: () => focused++ });
  const window = fakeWindow();
  assert.deepEqual(links.ready(window), []);
  assert.equal(focused, 0);
  openUrl(app, LINK);
  assert.deepEqual(window.sent, [["deep-link:open-chat", LINK]]);
  assert.equal(focused, 1);
});

test("a link that starts the app on Windows or Linux, or reaches a second launch, is read from its arguments", () => {
  const app = fakeApp();
  const links = createChatLinks({ app, argv: ["milagre.exe", LINK], focus: () => {} });
  app.emit("second-instance", {}, ["milagre.exe", "--flag", LINK]);
  assert.deepEqual(links.ready(fakeWindow()), [LINK, LINK]);
});

test("pairing and other links are left alone", () => {
  const app = fakeApp();
  const links = createChatLinks({ app, argv: [], focus: () => {} });
  assert.equal(openUrl(app, PAIR), false);
  assert.equal(openUrl(app, "https://example.com/chat?id=1"), false);
  assert.deepEqual(links.ready(fakeWindow()), []);
});

test("a reloading window stops taking links until it listens again", () => {
  const app = fakeApp();
  const links = createChatLinks({ app, argv: [], focus: () => {} });
  const window = fakeWindow();
  links.ready(window);
  window.emit("did-start-navigation", {}, "app://index.html", false, true);
  openUrl(app, LINK);
  assert.deepEqual(window.sent, []);
  assert.deepEqual(links.ready(window), [LINK]);
});

test("a development copy does not take the milagre:// scheme from the installed app", () => {
  const app = fakeApp({ isPackaged: false });
  createChatLinks({ app, argv: [], focus: () => {} });
  assert.deepEqual(app.registered, []);
});
