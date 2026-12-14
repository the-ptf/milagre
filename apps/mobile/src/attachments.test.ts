import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appendAttachments,
  attachmentPrompt,
  attachmentUploads,
  addMention,
  keepPendingAttachments,
  mentionAttachment,
  mentionAttachments,
  prepareAttachments,
  type Attachment,
} from "./attachments.ts";
import type { Client } from "./client.ts";
test("attachment drafts have no count cap", () => {
  const files = Array.from({ length: 120 }, (_, i) => ({ id: String(i), name: `${i}.txt`, uri: `file:///${i}` }));
  assert.equal(appendAttachments(files.slice(0, 60), files.slice(60)).length, 120);
});
test("phone files upload before send and agent receives host paths, not phone URIs", async () => {
  const client = {
    upload: async (project: string, name: string, bytes: string) => {
      assert.equal(project, "/project");
      assert.equal(bytes, name === "a.txt" ? "aGk=" : "/9j/");
      return { path: `/host/${name}`, name };
    },
  } as Client;
  const attachments: Attachment[] = [
    { id: "a", name: "a.txt", uri: "file:///phone/a.txt", base64: "aGk=" },
    { id: "b", name: "b.jpg", uri: "file:///phone/b.jpg", image: { id: "b", name: "b.jpg", dataUrl: "data:image/jpeg;base64,/9j/" } },
  ];
  const result = await prepareAttachments(client, "/project", attachments);
  assert.deepEqual(result.files, ["/host/a.txt"]);
  assert.deepEqual(result.images, [{ id: "b", name: "b.jpg", path: "/host/b.jpg" }]);
  assert.match(attachmentPrompt("", result.files), /Please review the attached files.\n\nAttached files:\n\/host\/a.txt/);
});
test("failed file upload leaves attachments intact and prevents sending partial files", async () => {
  const attachments = [{ id: "a", name: "a.txt", uri: "file:///a", base64: "aGk=" }];
  await assert.rejects(
    prepareAttachments(
      {
        upload: async () => {
          throw new Error("offline");
        },
      } as unknown as Client,
      "/p",
      attachments,
    ),
    /offline/,
  );
  assert.equal(attachments.length, 1);
});
test("a busy Mac retries the one upload it turned away, not the files already sent", async () => {
  const uploads: string[] = [];
  let refusals = 1;
  const client = {
    upload: async (_project: string, name: string) => {
      uploads.push(name);
      if (name === "b.txt" && refusals-- > 0) throw Object.assign(new Error("busy"), { status: 429 });
      return { path: `/host/${name}`, name };
    },
  } as unknown as Client;
  const retry = async <T>(upload: () => Promise<T>) => {
    try {
      return await upload();
    } catch {
      return upload();
    }
  };
  const attachments = [
    { id: "a", name: "a.txt", uri: "file:///a", base64: "aGk=" },
    { id: "b", name: "b.txt", uri: "file:///b", base64: "aGk=" },
  ];
  const result = await prepareAttachments(client, "/p", attachments, retry);
  assert.deepEqual(result.files, ["/host/a.txt", "/host/b.txt"]);
  assert.deepEqual(uploads, ["a.txt", "b.txt", "b.txt"]);
});
test("a mentioned file attaches by its absolute path and never leaves the project", () => {
  const item = mentionAttachment("/w", "src/a.ts");
  assert.equal(item.name, "a.ts");
  assert.equal(item.path, "/w/src/a.ts");
  assert.equal(mentionAttachment("/w/", "a.ts").path, "/w/a.ts");
  assert.throws(() => mentionAttachment("/w", "../x"), /inside the project/);
  assert.throws(() => mentionAttachment("/w", "/etc/passwd"), /inside the project/);
});

test("a partial multi-file retry revalidates completed uploads without transferring their bytes again", async () => {
  const sent: string[] = [];
  const checked: string[] = [];
  let fail = true;
  let present = true;
  const client = {
    upload: async (_project: string, name: string) => {
      sent.push(name);
      if (name === "b.txt" && fail) throw new Error("offline");
      return { id: name, path: `/host/${name}`, name };
    },
    reuseUpload: async (_project: string, id: string) => {
      checked.push(id);
      return present ? { id, path: `/host/${id}`, name: id } : null;
    },
  } as unknown as Client;
  const files: Attachment[] = [
    { id: "a", name: "a.txt", uri: "file:///a", base64: "aGk=" },
    { id: "b", name: "b.txt", uri: "file:///b", base64: "aGk=" },
  ];
  await assert.rejects(prepareAttachments(client, "/p", files), /offline/);
  fail = false;
  assert.deepEqual((await prepareAttachments(client, "/p", files)).files, ["/host/a.txt", "/host/b.txt"]);
  assert.deepEqual(sent, ["a.txt", "b.txt", "b.txt"]);
  assert.deepEqual(checked, ["a.txt"]);
  await prepareAttachments(client, "/p", files);
  assert.equal(sent.length, 3, "delivery failure after all uploads needs no bytes on retry");
  present = false;
  await prepareAttachments(client, "/p", files.slice(0, 1));
  assert.equal(sent.length, 4, "a deleted remote file uploads again");
  files[0]!.base64 = "bmV3";
  await prepareAttachments(client, "/p", files.slice(0, 1));
  await prepareAttachments(client, "/other", files.slice(0, 1));
  await prepareAttachments({ ...client } as Client, "/other", files.slice(0, 1));
  assert.equal(sent.length, 7, "new content, Project and client each invalidate the receipt");
});
test("a mention with a ./ segment is refused too", () => {
  assert.throws(() => mentionAttachment("/w", "./a.ts"), /inside the project/);
  assert.throws(() => mentionAttachment("/w", "a/./b.ts"), /inside the project/);
});
test("mentions have no count cap and duplicates stay attached once", () => {
  const have = Array.from({ length: 100 }, (_, i) => mentionAttachment("/w", `${i}.ts`));
  assert.equal(addMention(have, "/w", "next.ts").next.length, 101);
  assert.equal(addMention(have, "/w", "0.ts").next, have);
  assert.equal(addMention(have, "/w", "../x").error, "Mention a file inside the project.");
  const result = mentionAttachments("@a.ts @a.ts @b.ts @c.ts @d.ts @e.ts", "/w", have, () => true);
  assert.deepEqual(
    result.added.map((item) => item.name),
    ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"],
  );
});
test("appendImageMentions appends 1-based [Image #N] tokens for newly added image attachments", async () => {
  const { appendImageMentions } = await import("./attachments.ts");
  assert.equal(appendImageMentions("", 0, 1), "[Image #1] ");
  assert.equal(appendImageMentions("Compare this", 0, 2), "Compare this [Image #1] [Image #2] ");
  assert.equal(appendImageMentions("Compare [Image #1] ", 1, 1), "Compare [Image #1] [Image #2] ");
  assert.equal(appendImageMentions("Compare ", 1, 0), "Compare ");
});

test("an attachment uploads when picked, reports its progress, and Send reuses that upload", async () => {
  let finish: (file: { path: string; name: string; id: string }) => void = () => {};
  let report: (sent: number, total: number) => void = () => {};
  let calls = 0;
  const client = {
    upload: (_project: string, name: string, _base64: string, onProgress: (sent: number, total: number) => void) => {
      calls++;
      report = onProgress;
      return new Promise((resolve) => (finish = resolve)).then((file) => ({ ...(file as object), name }));
    },
  } as unknown as Client;
  const video = { id: "v", name: "clip.mp4", uri: "file:///clip.mp4", base64: "aGk=", video: true };
  attachmentUploads.start(client, "/p", [video]);
  assert.equal(attachmentUploads.pending([video]), true);
  report(1, 2);
  assert.deepEqual(attachmentUploads.progress("v"), { sentBytes: 1, totalBytes: 2 });
  const sent = prepareAttachments(client, "/p", [video]);
  finish({ path: "/host/clip.mp4", name: "clip.mp4", id: "u1" });
  assert.deepEqual((await sent).files, ["/host/clip.mp4"]);
  assert.equal(calls, 1);
  assert.equal(attachmentUploads.pending([video]), false);
});

test("removing an attachment cancels its upload and Send uploads it again if it comes back", async () => {
  const live: (() => boolean)[] = [];
  const client = {
    upload: (_project: string, name: string, _base64: string, _progress: unknown, isLive: () => boolean) => {
      live.push(isLive);
      return Promise.resolve({ path: `/host/${name}`, name });
    },
  } as unknown as Client;
  const file = { id: "f", name: "a.txt", uri: "file:///a", base64: "aGk=" };
  attachmentUploads.start(client, "/p", [file]);
  attachmentUploads.cancel("f");
  assert.equal(live[0]!(), false);
  assert.equal(attachmentUploads.pending([file]), false);
  assert.deepEqual((await prepareAttachments(client, "/p", [file])).files, ["/host/a.txt"]);
  assert.equal(live.length, 2);
});

type Chats = { c: Attachment[] };
/** A draft store that, like React, applies updates only when `commit` runs (or at once with `eager`). */
function draftStore(drafts: { c: string }, attachments: Chats, eager = true) {
  const queued: (() => void)[] = [];
  const later = (apply: () => void) => (eager ? apply() : queued.push(apply));
  return {
    drafts,
    attachments,
    commit: () => queued.splice(0).forEach((apply) => apply()),
    setAttachments(update: (current: Record<string, Attachment[]>) => Record<string, Attachment[]>) {
      later(() => Object.assign(attachments, update(attachments)));
    },
    setDrafts(update: (current: Record<string, string>) => Record<string, string>) {
      later(() => Object.assign(drafts, update(drafts)));
    },
  };
}
test("a picked photo shows its upload chip before it is read, then uploads", async () => {
  let finishReading!: (item: Attachment) => void;
  let finishUpload!: () => void;
  const client = {
    upload: (_project: string, name: string, _bytes: string, onProgress?: (sent: number, total: number) => void) => {
      onProgress?.(1, 3);
      return new Promise((resolve) => (finishUpload = () => resolve({ path: `/host/${name}`, name })));
    },
  } as unknown as Client;
  const store = draftStore({ c: "look" }, { c: [] });
  const placeholder: Attachment = { id: "p1", name: "Photo 1.jpg", uri: "file:///picked.heic", image: { id: "p1", name: "Photo 1.jpg" } };
  const kept = keepPendingAttachments(store, "c", [], [{ placeholder, ready: new Promise((resolve) => (finishReading = resolve)) }], (item) =>
    attachmentUploads.start(client, "/p", [item]),
  );
  assert.deepEqual(store.attachments.c, [placeholder]);
  assert.equal(store.drafts.c, "look [Image #1] ");
  assert.deepEqual(attachmentUploads.progress("p1"), { sentBytes: 0, totalBytes: 0 });
  assert.equal(attachmentUploads.pending(store.attachments.c), true);
  const ready = { ...placeholder, uri: "file:///small.jpg", image: { id: "p1", name: "Photo 1.jpg", dataUrl: "data:image/jpeg;base64,/9j/" } };
  finishReading(ready);
  assert.equal(await kept, undefined);
  assert.deepEqual(store.attachments.c, [ready]);
  assert.deepEqual(attachmentUploads.progress("p1"), { sentBytes: 1, totalBytes: 3 });
  finishUpload();
  const sent = await prepareAttachments(client, "/p", store.attachments.c);
  assert.deepEqual(sent.images, [{ id: "p1", name: "Photo 1.jpg", path: "/host/Photo 1.jpg" }]);
  assert.equal(attachmentUploads.pending(store.attachments.c), false);
  assert.equal(attachmentUploads.progress("p1"), undefined);
});
test("a picked photo that can't be read leaves the draft with its chip and mention removed", async () => {
  const store = draftStore({ c: "" }, { c: [{ id: "a", name: "a.jpg", uri: "file:///a", image: { id: "a", name: "a.jpg" } }] });
  const placeholder: Attachment = { id: "p2", name: "Photo 1.jpg", uri: "file:///big.heic", image: { id: "p2", name: "Photo 1.jpg" } };
  store.drafts.c = "[Image #1] ";
  const failure = await keepPendingAttachments(
    store,
    "c",
    store.attachments.c,
    [{ placeholder, ready: Promise.reject(new Error("This photo is too detailed to send here.")) }],
    () => assert.fail("nothing to upload"),
  );
  assert.equal(failure, "This photo is too detailed to send here.");
  assert.deepEqual(
    store.attachments.c.map((item) => item.id),
    ["a"],
  );
  assert.equal(store.drafts.c, "[Image #1] ");
  assert.equal(attachmentUploads.progress("p2"), undefined);
  assert.equal(attachmentUploads.pending([placeholder]), false);
});
test("a photo read before the draft commits still replaces its chip and uploads", async () => {
  const store = draftStore({ c: "" }, { c: [] }, false);
  const placeholder: Attachment = { id: "p3", name: "a.txt", uri: "file:///a.txt" };
  const ready = { ...placeholder, base64: "aGk=" };
  const uploaded: string[] = [];
  const kept = keepPendingAttachments(store, "c", [], [{ placeholder, ready: Promise.resolve(ready) }], (item) => {
    uploaded.push(item.id);
    attachmentUploads.cancel(item.id);
  });
  assert.equal(await kept, undefined);
  store.commit();
  assert.deepEqual(store.attachments.c, [ready]);
  assert.deepEqual(uploaded, ["p3"]);
});
test("two photos that fail together both lose their chip and mention", async () => {
  const store = draftStore({ c: "look " }, { c: [] }, false);
  const photo = (id: string): Attachment => ({ id, name: `${id}.jpg`, uri: `file:///${id}`, image: { id, name: `${id}.jpg` } });
  const failure = await keepPendingAttachments(
    store,
    "c",
    [],
    [
      { placeholder: photo("a"), ready: Promise.reject(new Error("first")) },
      { placeholder: photo("b"), ready: Promise.reject(new Error("second")) },
    ],
    () => assert.fail("nothing to upload"),
  );
  store.commit();
  assert.equal(failure, "first");
  assert.deepEqual(store.attachments.c, []);
  assert.doesNotMatch(store.drafts.c, /\[Image #/);
});
test("a chip removed while its photo is read is not uploaded", async () => {
  let finish!: (item: Attachment) => void;
  const store = draftStore({ c: "" }, { c: [] });
  const placeholder: Attachment = { id: "p4", name: "b.txt", uri: "file:///b.txt" };
  const kept = keepPendingAttachments(store, "c", [], [{ placeholder, ready: new Promise((resolve) => (finish = resolve)) }], () =>
    assert.fail("a removed chip must not upload"),
  );
  attachmentUploads.cancel("p4");
  store.attachments.c = [];
  finish({ ...placeholder, base64: "aGk=" });
  assert.equal(await kept, undefined);
  assert.deepEqual(store.attachments.c, []);
});
