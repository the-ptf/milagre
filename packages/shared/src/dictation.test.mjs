import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  callTerms,
  DICTATION_LANGUAGES,
  SPEECH_MODELS,
  appleLocale,
  chatTerms,
  codeNames,
  dictationLanguage,
  dictationTerms,
  whisperLanguage,
  speechModelFor,
  phoneSpeechModels,
  whisperPrompt,
  snapTerms,
  snapCallTerms,
} from "./dictation.mjs";

test("terms lead with the app and project, keep code names and folders, and drop noise and repeats", () => {
  const terms = dictationTerms({
    projectName: "milagre-ade",
    branch: "milagre/voice-on-desktop",
    chatTitle: "Desktop dictation",
    files: [
      "apps/desktop/app/src/components/PromptComposer.tsx",
      "src/useVoiceDictation.ts",
      "src/index.ts",
      "README.md",
      "apps/mobile/src/voice.ts",
      ".milagre/runtime.lock/owner.json",
    ],
  });
  assert.equal(terms[0], "Milagre");
  assert.ok(terms.includes("milagre-ade"));
  assert.ok(terms.includes("voice on desktop"));
  assert.ok(terms.includes("PromptComposer"));
  assert.ok(terms.includes("useVoiceDictation"));
  assert.ok(terms.includes("desktop") && terms.includes("mobile") && terms.includes("components"));
  assert.ok(!terms.includes("src") && !terms.includes("index") && !terms.includes("README") && !terms.includes("runtime.lock"));
  assert.equal(new Set(terms.map((term) => term.toLowerCase())).size, terms.length);
  assert.ok(!dictationTerms({ branch: "main" }).includes("main"));
});

test("the Whisper prompt stops at a whole term under its length", () => {
  const prompt = whisperPrompt(Array.from({ length: 200 }, (_, index) => `Term${index}`));
  assert.ok(prompt.length <= 601);
  assert.match(prompt, /Term\d+\.$/);
  assert.equal(whisperPrompt([]), "");
});

test("Apple's locale is the picked language's, else empty for the phone's own", () => {
  assert.equal(appleLocale("pt"), "pt-BR");
  assert.equal(appleLocale("auto"), "");
  assert.equal(dictationLanguage("xx"), "auto");
  assert.equal(dictationLanguage("ja"), "ja");
});

test("Whisper's non-speech markers are dropped", async () => {
  const { whisperText } = await import("./dictation.mjs");
  assert.equal(whisperText(" [BLANK_AUDIO] "), "");
  assert.equal(whisperText("open Milagre (music) now"), "open Milagre now");
});

test("the caption lines Whisper invents for a click or a breath go, and the words around them stay", async () => {
  const { whisperText } = await import("./dictation.mjs");
  // The trailer Whisper adds to the last take when the mic hears the Stop click: its own segment after the words.
  const segments = [{ text: " Corrija o bug no composer." }, { text: " E aí" }];
  assert.equal(whisperText(" Corrija o bug no composer. E aí", segments), "Corrija o bug no composer.");
  // Spelling and punctuation vary; the letters decide.
  for (const line of ["E aí!", "e ai", "E aí...", "E aí, galera.", "Legendas pela comunidade Amara.org", "Thanks for watching!"]) {
    assert.equal(whisperText(line, [{ text: ` ${line}` }]), "", line);
    assert.equal(whisperText(line), "", `${line} as the whole text`);
  }
  // Glued to the last sentence, without a segment break of its own.
  assert.equal(whisperText("Roda os testes. E aí"), "Roda os testes.");
  assert.equal(whisperText("Roda os testes. E aí", [{ text: " Roda os testes. E aí" }]), "Roda os testes.");
  // A greeting someone really dictated is longer than the caption line, and stays.
  assert.equal(whisperText("E aí, terminou os testes?"), "E aí, terminou os testes?");
  assert.equal(whisperText("Roda os testes, e aí?"), "Roda os testes, e aí?");
});

test("a thanks or goodbye is dropped only when Whisper heard nothing else", async () => {
  const { whisperText } = await import("./dictation.mjs");
  // A clip of nothing but a breath between phrases, decoded on its own.
  assert.equal(whisperText(" Obrigado.", [{ text: " Obrigado." }]), "");
  assert.equal(whisperText("Thank you."), "");
  assert.equal(whisperText(" Obrigado. Tchau.", [{ text: " Obrigado." }, { text: " Tchau." }]), "");
  // Said at the end of a message, it stays.
  assert.equal(whisperText(" Faz isso aí. Obrigado.", [{ text: " Faz isso aí." }, { text: " Obrigado." }]), "Faz isso aí. Obrigado.");
  assert.equal(whisperText("Faz isso aí. Obrigado."), "Faz isso aí. Obrigado.");
  // No segments, or an empty list: the joined text is judged as one line.
  assert.equal(whisperText("Corrija o bug.", []), "Corrija o bug.");
  assert.equal(whisperText("Corrija o bug.", null), "Corrija o bug.");
});

test("a clip is silent until some 100 ms of it is louder than a quiet room", async () => {
  const { silentPcm } = await import("./dictation.mjs");
  const clip = new Int16Array(16000);
  assert.equal(silentPcm(clip), true);
  clip.fill(30, 0, 1600); // hiss, -61 dB
  assert.equal(silentPcm(clip), true);
  for (let i = 8000; i < 9600; i++) clip[i] = i % 2 ? 3000 : -3000; // a voice, -21 dB
  assert.equal(silentPcm(clip), false);
});

test("the initial bilingual experiment migrates to automatic detection without a duplicate choice", () => {
  assert.equal(dictationLanguage("pt-en"), "auto");
  assert.equal(DICTATION_LANGUAGES[0].name, "Automatic");
  assert.equal(
    DICTATION_LANGUAGES.some((language) => language.code === "pt-en"),
    false,
  );
  assert.equal(whisperLanguage("pt-en"), "auto");
  assert.equal(whisperLanguage("pt"), "pt");
});

test("automatic detection keeps its multilingual example before long project vocabulary", () => {
  const prompt = whisperPrompt(
    Array.from({ length: 200 }, (_, index) => `Term${index}`),
    "auto",
  );
  assert.ok(prompt.startsWith("Olá, vamos conversar and switch languages when needed."));
  assert.ok(prompt.length <= 601);
  assert.match(prompt, /Term\d+\.$/);
  assert.equal(whisperPrompt(["Milagre"], "pt"), "Milagre.");
});

test("each platform offers its models, and an unknown saved id falls back to the first", () => {
  for (const [platform, count] of [
    ["desktop", 5],
    ["phone", 6],
    ["ios", 6],
  ]) {
    const models = platform === "ios" ? phoneSpeechModels("ios") : SPEECH_MODELS[platform];
    assert.equal(models.length, count);
    assert.equal(new Set(models.map((model) => model.id)).size, count);
    assert.equal(models.filter((model) => model.english).length, 1);
    if (platform !== "ios") assert.equal(speechModelFor(platform, "nope"), models[0]);
    if (platform !== "ios") assert.equal(speechModelFor(platform, models[2].id), models[2]);
    for (const model of models) {
      assert.equal(
        model.size,
        model.files.reduce((sum, file) => sum + file.size, 0),
      );
      for (const file of model.files) assert.match(file.url, new RegExp(`/${path.basename(file.file).replace(".", "\\.")}$`));
    }
  }
  assert.equal(speechModelFor("desktop", "parakeet-v3").engine, "parakeet");
  assert.equal(speechModelFor("phone", "parakeet-v3").files, speechModelFor("desktop", "parakeet-v3").files, "Android runs the ONNX files desktop runs");
  assert.equal(phoneSpeechModels("android"), SPEECH_MODELS.phone);
  const iphone = phoneSpeechModels("ios").find((model) => model.id === "parakeet-v3");
  assert.ok(
    iphone.files.every((file) => file.file.startsWith("parakeet-tdt-0.6b-v3-coreml/")),
    "an iPhone runs the Core ML conversion on its Neural Engine",
  );
  assert.ok(iphone.size < speechModelFor("phone", "parakeet-v3").size);
  assert.equal(speechModelFor("desktop", undefined).id, "large-v3-turbo");
  assert.equal(speechModelFor("phone", undefined).id, "small", "a phone downloads 190 MB, not Turbo's 574 MB, until someone picks Turbo");
  assert.equal(speechModelFor("phone", "large-v3-turbo").file, speechModelFor("desktop", "large-v3-turbo").files[0].file);
});

test("an English-only model always listens for English", () => {
  const english = SPEECH_MODELS.desktop.find((model) => model.english);
  assert.equal(whisperLanguage("pt", english), "en");
  assert.equal(whisperLanguage("auto", english), "en");
  assert.equal(whisperLanguage("pt", SPEECH_MODELS.desktop[0]), "pt");
});

test("the files being worked on come before the rest, kebab-case ones with their extension, and their names beside them", () => {
  const terms = dictationTerms({
    projectName: "milagre-ade",
    files: ["a/AccountSwitchDivider.tsx", "packages/shared/src/voice-dictation.ts", "apps/mobile/src/PromptComposer.tsx", ".github/ci.yml"],
    recent: ["packages/shared/src/voice-dictation.ts", "apps/mobile/src/PromptComposer.tsx", ".github/ci.yml", "src/index.ts"],
    names: ["insertDictation", "writeTake", "PromptComposerProps"],
  });
  const at = (term) => terms.indexOf(term);
  assert.ok(at("voice-dictation.ts") > at("milagre-ade"));
  assert.ok(at("insertDictation") > at("voice-dictation.ts") && at("insertDictation") < at("PromptComposer"));
  assert.ok(at("PromptComposer") < at("GitHub"), "what the user works on comes before the usual tools");
  assert.ok(at("GitHub") < at("AccountSwitchDivider"), "the usual tools come before the rest of the project");
  assert.ok(!terms.includes("ci.yml") && !terms.includes("index.ts"));
  for (const name of ["Claude Code", "OpenAI", "Gemini", "Supabase", "npm"]) assert.ok(terms.includes(name), name);
});

test("code names are a file's multi-word declarations, never its locals", () => {
  const source = [
    "export function insertDictation() {}",
    "export const DICTATION_SAMPLE_RATE = 16000;",
    "export const meterLevel = () => {};",
    "function writeTake() { const firstEnded = 1; }",
    "class PromptComposer {}",
    "export type DictationTake = {};",
    "    func transcribeAudio() {}",
    "def snap_terms(): pass",
    "module.exports = { dictationContext, polishDictation: polish };",
  ].join("\n");
  assert.deepEqual(codeNames(source, 20), [
    "insertDictation",
    "writeTake",
    "PromptComposer",
    "DictationTake",
    "transcribeAudio",
    "snap_terms",
    "meterLevel",
    "dictationContext",
    "polishDictation",
  ]);
  assert.equal(codeNames(source, 2).length, 2);
});

test("snapping spells the project's terms where the recognizer split or lowercased them", () => {
  const terms = [
    "Milagre",
    "Codex",
    "Claude Code",
    "GitHub",
    "OpenAI",
    "npm",
    "MCP",
    "voice-dictation.ts",
    "dictation.test.mjs",
    "useDictation",
    "createStreamingDictation",
    "PromptEditor",
    "Chat",
    "pull request",
  ];
  const cases = [
    ["Ask code X to open voice dictation dot ts.", "Ask Codex to open voice-dictation.ts."],
    ["The bug is in the use. Dictation hook.", "The bug is in the useDictation hook."],
    ["The create streaming dictation function seals it.", "The createStreamingDictation function seals it."],
    ["Run N P M test and list the M C P servers.", "Run npm test and list the MCP servers."],
    ["claude code reads git hub, open AI too.", "Claude Code reads GitHub, OpenAI too."],
    ["Fix dictation dot test dot mjs, then milagre.", "Fix dictation.test.mjs, then Milagre."],
    ["O arquivo voice dictation ponto ts quebrou.", "O arquivo voice-dictation.ts quebrou."],
    // Ordinary speech that happens to spell a term stays as said.
    ["We use dictation a lot.", "We use dictation a lot."],
    ["The prompt editor feels slow.", "The prompt editor feels slow."],
    ["Open a chat and the pull request.", "Open a chat and the pull request."],
    ["Use code, x marks it.", "Use code, x marks it."],
  ];
  for (const [heard, expected] of cases) assert.equal(snapTerms(heard, terms), expected, heard);
  assert.equal(snapTerms("open the PromptEditor component", terms), "open the PromptEditor component");
  assert.equal(snapTerms("open the prompt editor component", terms), "open the PromptEditor component");
  assert.equal(snapTerms("", terms), "");
  assert.equal(snapTerms("code x", []), "code x");
});

test("a Chat's names come from its newest turns first: files, code names and acronyms in backticks", () => {
  const terms = chatTerms([
    "See `packages/shared/src/voice-dictation.ts` and insertDictation(), then https://github.com/a/notes.md",
    "Now `useDictation.ts`, the `OTA` and mobile-bridge.cjs. I think PromptComposer.tsx too.",
  ]);
  assert.deepEqual(terms.slice(0, 4), ["useDictation", "mobile-bridge.cjs", "PromptComposer", "OTA"]);
  assert.ok(terms.includes("voice-dictation.ts") && terms.includes("insertDictation"));
  assert.ok(!terms.includes("notes.md") && !terms.includes("think"));
  assert.equal(
    chatTerms(
      Array.from({ length: 50 }, (_, index) => `fileNumber${index}`),
      5,
    ).length,
    5,
  );
  assert.deepEqual(chatTerms([]), []);
});

test("the Chat's names come right after its title, before the files being worked on", () => {
  const terms = dictationTerms({ projectName: "milagre-ade", chatTitle: "Dictation", chat: ["voice-dictation.ts"], recent: ["src/OtherThing.tsx"] });
  assert.equal(terms.indexOf("voice-dictation.ts"), terms.indexOf("Dictation") + 1);
  assert.ok(terms.indexOf("OtherThing") > terms.indexOf("voice-dictation.ts"));
});

test("Whisper drops its prompt echoed across segments but keeps short names and instructions", async () => {
  const { whisperText } = await import("./dictation.mjs");
  const prompt = whisperPrompt(["Milagre", "Claude Code", "Codex", "Kiro"], "auto");
  assert.equal(whisperText(prompt, [], prompt), "");
  assert.equal(whisperText("", [{ text: "Claude Code." }, { text: "Codex, Kiro!" }], prompt), "");
  for (const text of ["Codex", "Codex, Kiro", "Use Claude Code, Codex, Kiro.", "Claude Code, Kiro, Codex"]) {
    assert.equal(whisperText(text, [], prompt), text);
  }
  assert.equal(whisperText("Claude Code, Codex, Kiro"), "Claude Code, Codex, Kiro");
});

test("vocabulary corrections preserve surrounding words in other scripts", () => {
  assert.equal(snapTerms("请用 git hub 修复它", ["GitHub"]), "请用 GitHub 修复它");
  assert.equal(snapTerms("открой code x сейчас", ["Codex"]), "открой Codex сейчас");
});

test("the draft, selection, quoted code and attached filenames lead the vocabulary even while the computer is offline", async () => {
  const { recognitionVocabulary } = await import("./dictation.mjs");
  const draft = "check makeBuffer and parseFile";
  const { promise: context, resolve } = Promise.withResolvers();
  const take = recognitionVocabulary(
    { draft, selection: { start: 21, end: draft.length }, quotes: ["run buildDraft"], attachments: ["C:\\src\\file-name.ts"] },
    context,
    false,
  );
  assert.deepEqual(take.terms, ["file-name.ts", "parseFile", "buildDraft", "makeBuffer"]);
  assert.equal(take.format("use queue now"), "use queue now");
  resolve({ terms: ["Milagre", "file-name.ts"], corrections: [{ heard: "use queue", spelling: "useQueue" }] });
  await context;
  assert.deepEqual(take.terms, ["file-name.ts", "parseFile", "buildDraft", "makeBuffer", "useQueue", "Milagre"]);
  assert.equal(take.format("use queue now"), "useQueue now");
});

test("saved phrases match whole words longest first without rewriting replacements", async () => {
  const { formatDictation, editedCorrection } = await import("./dictation.mjs");
  const edit = editedCorrection("check insert dictation now", "check insertDictation now");
  assert.deepEqual(edit, { heard: "insert dictation", spelling: "insertDictation" });
  assert.equal(
    formatDictation("Open code X in git hub.", [{ heard: "code X", spelling: "CodeXTools" }], false, ["Codex", "GitHub"]),
    "Open CodeXTools in GitHub.",
  );
  const rules = [edit, { heard: "insert", spelling: "other" }, { heard: "c++", spelling: "Cpp" }];
  assert.equal(formatDictation("INSERT DICTATION, insert. Reinsert c++.", rules, false), "insertDictation, other. Reinsert Cpp.");
});

test("spoken symbols require an explicit command or a pair of backticks", async () => {
  const { formatDictation } = await import("./dictation.mjs");
  const words = "Run backtick npm test backtick. Insert newline then commit.";
  assert.equal(formatDictation(words, [], true), "Run `npm test`.\nthen commit.");
  assert.equal(formatDictation(words, [], false), words);
  assert.equal(formatDictation("Add a newline after the import and explain backtick.", [], true), "Add a newline after the import and explain backtick.");
});

test("a late fix-up never replaces a newer completed take", async () => {
  const { lastDictationStore } = await import("./dictation.mjs");
  let saved = null;
  const store = lastDictationStore(
    () => saved,
    (text) => {
      saved = text;
    },
  );
  const old = Promise.withResolvers();
  store.save("first", old.promise);
  store.save("second", Promise.resolve("Second."));
  old.resolve("First.");
  await old.promise;
  assert.equal(store.get(), "Second.");
  assert.equal(
    lastDictationStore(
      () => saved,
      () => {},
    ).get(),
    "Second.",
  );
});

test("a call hints the Orchestrator's name, the Project names and the newest task titles first", () => {
  const tasks = Array.from({ length: 12 }, (_, index) => `Task ${index + 1}`);
  const terms = callTerms({ name: "bochecha", projects: ["milagre-ade", "rd-events"], tasks });
  assert.deepEqual(terms.slice(0, 4), ["bochecha", "milagre-ade", "rd-events", "Milagre"]);
  assert.deepEqual(
    terms.filter((term) => term.startsWith("Task ")),
    ["Task 12", "Task 11", "Task 10", "Task 9", "Task 8"],
  );
  assert.ok(whisperPrompt(terms, "en").startsWith("bochecha, milagre-ade, rd-events, Milagre"));
  assert.equal(new Set(terms).size, terms.length);
});

test("a call's transcript spells its Project names when the hands-free mic only kept their sound", () => {
  const terms = callTerms({ name: "Angelo", projects: ["happiergym", "LuxMed"], tasks: ["Fix the program list"] });
  assert.equal(snapCallTerms("How many PRs on HappyRgem?", terms), "How many PRs on happiergym?");
  assert.equal(snapCallTerms("What is LuxSummed?", terms), "What is LuxMed?");
  assert.equal(snapCallTerms("Fix the program list", terms), "Fix the program list");
  assert.equal(snapCallTerms("Ok, thanks", terms), "Ok, thanks");
  assert.equal(snapCallTerms("Update the LuxMed UI.", terms), "Update the LuxMed UI.");
  assert.equal(snapCallTerms("Update the Lux Med UI.", terms), "Update the LuxMed UI.");
});
