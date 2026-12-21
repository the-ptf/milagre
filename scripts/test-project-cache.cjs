const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { useAsyncMiddleware } = require("./async-middleware.cjs");
const { checkProcess, evaluateIn, runCheck, tempProfile } = require("./electron-check.cjs");

const data = `
const stateFor = (name) => ({ next_id: 4, projects: { 1: { id: 1, name } },
  worktrees: { 1: { id: 1, project_id: 1, name: 'main', path: '/' + name } },
  sessions: { 2: { id: 2, worktree_id: 1, agent_name: name, title: name + ' Chat', provider: 'claude', status: 'Idle' } },
  messages: [{ id: 3, session_id: 2, role: 'user', body: name + ' message', context: { kind: 'delegation', from: '/' + name + '#2', fromLabel: 'Linked source' } }], tasks: {} });
const projectFor = (path, title = path.slice(1)) => ({ path, name: path.slice(1), state: stateFor(title) });
window.requests = [];
window.hold = false;
window.request = (host, path) => window.hold ? new Promise((resolve, reject) => window.requests.push({ host, path, resolve, reject })) : Promise.resolve(projectFor(path));
window.finish = (path, title, host) => {
  const index = window.requests.findIndex(request => request.path === path && (!host || request.host === host));
  if (index < 0) throw new Error('No request for ' + path);
  window.requests.splice(index, 1)[0].resolve(projectFor(path, title));
};
window.fail = path => { const index = window.requests.findIndex(request => request.path === path); window.requests.splice(index, 1)[0].reject(new Error('Offline')); };
`;
const desktop = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { updateSettings } from '/src/lib/settings';
import '/src/styles.css';
${data}
updateSettings({ chatList: 'grouped' });
window.milagre = new Proxy({
  readContextSettings: async () => ({ buttonThreshold: 70, autoThreshold: 85, autoCompact: false }),
  simulators: { list: async ({ chatId }) => ({ chatId, supported: false, devices: [], attached: [], available: [] }) },
  getRuntimeConnection: async () => ({ connected: true }),
  getAgentPorts: async () => ({}),
  getRuns: async () => ({ seq: 0, runs: {} }),
  getLinkedWork: async () => ({ delegations: [], negotiations: [], receiveOnly: [] }),
  getCurrentProject: async () => projectFor('/alpha'),
  switchProject: path => window.request('desktop', path),
  listRecentProjects: async () => ['alpha', 'beta', 'gamma'].map(name => ({ path: '/' + name, name })),
  listNamedLinks: async () => [],
  listProjects: async () => [],
  // The sidebar lists every Project's chats from this read, which resolves at once; only switching is held.
  readProject: async path => ({ path, name: path.slice(1), state: stateFor(path.slice(1)) }),
  listBranches: async () => ['main'],
  listEditors: async () => [],
  getCachedUsage: async () => ({ providers: [] }),
  readUsage: async () => ({ providers: [] }),
  getUpdateState: async () => ({ status: 'idle' }),
}, { get(target, key) { return target[key] ?? (String(key).startsWith('on') ? () => () => {} : async () => null); } });
const { default: App } = await import('/src/App');
createRoot(document.getElementById('root')).render(<App />);
`;
const mobile = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SessionProvider, useSession } from '/@fs/${path.resolve("apps/mobile/src/session.tsx")}';
import { ProjectNavigation } from '/@fs/${path.resolve("apps/mobile/src/project-navigation.tsx")}';
import { allComputers } from '/@fs/${path.resolve("apps/mobile/src/all-computers.tsx")}';
window.allComputers = allComputers;
${data}
window.makeClient = host => ({
  url: host.address,
  live: (_scope, { onStatus }) => { onStatus?.(true); return { close() {} }; },
  recentScopes: async () => [{ path: '/alpha', name: 'alpha' }, { path: '/beta', name: 'beta' }],
  open: async path => ({ project: await window.request(host.address, path), runs: { runs: {}, seq: 0 } }),
  call: async (method, args) => method === 'project:recent' ? [{ path: '/alpha', name: 'alpha' }, { path: '/beta', name: 'beta' }] : method === 'project:open' ? { path: args[0] } : null,
  snapshot: async path => ({ project: await window.request(host.address, path), runs: { runs: {}, seq: 0 } }),
  preview: async path => { const project = await window.request(host.address, path); return window.compactPreviews ? { previewOnly: true, project: { ...project, state: { ...project.state, messages: project.state.messages.map(message => ({ ...message, body: '' })) } }, runs: { runs: {}, seq: 0 } } : { project, runs: { runs: {}, seq: 0 } }; },
  runs: async () => ({ runs: {}, seq: 0 }),
});
function Screen() {
  window.session = useSession();
  const [shown, setShown] = useState(true);
  window.drawer = setShown;
  return shown ? <ProjectNavigation onNavigate={() => {}} /> : null;
}
createRoot(document.getElementById('root')).render(<SessionProvider><Screen /></SessionProvider>);
`;
const native = `
import React from 'react';
export const Alert = { alert: () => {}, prompt: () => {} };
export const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
export const Platform = { OS: 'ios' };
export const StyleSheet = { create: value => value, hairlineWidth: 1 };
export const View = ({ children }) => <div>{children}</div>;
export const KeyboardAvoidingView = View;
export const Text = ({ children }) => <span>{children}</span>;
export const Pressable = ({ children, onPress, accessibilityLabel, disabled }) => <button aria-label={accessibilityLabel} onClick={onPress} disabled={disabled}>{typeof children === "function" ? children({ pressed: false }) : children}</button>;
export const RefreshControl = () => null;
export const FlatList = ({ data, renderItem, ListEmptyComponent, keyExtractor }) => <div>{data.length ? data.map(item => <div key={keyExtractor(item)}>{renderItem({ item })}</div>) : ListEmptyComponent}</div>;
`;
const ui = `
import React from 'react';
export const colors = {}; export const styles = {};
export const useStyles = () => new Proxy({}, { get: () => ({}) });
export const ErrorNotice = ({message}) => <span>{message}</span>;
export const Field = ({value, onChangeText, label}) => <input aria-label={label} value={value} onChange={e => onChangeText(e.target.value)} />;
export const IconButton = ({label, onPress}) => <button aria-label={label} onClick={onPress} />;
export const CircleButton = IconButton;
export const Chip = ({label, selected, onPress}) => <button role="checkbox" aria-checked={!!selected} onClick={onPress}>{label}</button>;
export const EmptyState = ({title, action}) => <div>{title}{action && <button onClick={action.onPress}>{action.title}</button>}</div>;
export const PageScroll = ({children}) => <div>{children}</div>;
export const SheetHeader = ({title, leading, trailing}) => <div><h1>{title}</h1>{leading}{trailing}</div>;
export const PullDown = ({children, label, onPress}) => <div role="button" aria-label={label} onClick={onPress}>{children}</div>;
export const SectionLabel = ({children}) => <span>{children}</span>;
export const Toast = ({text}) => <span>{text}</span>;
export const DISABLED_OPACITY = { row: 0.4 };
export const PRESSED_OPACITY = 0.6;
export const pressStyle = () => ({});
export const announce = () => {};
export const useAnnounce = () => {};
`;
const stubs = {
  "react-native": native,
  "./primitives/sheet": "import { createContext } from 'react'; export const OwnHeader = createContext(false);",
  "./primitives/header-action-group": "import { createContext } from 'react'; export const HeaderActionAxis = createContext('row');",
  "./client": "export const createClient = host => window.makeClient(host);",
  "./fleet-setting": "export const useFleetSetting = () => [false, () => {}];",
  "./fleet-native": 'export const useRefreshFleet = () => {}; export const fleetStatus = async () => "none";',
  "./relay-native": "export const relayRuntime = {}; export const pauseFleetTransports = () => {};",
  "./routes-native":
    'export const lanRoutes = { set() {}, forget() {}, checkAll() {}, subscribe: () => () => {}, kind: () => "remote", view: () => ({ current: () => null, subscribe: () => () => {} }) }; export const learnRoutes = async () => {};',
  "./hosts-native":
    "window.savedHostList = []; export const savedHosts = { list: async () => window.savedHostList.slice(), save: async host => { window.savedHostList = [...window.savedHostList.filter(saved => saved.id !== host.address), { id: host.address, lastUsed: 1, ...host }]; } }; export const savedNavigation = { read: async () => null }; export const readPermission = async () => null; export const savePermission = async () => {}; export const savedChatDefaults = { subscribe: () => () => {}, version: () => 0, readModel: () => null, loadModel: async () => null, saveModel: async () => {}, readTarget: () => null, loadTarget: async () => null, saveTarget: async () => {}, readLastProject: () => null, loadLastProject: async () => null, saveLastProject: async () => {}, readLastComputer: () => null, loadLastComputer: async () => null, saveLastComputer: async () => {}, readOriginComputer: () => null, loadOriginComputers: async () => {}, saveOriginComputer: async () => {} }; export const useChatDefaultsVersion = () => 0; export const savedProjectOrder = { apply: async (_host, projects) => projects, save: async () => {} }; const noFolds = new Set(); export const savedHiddenProjects = { hidden: () => noFolds, load: async () => noFolds, apply: async (_host, projects) => projects, setHidden: async () => {} }; export const savedFoldedProjects = { subscribe: () => () => {}, folded: () => noFolds, loaded: () => true, load: async () => {}, toggle: async () => {} }; export const savedChatPins = { subscribe: () => () => {}, version: () => 0, pins: () => ({}), load: async () => {}, set: async () => {} };",
  "./live": "export const syncProject = () => () => {};",
  "./workspace-tabs-store": "export const useWorkspaceTabs = () => [false, () => {}]; export const tabSet = () => ({ tabs: [], active: null });",
  "./ui": ui,
  "./theme":
    "export const useTheme = () => ({ colors: new Proxy({}, { get: (_, key) => String(key) }), scheme: 'light', settings: {}, set() {} }); export const inkFor = (colors, tone) => ['ink', 'ink2', 'ink3'].includes(tone) ? colors[tone] : colors[tone + 'Ink']; export const fonts = { mono: 'monospace' }; export const createStylesHook = () => () => new Proxy({}, { get: () => ({}) });",
  "./primitives/tap": "export const tap = () => {};",
  "./primitives/toast":
    'export const BottomToast = ({ text, action }) => <div role="status">{text}{action ? <button aria-label={action.label} onClick={action.onPress} /> : null}</div>;',
  "./primitives/glass-surface": "export const GlassSurface = () => null;",
  "@sbaiahmed1/react-native-blur": "export const LiquidGlassView = ({ children }) => <div>{children}</div>;",
  "expo-router":
    "import { useEffect } from 'react'; export const useFocusEffect = effect => useEffect(effect, [effect]); export const useIsFocused = () => true; export const Stack = { Screen: () => null };",
  "expo-linking": "export const openURL = async () => {};",
  "expo-clipboard": "export const setStringAsync = async () => {};",
  "expo-file-system":
    "export class Directory { exists = false; create() {} } export class File { exists = false; async text() { return ''; } create() {} write() {} async move() {} } export const Paths = { document: '' };",
  "expo-crypto": "export const CryptoDigestAlgorithm = { SHA256: 'SHA-256' }; export const digestStringAsync = async (_algorithm, value) => value;",
  "react-native-safe-area-context": "export const useSafeAreaInsets = () => ({ top: 0, bottom: 0 });",
  "react-native-gesture-handler":
    "const chain = () => new Proxy(() => chain(), { get: () => () => chain() }); export const Gesture = { Pan: chain, Tap: chain, Exclusive: () => chain() }; export const GestureDetector = ({ children }) => children;",
  "react-native-reanimated":
    "import React from 'react'; const View = ({ children, accessibilityLabel, onLayout }) => <div aria-label={accessibilityLabel} ref={onLayout ? (node => node && onLayout({ nativeEvent: { layout: {} } })) : undefined}>{children}</div>; export default { View }; export const useAnimatedStyle = fn => fn(); export const useSharedValue = value => ({ get: () => value, set() {} });",
  "react-native-worklets": "export const scheduleOnRN = (fn, ...args) => fn(...args);",
  "./chat-list-controls":
    "export const useControlsBottomInset = () => 50 + 36; export const useControlsVisibility = () => ({ hidden: false, onScroll() {}, reveal() {} }); export const ChatListControls = () => null;",
  "./chat-list-header": "export const ChatListToolbar = () => null; export const SearchButton = () => null; export const ChatListSearchField = () => null;",
  "./computer-actions": "export const isDesktopComputer = name => /studio|mini|imac/i.test(name);",
  "./chat-display-setting": "export const useChatList = () => ['grouped', () => {}];",
  "./status-indicators": "export const ChatMarkIcon = () => null;",
  "./orchestrator-row": "export const OrchestratorRow = () => null;",
  "./icons": "export const Icon = () => null; export const SpinnerRing = () => null; export const LinearLogo = () => null;",
  "./loading-logo": "export const LoadingLogo = () => null;",
  "./app/settings": "export const SettingsView = () => null;",
  "./app/notifications": "export const NotificationsView = () => null;",
  "./usage-section": "export const UsageSection = () => null;",
  "./project-icon": "export const ProjectIcon = () => null; export const ChatsHomeIcon = () => null; export const ProjectIcons = () => null;",
  "./project-search": "export const ProjectSearch = () => null;",
  "./snooze-setting": "export const useSnoozeMinutes = () => [60, () => {}]; export const useSnoozePresets = () => [[], () => {}];",
  "./chat-actions": "export const chatMenu = () => []; export const runChatAction = async () => {};",
  "./settle-flight": "export const SettledCount = ({ count }) => <span>{count}</span>;",
  "./chat-swipe-row":
    "export const ChatSwipeRow = ({ children }) => children; export const hideRevealed = () => {}; export const ClosesLeftContext = { Provider: ({ children }) => children };",
  "./offline-tray": "export const WaitingLabel = () => null;",
  "./split-context": "export const useSplit = () => ({ widthClass: 'compact' }); export const useSplitLayout = () => ({ widthClass: 'compact' });",
  "./confirm-store": "export const confirm = async () => true; export const confirmSheet = () => {};",
  "./attention": "export const AttentionDot = () => null; export const useAttention = () => [];",
  "./update-sheet": "export const UpdateSettingsBadge = () => null;",
  "./app-version": 'export const appVersionLine = () => "1.0";',
  "./chat-row-store":
    "export const useChatRowShow = () => ({ computer: true, pullRequests: true, linearIssue: true, branch: true, diff: false, lastActivity: false }); export const saveChatRowShow = () => {}; export const useActivityClock = () => Date.now();",
};

async function browserChecks() {
  const { app, BrowserWindow } = require("electron");
  tempProfile(app, "milagre-project-cache-");
  setTimeout(() => {
    console.error("Project cache check timed out");
    app.exit(1);
  }, 90_000).unref();
  await app.whenReady();
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    show: true,
    webPreferences: { backgroundThrottling: false },
  });
  const errors = [];
  window.webContents.on("console-message", (event) => {
    if (event.level === "error") {
      errors.push(event.message);
      console.error(event.message);
    }
  });
  const evaluate = evaluateIn(window);
  async function waitFor(source) {
    for (let i = 0; i < 240; i++) {
      if (await evaluate(source)) return;
      await delay(25);
    }
    throw new Error("Timed out: " + source);
  }
  async function click(label) {
    const selector = `[aria-label=${JSON.stringify(label)}]`;
    await waitFor(`!!document.querySelector(${JSON.stringify(selector)})`);
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }
  const contains = (text) => `document.body.textContent.includes(${JSON.stringify(text)})`;
  const sidebar = (text) => `document.querySelector('aside')?.textContent.includes(${JSON.stringify(text)})`;
  async function switchTo(_current, next) {
    const target = `document.querySelector('[data-sidebar-scope="/${next}"] [data-scope-action]')`;
    await waitFor(`!!${target}`);
    await evaluate(`${target}.click()`);
  }
  async function screenshot(name) {
    if (!process.env.MILAGRE_SCREENSHOT_DIR) return;
    fs.mkdirSync(process.env.MILAGRE_SCREENSHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.MILAGRE_SCREENSHOT_DIR, name + ".png"), (await window.webContents.capturePage()).toPNG());
  }
  try {
    await window.loadURL(process.argv[2] + "desktop");
    await waitFor(sidebar("alpha Chat"));
    await waitFor('!document.querySelector(".startup-splash-screen")');
    await switchTo("alpha", "beta");
    await waitFor(sidebar("beta Chat"));
    await evaluate("window.hold = true");
    await switchTo("beta", "alpha");
    await waitFor(sidebar("alpha Chat"));
    assert.equal(await evaluate("window.requests[0].path"), "/alpha", "cached chats show before refresh resolves");
    await screenshot("desktop-cached-refresh");
    await evaluate(`[...document.querySelectorAll('aside [data-row]')].find(row => row.textContent.includes('alpha Chat')).click()`);
    await waitFor(`!!document.querySelector('[data-linked-message-line] button')`);
    await evaluate(`document.querySelector('[data-linked-message-line] button').click()`);
    await waitFor(`!!document.querySelector('[data-linked-open-chat="/alpha#2"]')`);
    await evaluate(`document.querySelector('[data-linked-open-chat="/alpha#2"]').click()`);

    await click("New chat");
    await evaluate(
      `(() => { const input = document.querySelector('[data-prompt-editor]'); input.value = 'Draft during refresh'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
    );
    await evaluate("window.finish('/alpha', 'Updated alpha')");
    await waitFor(sidebar("Updated alpha Chat"));
    assert.equal(await evaluate(`document.querySelector('[data-prompt-editor]').value`), "Draft during refresh");
    await screenshot("desktop-refreshed");
    await switchTo("alpha", "beta");
    await waitFor(sidebar("beta Chat"));
    await switchTo("beta", "alpha");
    await waitFor(sidebar("Updated alpha Chat"));
    await evaluate("window.finish('/beta', 'Late beta')");
    await delay(100);
    assert.equal(await evaluate(sidebar("Updated alpha Chat")), true, "late response cannot switch back");
    await evaluate("window.fail('/alpha')");
    await waitFor(contains("Offline"));
    assert.equal(await evaluate(sidebar("Updated alpha Chat")), true, "failure preserves cached chats");
    await switchTo("alpha", "gamma");
    assert.equal(await evaluate(sidebar("Updated alpha Chat")), true, "uncached switch waits for its first response");
    await evaluate("window.finish('/gamma', 'First gamma')");
    await waitFor(sidebar("First gamma Chat"));
    console.log("PASS desktop: immediate cached switch, background refresh, draft retention, failure retention, out-of-order navigation and cold open");

    await window.loadURL(process.argv[2] + "mobile");
    await waitFor("!!window.session?.booted");
    await evaluate("window.process = { env: {} }");
    await evaluate("window.session.connect({ address: 'host-one', token: '' }, false)");
    await waitFor(contains("alpha Chat"));
    await waitFor(contains("beta Chat"));
    assert.equal(await evaluate(`!!document.querySelector('[aria-label^="Collapse beta"]')`), true, "another Project's group is open too");
    await evaluate("window.drawer(false)");
    await delay(50);
    await evaluate("window.hold = true; window.drawer(true)");
    await waitFor(contains("alpha Chat"));
    assert.equal(await evaluate(contains("Loading Chats…")), false, "drawer remount renders cached list");
    await waitFor("['/alpha', '/beta'].every(path => window.requests.some(request => request.path === path))");
    await evaluate("window.drawer(false)");
    await delay(50);
    await evaluate("window.drawer(true)");
    await delay(100);
    assert.equal(await evaluate("window.requests.length"), 2, "remount joins the in-flight previews");
    assert.equal(await evaluate(`!!document.querySelector('[aria-label^="Collapse beta"]')`), true, "beta stays open across remounts");
    await evaluate("window.finish('/alpha', 'Fresh alpha')");
    await waitFor(contains("Fresh alpha Chat"));
    assert.equal(await evaluate(contains("beta Chat")), true);
    await evaluate("window.fail('/beta')");
    await waitFor(contains("Could not refresh Chats. Tap to retry."));
    assert.equal(await evaluate(contains("beta Chat")), true);
    await evaluate("[...document.querySelectorAll('button')].find(node => node.textContent.includes('Could not refresh Chats')).click()");
    await waitFor("window.requests.some(request => request.path === '/beta')");
    await evaluate("window.finish('/beta', 'Retried beta')");
    await waitFor(contains("Retried beta Chat"));
    assert.equal(await evaluate("!!window.session.cachedProject('/beta')"), true, "the drawer's read of the current computer seeds the session cache");
    assert.equal(await evaluate("window.requests.some(request => request.path === '/beta')"), false, "no extra preview of beta is needed before opening it");
    await evaluate("window.session.open('/beta'); void 0");
    await waitFor("window.session.snapshot?.project.path === '/beta'");
    assert.equal(await evaluate("window.session.opening.cached"), true, "drawer previews warm foreground navigation");
    await waitFor("window.requests.some(request => request.path === '/beta')");
    await evaluate("window.finish('/beta', 'Opened beta')");
    await waitFor("window.session.opening === null");
    await waitFor("window.requests.some(request => request.host === 'host-one' && request.path === '/alpha')");
    await evaluate("window.finish('/alpha', 'Fresh alpha', 'host-one')");
    await evaluate("window.savedHostList = [{ id: 'host-one', name: 'One', address: 'host-one', token: '', lastUsed: 1 }]");
    await evaluate("window.session.connect({ address: 'host-two', token: '', name: 'Two' }, true)");
    await waitFor("window.requests.some(request => request.host === 'host-two')");
    const alphaOn = (host) => `window.allComputers.viewOf('${host}')?.copies.get('/alpha')?.project.state.sessions[2]?.title`;
    assert.equal(await evaluate(alphaOn("host-two")), undefined, "same path on another computer has no borrowed cache");
    assert.equal(await evaluate(alphaOn("host-one")), "Fresh alpha Chat", "the other computer keeps its answers");
    await evaluate("window.finish('/alpha', 'Other computer', 'host-two')");
    await waitFor(`${alphaOn("host-two")} === 'Other computer Chat'`);
    assert.equal(await evaluate(alphaOn("host-one")), "Fresh alpha Chat", "late response stays with its computer");
    await evaluate("window.session.connect({ address: 'host-one', token: '' }, false)");
    await waitFor(contains("Fresh alpha Chat"));
    await waitFor("window.requests.some(request => request.host === 'host-one' && request.path === '/alpha')");
    await waitFor(`(() => { try { window.finish('/alpha', 'Returned alpha', 'host-one'); } catch {} return ${contains("Returned alpha Chat")}; })()`);
    assert.equal(await evaluate(alphaOn("host-two")), "Other computer Chat", "returning leaves the other computer's answers alone");
    await evaluate("window.drawer(false)");
    await delay(50);
    await evaluate(
      "window.requests.filter(request => request.path !== '/alpha').forEach(request => window.finish(request.path, request.path.slice(1) + ' settled', request.host))",
    );
    await evaluate("void window.allComputers.refreshProject('host-one', '/alpha')");
    await waitFor("window.requests.some(request => request.path === '/alpha')");
    await evaluate(`(() => {
      const index = window.requests.findIndex(request => request.path === '/alpha');
      const project = window.allComputers.viewOf('host-one').copies.get('/alpha').project;
      window.requests.splice(index, 1)[0].resolve({ ...project, state: { ...project.state, sessions: {}, messages: [] } });
    })()`);
    await delay(50);
    await evaluate("window.drawer(true)");
    await waitFor(contains("No Chats yet. Start one with +."));
    assert.equal(await evaluate(contains("Loading Chats…")), false, "an empty list fetched while unmounted is still a loaded cache entry");
    await evaluate("window.drawer(false)");
    await delay(50);
    await evaluate("window.finish('/alpha', 'Warm alpha'); window.hold = false; window.compactPreviews = true");
    await evaluate("window.session.open('/beta')");
    await evaluate("window.session.previewProject('/gamma')");
    assert.equal(await evaluate("window.session.cachedProject('/gamma').previewOnly"), true, "drawer uses the compact response");
    await evaluate("window.hold = true; void window.session.open('/gamma')");
    await waitFor("window.requests.some(request => request.path === '/gamma')");
    assert.equal(await evaluate("window.session.opening.cached"), false, "a list-only preview is never promoted to a transcript");
    assert.equal(await evaluate("window.session.snapshot.project.path"), "/beta");
    await evaluate("window.finish('/gamma', 'Opened gamma')");
    await waitFor("window.session.opening === null");
    await evaluate("window.hold = false; window.session.open('/beta')");
    await evaluate("window.session.previewProject('/gamma')");
    await evaluate("window.hold = true; void window.session.open('/gamma')");
    await waitFor("window.requests.some(request => request.path === '/gamma')");
    assert.equal(await evaluate("window.session.opening.cached"), true, "a compact refresh preserves the previously opened full transcript");
    assert.equal(await evaluate("window.session.snapshot.project.state.messages[0].body"), "Opened gamma message");
    await evaluate("window.finish('/gamma', 'Updated gamma')");
    await waitFor("window.session.opening === null");
    assert.deepEqual(errors, []);
    console.log(
      "PASS mobile: remount cache, request deduplication, background refresh, retry, warm foreground open, computer isolation, empty results and separate summary/transcript caches",
    );
    app.exit(0);
  } catch (error) {
    console.error(error);
    await screenshot("failure").catch(() => {});
    app.exit(1);
  }
}

async function main() {
  const { createServer, transformWithEsbuild } = await import("vite");
  const server = await createServer({
    configFile: path.resolve("apps/desktop/vite.config.ts"),
    server: { host: "127.0.0.1", port: 0 },
    optimizeDeps: { exclude: ["react-native-gesture-handler", "react-native-reanimated", "react-native-worklets"] },
    plugins: [
      {
        name: "project-cache-fixtures",
        enforce: "pre",
        resolveId(id, importer) {
          if (id === "/__cache_desktop.tsx" || id === "/__cache_mobile.tsx") return id;
          if (importer?.includes("/apps/mobile/") && Object.hasOwn(stubs, id)) return "\0cache-stub:" + id + ".tsx";
        },
        async load(id) {
          if (id === "/__cache_desktop.tsx") return desktop;
          if (id === "/__cache_mobile.tsx") return mobile;
          if (id.startsWith("\0cache-stub:"))
            return transformWithEsbuild(stubs[id.slice("\0cache-stub:".length, -4)], id.slice(1), { loader: "tsx", jsx: "automatic" });
        },
        configureServer(server) {
          useAsyncMiddleware(server.middlewares, async (request, response, next) => {
            const match = /^\/__cache\/(desktop|mobile)$/.exec(request.url);
            if (!match) return next();
            response.setHeader("Content-Type", "text/html");
            response.end(
              await server.transformIndexHtml(
                request.url,
                '<html><body><div id="root"></div><script type="module" src="/__cache_' + match[1] + '.tsx"></script></body></html>',
              ),
            );
          });
        },
      },
    ],
  });
  try {
    await server.listen();
    process.exitCode = await checkProcess(__filename, `${server.resolvedUrls.local[0]}__cache/`);
  } finally {
    await server.close();
  }
}
runCheck(browserChecks, main);
