import { test } from "node:test";
import assert from "node:assert/strict";
import { chatLink, findLinkedChat, parseChatLink } from "./chat-link.mjs";
import { parsePairing } from "./pairing-link.mjs";

const project = "/Users/v/Code/my app";

test("a Chat link reads back the Project, the Chat number and the computer", () => {
  const link = chatLink({ projectPath: project, sessionId: 42, computer: "Studio Mac" });
  assert.equal(link, "milagre://chat?project=%2FUsers%2Fv%2FCode%2Fmy%20app&id=42&computer=Studio%20Mac");
  assert.deepEqual(parseChatLink(link), { projectPath: project, sessionId: 42, computer: "Studio Mac" });
  assert.deepEqual(parseChatLink(`milagre://chat?project=${encodeURIComponent(project)}&id=7`), { projectPath: project, sessionId: 7 });
  assert.deepEqual(parseChatLink(`milagre://chat?project=${encodeURIComponent(project)}&id=7&computer=`), { projectPath: project, sessionId: 7 });
  assert.deepEqual(parseChatLink(`/chat?project=${encodeURIComponent(project)}&id=7`), { projectPath: project, sessionId: 7 });
  assert.deepEqual(parseChatLink(`milagre-local://chat?project=${encodeURIComponent("C:\\code\\app")}&id=3`), { projectPath: "C:\\code\\app", sessionId: 3 });
});

test("other links are not Chat links, and pairing links still pair", () => {
  const pairing = `milagre://pair?address=${encodeURIComponent("https://mac.example.com")}&token=${"a".repeat(64)}&name=Mac`;
  assert.equal(parseChatLink(pairing), null);
  assert.equal(parsePairing(pairing).name, "Mac");
  assert.equal(parseChatLink("https://example.com/chat?project=%2Fx&id=1"), null);
  assert.equal(parseChatLink("milagre://chat?id=4"), null);
  assert.equal(parseChatLink("not a url at all"), null);
});

test("a Chat link without a usable Project or Chat number says so", () => {
  assert.throws(() => parseChatLink("milagre://chat?project=relative/path&id=1"), /no Project path/);
  for (const id of ["", "0", "-3", "1.5", "abc", "9".repeat(20)])
    assert.throws(() => parseChatLink(`milagre://chat?project=%2Fx&id=${id}`), /no Chat number/, id);
});

const mac = { name: "Studio" };
const laptop = { name: "Laptop" };
const locator = (answers) => async (computer) => {
  const answer = answers.get(computer);
  if (answer instanceof Error) throw answer;
  return answer ?? { missing: "project" };
};

test("a named computer is the only one asked, matched without case", async () => {
  const asked = [];
  const found = await findLinkedChat({ projectPath: project, sessionId: 4, computer: " studio " }, [laptop, mac], async (computer, request) => {
    asked.push([computer.name, request]);
    return { projectPath: project, sessionId: 4 };
  });
  assert.deepEqual(found, { computer: mac, projectPath: project, sessionId: 4 });
  assert.deepEqual(asked, [["Studio", { path: project, sessionId: 4 }]]);
});

test("without a computer, the first one that has the Project opens it, even from a Worktree path", async () => {
  const worktree = "/Users/v/.milagre/worktrees/app/fix";
  const answers = new Map([
    [laptop, new Error("offline")],
    [mac, { projectPath: project, sessionId: 9 }],
  ]);
  assert.deepEqual(await findLinkedChat({ projectPath: worktree, sessionId: 9 }, [laptop, mac], locator(answers)), {
    computer: mac,
    projectPath: project,
    sessionId: 9,
  });
});

test("unknown Projects, unknown Chats and unknown or unreachable computers each get a notice", async () => {
  const none = new Map();
  assert.deepEqual(await findLinkedChat({ projectPath: project, sessionId: 1 }, [mac, laptop], locator(none)), {
    error: "No computer has the Project my app.",
  });
  assert.deepEqual(await findLinkedChat({ projectPath: project, sessionId: 1, computer: "Studio" }, [mac], locator(none)), {
    error: `Studio has no Project at ${project}.`,
  });
  const noChat = new Map([[laptop, { missing: "chat", projectPath: project }]]);
  assert.deepEqual(await findLinkedChat({ projectPath: project, sessionId: 12 }, [mac, laptop], locator(noChat)), { error: "my app has no Chat 12." });
  assert.deepEqual(await findLinkedChat({ projectPath: project, sessionId: 1, computer: "Office" }, [mac, laptop], locator(none)), {
    error: "No paired computer is named Office.",
  });
  assert.deepEqual(await findLinkedChat({ projectPath: project, sessionId: 1 }, [], locator(none)), { error: "Pair a computer to open this Chat." });
  const away = new Map([[mac, new Error("offline")]]);
  assert.deepEqual(await findLinkedChat({ projectPath: project, sessionId: 1, computer: "Studio" }, [mac], locator(away)), {
    error: "Studio isn't reachable right now.",
  });
  assert.deepEqual(await findLinkedChat({ projectPath: project, sessionId: 1 }, [mac], locator(away)), {
    error: "Couldn't reach a computer with the Project my app.",
  });
});

test("links are read without URL, which React Native can't use for custom schemes", (t) => {
  const real = globalThis.URL;
  t.after(() => (globalThis.URL = real));
  globalThis.URL = function NoUrl() {
    throw new TypeError("undefined is not a function");
  };
  assert.deepEqual(parseChatLink(chatLink({ projectPath: project, sessionId: 3, computer: "Studio" })), {
    projectPath: project,
    sessionId: 3,
    computer: "Studio",
  });
});
