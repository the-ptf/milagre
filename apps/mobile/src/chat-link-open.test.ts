import { test } from "node:test";
import assert from "node:assert/strict";
import { chatLinkRoute, findChatOnPhone } from "./chat-link-open.ts";
import type { SavedHost } from "./hosts-store.ts";

const host = (id: string, name: string, lastUsed: number): SavedHost => ({ id, name, address: id, token: "a".repeat(64), lastUsed });
const studio = host("https://studio.example", "Studio", 1);
const laptop = host("https://laptop.example", "Victor's MacBook", 2);
const project = "/Users/v/Code/app";
const link = (extra = "") => `milagre://chat?project=${encodeURIComponent(project)}&id=5${extra}`;

type Answer = unknown | Error;
function computers(answers: Record<string, Record<string, Answer>>) {
  const calls: string[] = [];
  return {
    calls,
    call: async (target: SavedHost, method: string) => {
      calls.push(`${target.name} ${method}`);
      const answer = answers[target.id]?.[method] ?? new Error(`${target.name} is offline`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

test("milagre://chat links open the Chat screen, and pairing links keep their own route", () => {
  assert.equal(chatLinkRoute(link("&computer=Studio")), `/open-chat?project=${encodeURIComponent(project)}&id=5&computer=Studio`);
  assert.equal(chatLinkRoute(`/chat?project=${encodeURIComponent(project)}&id=5`), `/open-chat?project=${encodeURIComponent(project)}&id=5`);
  assert.equal(chatLinkRoute("milagre://chat?project=%2Fx&id=nope"), "/open-chat?project=%2Fx&id=nope", "a broken Chat link still lands where it says why");
  const pairing = `milagre://pair?address=${encodeURIComponent("https://mac.example.com")}&token=${"a".repeat(64)}&name=Mac`;
  assert.equal(chatLinkRoute(pairing), null);
  assert.equal(chatLinkRoute("/chat?id=4&projectPath=%2Fx&hostId=h"), null, "the app's own Chat route is not a link");
  assert.equal(chatLinkRoute("/projects"), null);
});

test("the computer the link names is the one asked, even when another was used last", async () => {
  const f = computers({ [studio.id]: { "chat:locate": { projectPath: project, sessionId: 5 } } });
  const found = await findChatOnPhone({ projectPath: project, sessionId: 5, computer: "studio" }, [studio, laptop], f.call);
  assert.deepEqual(found, { computer: studio, projectPath: project, sessionId: 5 });
  assert.deepEqual(f.calls, ["Studio chat:locate"]);
});

test("without a computer, the paired Mac that has the Project opens it, newest first", async () => {
  const f = computers({
    [laptop.id]: { "chat:locate": { missing: "project" } },
    [studio.id]: { "chat:locate": { projectPath: project, sessionId: 5 } },
  });
  const found = await findChatOnPhone({ projectPath: `${project}-worktree`, sessionId: 5 }, [studio, laptop], f.call);
  assert.deepEqual(found, { computer: studio, projectPath: project, sessionId: 5 });
  assert.deepEqual(f.calls, ["Victor's MacBook chat:locate", "Studio chat:locate"]);
});

test("a computer from before chat:locate is matched by its Project list", async () => {
  const f = computers({ [studio.id]: { "chat:locate": new Error("Unknown method"), "project:recent": [{ path: project }] } });
  assert.deepEqual(await findChatOnPhone({ projectPath: project, sessionId: 5 }, [studio], f.call), { computer: studio, projectPath: project, sessionId: 5 });
});

test("an unknown Project, Chat or computer says so instead of opening anything", async () => {
  const none = computers({ [studio.id]: { "chat:locate": { missing: "project" } }, [laptop.id]: { "chat:locate": { missing: "project" } } });
  assert.deepEqual(await findChatOnPhone({ projectPath: project, sessionId: 5 }, [studio, laptop], none.call), { error: "No computer has the Project app." });
  const noChat = computers({ [studio.id]: { "chat:locate": { missing: "chat", projectPath: project } } });
  assert.deepEqual(await findChatOnPhone({ projectPath: project, sessionId: 5 }, [studio], noChat.call), { error: "app has no Chat 5." });
  assert.deepEqual(await findChatOnPhone({ projectPath: project, sessionId: 5, computer: "Office" }, [studio, laptop], none.call), {
    error: "No paired computer is named Office.",
  });
  assert.deepEqual(await findChatOnPhone({ projectPath: project, sessionId: 5, computer: "Studio" }, [studio], computers({}).call), {
    error: "Studio isn't reachable right now.",
  });
  assert.deepEqual(await findChatOnPhone({ projectPath: project, sessionId: 5 }, [], none.call), { error: "Pair a computer to open this Chat." });
});
