import assert from "node:assert/strict";
import test from "node:test";
import { chatOnScreen, chatPanelsHidden, notificationView, keepsRoutinesView, leavesOnEscape, readsOnPick, runPaneRestore, runPaneState } from "./run-pane.ts";

test("keepsRoutinesView holds the view for the Run Chat being opened, by its whole chat key", () => {
  assert.equal(keepsRoutinesView("/code/a#7", "/code/a", 7), true);
  // The same id in another Project (a sidebar click there) opens in the Chat view.
  assert.equal(keepsRoutinesView("/code/a#7", "/code/b", 7), false);
  assert.equal(keepsRoutinesView("/code/a#7", "/code/a", 8), false);
  assert.equal(keepsRoutinesView(null, "/code/a", 7), false);
  assert.equal(keepsRoutinesView("/code/a#7", undefined, 7), false);
});

test("runPaneRestore brings back the Chat the Run Chat replaced, in this Project, a Link or another Project", () => {
  const saved = { projectPath: "/code/a", linkId: null, sessionId: 3, worktreeId: 1 };
  // The Run Chat was in the same Project.
  assert.deepEqual(runPaneRestore(saved, "/code/a#9", "/code/a#9", "/code/a"), { kind: "same", sessionId: 3, worktreeId: 1 });
  // The Run Chat was in another Project: the window switched to it, and switches back.
  assert.deepEqual(runPaneRestore(saved, "/code/b#9", "/code/b#9", "/code/b"), { kind: "project", projectPath: "/code/a", sessionId: 3 });
  assert.deepEqual(runPaneRestore({ ...saved, linkId: "l1" }, "/code/b#9", "/code/b#9", "/code/b"), { kind: "link", linkId: "l1", sessionId: 3 });
  // A new Chat draft (no session) comes back as one.
  assert.deepEqual(runPaneRestore({ ...saved, sessionId: null }, "/code/a#9", "/code/a#9", "/code/a"), { kind: "same", sessionId: null, worktreeId: 1 });
});

test("runPaneRestore leaves a Chat picked since the pane opened", () => {
  const saved = { projectPath: "/code/a", linkId: null, sessionId: 3, worktreeId: 1 };
  assert.equal(runPaneRestore(saved, "/code/a#9", "/code/a#4", "/code/a"), null);
  assert.equal(runPaneRestore(null, "/code/a#9", "/code/a#9", "/code/a"), null);
  assert.equal(runPaneRestore(saved, null, "/code/a#9", "/code/a"), null);
});

test("chatOnScreen counts a Run Chat open in the pane beside its Routine's page as the Chat on screen", () => {
  const at = { projectPath: "/code/a", sessionId: 9 };
  assert.equal(chatOnScreen({ view: "chat", runPane: null, ...at }), "/code/a#9");
  assert.equal(chatOnScreen({ view: "routines", runPane: "/code/a#9", ...at }), "/code/a#9");
  // The pane still opening another Chat, or no pane: nothing on screen.
  assert.equal(chatOnScreen({ view: "routines", runPane: "/code/a#4", ...at }), null);
  assert.equal(chatOnScreen({ view: "routines", runPane: null, ...at }), null);
  assert.equal(chatOnScreen({ view: "orchestrator", runPane: "/code/a#9", ...at }), "/code/a#9");
  assert.equal(chatOnScreen({ view: "orchestrator", runPane: null, ...at }), null);
  assert.equal(chatOnScreen({ view: "settings", runPane: "/code/a#9", ...at }), null);
  assert.equal(chatOnScreen({ view: "chat", runPane: null, projectPath: "/code/a", sessionId: null }), null);
});

test("picking the unread Chat already on screen reads it, a Chat without a Project too", () => {
  const home = "/Users/me/.milagre/chats";
  const onScreen = chatOnScreen({ view: "chat", runPane: null, projectPath: home, sessionId: 4 });
  assert.equal(readsOnPick({ onScreen, picked: `${home}#4`, unread: true }), true);
  assert.equal(
    readsOnPick({ onScreen: chatOnScreen({ view: "chat", runPane: null, projectPath: "/code/a", sessionId: 4 }), picked: "/code/a#4", unread: true }),
    true,
  );
  // Already read: nothing to send.
  assert.equal(readsOnPick({ onScreen, picked: `${home}#4`, unread: false }), false);
  // Another Chat is read by being put on screen (chat:set-open), not here.
  assert.equal(readsOnPick({ onScreen, picked: `${home}#5`, unread: true }), false);
  // Off the Chat view (settings, a Routine's page) the pick is what puts it on screen.
  assert.equal(
    readsOnPick({ onScreen: chatOnScreen({ view: "settings", runPane: null, projectPath: home, sessionId: 4 }), picked: `${home}#4`, unread: true }),
    false,
  );
});

test("runPaneState gives a task's Chat open beside the Orchestrator or its Routine the Changes and PR panel", () => {
  const at = { routineId: null, runPane: "/code/a#9", focusedChatKey: "/code/a#9" };
  assert.deepEqual(runPaneState({ ...at, view: "chat", runPane: null }), { runPaneOpen: false, chatShown: true });
  assert.deepEqual(runPaneState({ ...at, view: "orchestrator" }), { runPaneOpen: true, chatShown: true });
  assert.deepEqual(runPaneState({ ...at, view: "routines", routineId: "r1" }), { runPaneOpen: true, chatShown: true });
  // The board, a Routine's page alone, or a pane still opening another Chat has no Chat to show a PR for.
  assert.deepEqual(runPaneState({ ...at, view: "orchestrator", runPane: null }), { runPaneOpen: false, chatShown: false });
  assert.deepEqual(runPaneState({ ...at, view: "routines" }), { runPaneOpen: false, chatShown: false });
  assert.deepEqual(runPaneState({ ...at, view: "orchestrator", focusedChatKey: "/code/a#4" }), { runPaneOpen: false, chatShown: false });
});

test("Escape leaves the Canvas, Routines, Design library and Pull requests views, but not past a dialog or menu over those pages", () => {
  assert.equal(leavesOnEscape("canvas", false), true);
  assert.equal(leavesOnEscape("routines", true), true);
  assert.equal(leavesOnEscape("design-library", false), true);
  assert.equal(leavesOnEscape("design-library", true), false);
  assert.equal(leavesOnEscape("chat", false), false);
  assert.equal(leavesOnEscape("orchestrator", false), false);
  assert.equal(leavesOnEscape("pull-requests", false), true);
  assert.equal(leavesOnEscape("pull-requests", true), false);
});

test("the Chat panel buttons hide on the Orchestrator's board and on Pull requests", () => {
  assert.equal(chatPanelsHidden("orchestrator", false), true);
  assert.equal(chatPanelsHidden("orchestrator", true), false);
  assert.equal(chatPanelsHidden("pull-requests", false), true);
  assert.equal(chatPanelsHidden("chat", false), false);
  assert.equal(chatPanelsHidden("routines", true), false);
});

test("notifications learn when Angelo's conversation is on screen, so its replies stay quiet only then", () => {
  const at = { projectPath: "/code/a", sessionId: 9 };
  assert.deepEqual(notificationView({ view: "orchestrator", angeloView: "chat", runPane: null, ...at }), { activeChatId: null, angeloShown: true });
  assert.equal(notificationView({ view: "orchestrator", angeloView: "board", runPane: null, ...at }).angeloShown, false, "the Board replaces the conversation");
  assert.equal(notificationView({ view: "orchestrator", angeloView: "routines", runPane: null, ...at }).angeloShown, false);
  assert.deepEqual(notificationView({ view: "chat", angeloView: "chat", runPane: null, ...at }), { activeChatId: "/code/a#9", angeloShown: false });
});
