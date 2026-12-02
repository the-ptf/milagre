import assert from "node:assert/strict";
import test from "node:test";
import type { ChatLocation } from "@milagre/shared/chat-link";

import { openChatLink } from "./chat-link-open.ts";

const STUDIO = "6f1d2c3a-4b5e-4f60-8a71-92b3c4d5e6f7";
const link = (project: string, id: string | number, computer?: string) =>
  `milagre://chat?project=${encodeURIComponent(project)}&id=${id}${computer ? `&computer=${encodeURIComponent(computer)}` : ""}`;

function opener(answers: Record<string, ChatLocation | Error>) {
  const opened: string[] = [];
  const notices: string[] = [];
  const asked: string[] = [];
  return {
    opened,
    notices,
    asked,
    thisMac: "Desk",
    computers: [{ id: STUDIO, name: "Studio" }],
    locate: async (computerId: string) => {
      asked.push(computerId);
      const answer = answers[computerId] ?? { missing: "project" };
      if (answer instanceof Error) throw answer;
      return answer;
    },
    openChat: (key: string) => opened.push(key),
    notify: (message: string) => notices.push(message),
  };
}

test("a link to a Chat on this Mac opens it, from the Project or a Worktree folder", async () => {
  const f = opener({ local: { projectPath: "/Users/v/app", sessionId: 7 } });
  await openChatLink(link("/Users/v/.milagre/worktrees/app/fix", 7), f);
  assert.deepEqual(f.opened, ["/Users/v/app#7"]);
  assert.deepEqual(f.notices, []);
  assert.deepEqual(f.asked, ["local"]);
});

test("a link naming a paired computer opens the Chat there", async () => {
  const f = opener({ [STUDIO]: { projectPath: `${STUDIO}|/Users/s/app`, sessionId: 3 } });
  await openChatLink(link("/Users/s/app", 3, "studio"), f);
  assert.deepEqual(f.opened, [`${STUDIO}|/Users/s/app#3`]);
  assert.deepEqual(f.asked, [STUDIO]);
});

test("without a computer, this Mac is asked first and then each paired computer", async () => {
  const f = opener({ [STUDIO]: { projectPath: `${STUDIO}|/Users/s/app`, sessionId: 3 } });
  await openChatLink(link("/Users/s/app", 3), f);
  assert.deepEqual(f.asked, ["local", STUDIO]);
  assert.deepEqual(f.opened, [`${STUDIO}|/Users/s/app#3`]);
});

test("unknown Projects, unknown Chats and broken links show a notice and open nothing", async () => {
  const unknown = opener({});
  await openChatLink(link("/nowhere", 1), unknown);
  assert.deepEqual(unknown.notices, ["No computer has the Project nowhere."]);
  const noChat = opener({ local: { missing: "chat", projectPath: "/Users/v/app" } });
  await openChatLink(link("/Users/v/app", 99), noChat);
  assert.deepEqual(noChat.notices, ["app has no Chat 99."]);
  const broken = opener({});
  await openChatLink("milagre://chat?project=%2FUsers%2Fv%2Fapp&id=zero", broken);
  assert.deepEqual(broken.notices, ["This Chat link has no Chat number."]);
  assert.deepEqual(broken.asked, []);
  for (const f of [unknown, noChat, broken]) assert.deepEqual(f.opened, []);
});
