#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const require = createRequire(import.meta.url);

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? fallback : argv[at + 1];
};
const flag = (name) => argv.includes(`--${name}`);
if (flag("help")) {
  console.log(`node scripts/dictation-eval/run.mjs [options]
  --engines apple,whisper          recognizers to score (default: both); add parakeet for Paseo's local model
  --parakeet v2,v3                 Parakeet models (v2: English, v3: 25 European languages), run with sherpa-onnx-node
                                   from <cache>/sherpa; downloaded once
  --models large-v3-turbo,small    Whisper models (default: large-v3-turbo,small); downloaded once into the cache
  --voices Samantha,Daniel,Rishi   macOS voices for English cases
  --pt-voices Luciana,Flo          macOS voices for Brazilian Portuguese cases ("Flo" means "Flo (Portuguese (Brazil))")
  --conditions clean,quiet,noisy   clean: the voice as synthesized. quiet: 22 dB softer, a voice far from the mic.
                                   noisy: quiet over a room's noise floor
  --pipelines whole,stream-main,stream
                                   whole: the recognizer hears the take at once. stream-main: the take goes through the
                                   streaming segmenter as main ships it (voice-stream.ts). stream: as this checkout does
  --variants raw,main,new,snap     raw: no vocabulary. main: the vocabulary as main builds it. new: as this checkout
                                   builds it. snap: new + term snapping. polish: snap + the AI fix-up (Claude Haiku)
  --polish                         add the polish variant (calls Claude once per clip)
  --variants snap,composer         compare with voice-dictation.ts attached and a saved insertDictation correction
  --chat                           add the chat variant: snap with the words of a Chat that already discussed the code
                                   (chat.json); with --polish also chat-polish
  --local                          add the local variant: snap + the fix-up on Apple's on-device model
  --base <ref>                     git ref "main" is read from (default: main)
  --clips <dir>                    your own recordings, <case id>.wav (any format afconvert reads), scored as voice "you"
  --cases a,b                      only these case ids
  --cache <dir>                    audio, models and the Apple CLI (default: ~/.cache/milagre-dictation-eval)
  --out <dir>                      report folder (default: <cache>/runs/<time>)`);
  process.exit(0);
}
const list = (value) =>
  String(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
const cache = path.resolve(option("cache", path.join(os.homedir(), ".cache/milagre-dictation-eval")));
const engines = list(option("engines", "apple,whisper"));
const whisperModels = list(option("models", "large-v3-turbo,small"));
const parakeetModels = list(option("parakeet", "v2,v3"));
const voices = list(option("voices", "Samantha,Daniel,Rishi"));
const ptVoices = list(option("pt-voices", "Luciana,Flo")).map((voice) =>
  voice === "Luciana" || voice.includes("(") ? voice : `${voice} (Portuguese (Brazil))`,
);
const conditions = list(option("conditions", "clean,quiet,noisy"));
const pipelines = list(option("pipelines", "whole,stream-main,stream"));
const variants = list(option("variants", "raw,main,new,snap"));
if (flag("polish") && !variants.includes("polish")) variants.push("polish");
if (flag("local") && !variants.includes("local")) variants.push("local");
if (flag("chat") && !variants.includes("chat")) variants.push("chat");
if (flag("chat") && flag("polish") && !variants.includes("chat-polish")) variants.push("chat-polish");
const baseRef = option("base", "main");
const clips = option("clips", null);
const only = option("cases", null) ? new Set(list(option("cases"))) : null;
const out = path.resolve(option("out", path.join(cache, "runs", new Date().toISOString().replace(/[:.]/g, "-"))));
fs.mkdirSync(out, { recursive: true });

const corpus = JSON.parse(fs.readFileSync(path.join(here, "corpus.json"), "utf8")).cases.filter((item) => !only || only.has(item.id));
const CHAT_TITLE = "Dictation accuracy";

const baseDir = path.join(out, `base-${baseRef.replace(/\W+/g, "_")}`);
async function loadBaseModule(name) {
  fs.mkdirSync(baseDir, { recursive: true });
  const file = path.join(baseDir, name);
  fs.writeFileSync(file, execFileSync("git", ["show", `${baseRef}:packages/shared/src/${name}`], { cwd: repo, encoding: "utf8" }));
  return import(pathToFileURL(file).href);
}
const working = await import(pathToFileURL(path.join(repo, "packages/shared/src/dictation.mjs")).href);
const base = await loadBaseModule("dictation.mjs");
const streams = {
  "stream-main": await loadBaseModule("voice-stream.ts"),
  stream: await import(pathToFileURL(path.join(repo, "packages/shared/src/voice-stream.ts")).href),
};
const lsFiles = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: repo, encoding: "utf8" }).split("\n").filter(Boolean);
const baseTerms = base.dictationTerms({ projectName: path.basename(repo), branch: "main", chatTitle: CHAT_TITLE, files: lsFiles });
const { polishDictation, polishRequest, plausible } = require(path.join(repo, "packages/core/src/dictation.cjs"));
const gitAt = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 1 << 26 });
const present = new Set(lsFiles);
const recent = [
  ...new Set(
    gitAt("log", "-n60", "--name-only", "--no-renames", "--format=", baseRef)
      .split("\n")
      .map((line) => line.trim()),
  ),
].filter((file) => file && present.has(file));
const names = recent
  .filter(
    (file) =>
      /\.(?:[cm]?[jt]sx?|swift|kt|py|go|rs|rb|java|cs|php|dart|vue|svelte)$/.test(file) && !/(?:^|\/)(?:__tests__|tests?)\/|\.(?:test|spec)\./.test(file),
  )
  .slice(0, 12)
  .flatMap((file) => (working.codeNames ? working.codeNames(gitAt("show", `${baseRef}:${file}`)) : []));
const origin = gitAt("remote", "get-url", "origin").trim();
const newTerms = working.dictationTerms({
  projectName: /([^/:]+?)(?:\.git)?\/?$/.exec(origin)?.[1] || path.basename(repo),
  branch: "main",
  chatTitle: CHAT_TITLE,
  files: lsFiles,
  recent,
  names,
});
const chatMessages = JSON.parse(fs.readFileSync(path.join(here, "chat.json"), "utf8")).messages;
const chatVocabulary = working.chatTerms
  ? working.dictationTerms({
      projectName: /([^/:]+?)(?:\.git)?\/?$/.exec(origin)?.[1] || path.basename(repo),
      branch: "main",
      chatTitle: CHAT_TITLE,
      chat: working.chatTerms(chatMessages),
      files: lsFiles,
      recent,
      names,
    })
  : newTerms;
const snap = typeof working.snapTerms === "function" ? working.snapTerms : (text) => text;
fs.writeFileSync(path.join(out, "vocabulary.json"), JSON.stringify({ base: baseTerms, new: newTerms, chat: chatVocabulary }, null, 2));

function variantOf(name, language) {
  switch (name) {
    case "raw":
      return { terms: [], prompt: "", post: (text) => text };
    case "main":
      return { terms: baseTerms, prompt: base.whisperPrompt(baseTerms, language), post: (text) => text };
    case "new":
      return { terms: newTerms, prompt: working.whisperPrompt(newTerms, language), post: (text) => text };
    case "composer": {
      const corrections = [{ heard: "insert dictation", spelling: "insertDictation" }];
      const terms = working.takeVocabulary(working.composerTerms("", "", ["voice-dictation.ts"]), corrections, newTerms);
      return { terms, prompt: working.whisperPrompt(terms, language), post: (text) => working.formatDictation(text, corrections, false, terms) };
    }
    case "chat":
    case "chat-polish":
      return { terms: chatVocabulary, prompt: working.whisperPrompt(chatVocabulary, language), post: (text) => snap(text, chatVocabulary) };
    case "snap":
    case "polish":
    case "local":
      return { terms: newTerms, prompt: working.whisperPrompt(newTerms, language), post: (text) => snap(text, newTerms) };
    default:
      throw new Error(`Unknown variant ${name}`);
  }
}

function wavPcm(file) {
  const buffer = fs.readFileSync(file);
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === "data") return buffer.buffer.slice(buffer.byteOffset + offset + 8, buffer.byteOffset + offset + 8 + size);
    offset += 8 + size + (size & 1);
  }
  throw new Error(`${file} has no data chunk`);
}

const say = (voice, text, file) =>
  execFileSync("say", ["-v", voice, "-o", file, "--data-format=LEI16@16000", text.replace(/\s*\.\.\.\s*/g, " [[slnc 1100]] ")]);
const toPcm16k = (input, file) => execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", input, file]);

function writeWav(file, samples) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples.byteLength, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.byteLength, 40);
  fs.writeFileSync(file, Buffer.concat([header, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)]));
}

// A take as a phone hears it: half a second of room before and after the voice, the voice softer, and a noise floor.
const CONDITIONS = { clean: { gain: 0, noise: null }, quiet: { gain: -22, noise: null }, noisy: { gain: -22, noise: -52 } };
function conditioned(source, name) {
  const { gain, noise } = CONDITIONS[name];
  const voice = new Int16Array(wavPcm(source));
  const pad = 8000;
  const samples = new Int16Array(voice.length + 2 * pad);
  let seed = voice.length;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
  const scale = 10 ** (gain / 20);
  const floor = noise === null ? 0 : 10 ** (noise / 20) * 32768 * Math.sqrt(3);
  let brown = 0;
  for (let i = 0; i < samples.length; i++) {
    brown = 0.98 * brown + 0.2 * random();
    const value = (i >= pad && i < pad + voice.length ? voice[i - pad] * scale : 0) + floor * brown;
    samples[i] = Math.max(-32768, Math.min(32767, Math.round(value)));
  }
  return samples;
}

function buildClips() {
  const items = [];
  for (const item of corpus) {
    const itemVoices = item.language === "pt" ? ptVoices : voices;
    for (const voice of itemVoices) {
      const key = createHash("sha1").update(`${voice}\0${item.spoken}`).digest("hex").slice(0, 10);
      const file = path.join(cache, "audio", voice, `${item.id}-${key}.wav`);
      if (!fs.existsSync(file)) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        say(voice, item.spoken, file);
      }
      for (const condition of conditions) {
        if (condition === "clean") {
          items.push({ item, voice, condition, file });
          continue;
        }
        const derived = path.join(cache, "audio", voice, condition, path.basename(file));
        if (!fs.existsSync(derived)) {
          fs.mkdirSync(path.dirname(derived), { recursive: true });
          writeWav(derived, conditioned(file, condition));
        }
        items.push({ item, voice, condition, file: derived });
      }
    }
    if (clips) {
      const recorded = fs.readdirSync(clips).find((name) => path.parse(name).name === item.id);
      if (recorded) {
        const file = path.join(out, "clips", `${item.id}.wav`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        toPcm16k(path.join(clips, recorded), file);
        items.push({ item, voice: "you", condition: "recorded", file });
      }
    }
  }
  return items;
}

function swiftTool(name) {
  const binary = path.join(cache, "bin", name);
  const source = path.join(here, `${name}.swift`);
  const stamp = `${binary}.sha`;
  const digest = createHash("sha1").update(fs.readFileSync(source)).digest("hex");
  if (!fs.existsSync(binary) || !fs.existsSync(stamp) || fs.readFileSync(stamp, "utf8") !== digest) {
    fs.mkdirSync(path.dirname(binary), { recursive: true });
    execFileSync("swiftc", ["-O", "-parse-as-library", source, "-o", binary], { stdio: "inherit" });
    fs.writeFileSync(stamp, digest);
  }
  return binary;
}
const appleCli = () => swiftTool("apple-transcribe");

function localPolish(texts, terms) {
  const input = texts.map((text) => JSON.stringify(polishRequest({ text, terms, chatTitle: CHAT_TITLE }))).join("\n");
  const result = spawnSync(swiftTool("apple-polish"), [], { input, encoding: "utf8", maxBuffer: 1 << 26 });
  if (result.status !== 0) throw new Error(`apple-polish failed: ${result.stderr}`);
  const replies = result.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  return texts.map((text, index) => {
    const reply = replies[index] ?? {};
    const answer = typeof reply.text === "string" ? reply.text.replace(/<\/?[A-Za-z_]+>/g, "").trim() : "";
    const fixed = answer && text.trim() && plausible(text, answer) ? answer : text;
    return { text: fixed, extra: reply.ms ?? 0 };
  });
}

const appleServers = new Map();
function appleServer(terms, language) {
  const locale = working.appleLocale(language) || "en-US";
  const key = `${locale}\0${terms.join("\n")}`;
  if (!appleServers.has(key)) {
    const words = path.join(out, `words-${createHash("sha1").update(terms.join("\n")).digest("hex").slice(0, 8)}.txt`);
    fs.writeFileSync(words, terms.join("\n"));
    const child = spawn(appleCli(), [locale, terms.length ? words : "-", "-"], { stdio: ["pipe", "pipe", "inherit"] });
    const waiting = [];
    readline.createInterface({ input: child.stdout }).on("line", (line) => waiting.shift()?.(JSON.parse(line)));
    appleServers.set(key, {
      child,
      transcribe: (file) =>
        new Promise((resolve) => {
          waiting.push(resolve);
          child.stdin.write(`${file}\n`);
        }),
    });
  }
  return appleServers.get(key);
}

let scratch = 0;
async function runApple(pcm, terms, language) {
  const file = path.join(out, "scratch", `${scratch++ % 64}.wav`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeWav(file, new Int16Array(pcm));
  const row = await appleServer(terms, language).transcribe(file);
  if (row.error) throw new Error(`apple-transcribe: ${row.error}`);
  return { text: row.text ?? "", ms: row.ms ?? 0 };
}

async function whisperModelFile(id) {
  const model = working.SPEECH_MODELS.desktop.find((item) => item.id === id) ?? working.SPEECH_MODELS.phone.find((item) => item.id === id);
  if (!model) throw new Error(`Unknown Whisper model ${id}`);
  const file = path.join(cache, "models", model.file);
  if (fs.existsSync(file) && fs.statSync(file).size === model.size) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  console.error(`Downloading ${model.file} (${Math.round(model.size / 1e6)} MB)…`);
  const response = await fetch(model.url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${model.url}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(data).digest("hex") !== model.sha256) throw new Error(`${model.file} failed its hash check`);
  fs.writeFileSync(file, data);
  return file;
}

const whisperContexts = new Map();
async function whisperContext(id) {
  if (!whisperContexts.has(id)) {
    const { initWhisper } = require(path.join(repo, "node_modules/@fugood/whisper.node"));
    whisperContexts.set(id, initWhisper({ filePath: await whisperModelFile(id), useGpu: true }));
  }
  return whisperContexts.get(id);
}

async function runWhisper(model, pcm, prompt, language) {
  const whisper = await whisperContext(model);
  const started = Date.now();
  const { promise } = whisper.transcribeData(pcm, {
    language: working.whisperLanguage(
      language,
      working.SPEECH_MODELS.desktop.find((item) => item.id === model),
    ),
    prompt: prompt || undefined,
    temperature: 0,
    maxThreads: Math.max(1, Math.min(8, os.availableParallelism() - 1)),
  });
  const { result, segments } = await promise;
  return { text: working.whisperText(result, segments, prompt), ms: Date.now() - started };
}

const PARAKEET = {
  v2: { dir: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8", languages: ["en"] },
  v3: { dir: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8", languages: ["en", "pt"] },
};
const parakeetRecognizers = new Map();
function parakeetRecognizer(id) {
  if (!parakeetRecognizers.has(id)) {
    const dir = path.join(cache, "models", PARAKEET[id].dir);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      console.error(`Downloading ${PARAKEET[id].dir}…`);
      execFileSync("sh", [
        "-c",
        `curl -sL https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${PARAKEET[id].dir}.tar.bz2 | tar xj -C "${path.dirname(dir)}"`,
      ]);
    }
    const sherpaDir = path.join(cache, "sherpa");
    if (!fs.existsSync(path.join(sherpaDir, "node_modules/sherpa-onnx-node"))) {
      fs.mkdirSync(sherpaDir, { recursive: true });
      if (!fs.existsSync(path.join(sherpaDir, "package.json"))) fs.writeFileSync(path.join(sherpaDir, "package.json"), '{"private":true}');
      execFileSync("npm", ["install", "sherpa-onnx-node@1.12.28", "--no-audit", "--no-fund"], { cwd: sherpaDir, stdio: "inherit" });
    }
    const sherpa = createRequire(path.join(sherpaDir, "package.json"))("sherpa-onnx-node");
    const file = (name) => path.join(dir, name);
    parakeetRecognizers.set(id, {
      sherpa,
      recognizer: new sherpa.OfflineRecognizer({
        featConfig: { sampleRate: 16000, featureDim: 80 },
        modelConfig: {
          transducer: { encoder: file("encoder.int8.onnx"), decoder: file("decoder.int8.onnx"), joiner: file("joiner.int8.onnx") },
          tokens: file("tokens.txt"),
          numThreads: Math.max(1, Math.min(4, os.availableParallelism() - 1)),
          provider: "cpu",
          modelType: "nemo_transducer",
          debug: 0,
        },
        decodingMethod: "greedy_search",
      }),
    });
  }
  return parakeetRecognizers.get(id);
}

function runParakeet(model, pcm) {
  const { recognizer } = parakeetRecognizer(model);
  const started = Date.now();
  const ints = new Int16Array(pcm);
  const samples = Float32Array.from(ints, (value) => value / 32768);
  const stream = recognizer.createStream();
  stream.acceptWaveform({ sampleRate: 16000, samples });
  recognizer.decode(stream);
  return { text: recognizer.getResult(stream).text.trim(), ms: Date.now() - started };
}

async function throughPipeline(pipeline, pcm, recognize) {
  if (pipeline === "whole") return recognize(pcm);
  let ms = 0;
  const dictation = streams[pipeline].createStreamingDictation({
    transcribe: async (part) => {
      const result = await recognize(part);
      ms += result.ms;
      return result.text;
    },
    onPartial: () => {},
  });
  dictation.append(new Int16Array(pcm));
  return { text: await dictation.finish(), ms };
}

const claudeBin = (() => {
  for (const candidate of [path.join(os.homedir(), ".local/bin/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"])
    if (fs.existsSync(candidate)) return candidate;
  return null;
})();
let polishModels = null;
async function polish(text, terms) {
  if (!polishModels) {
    const { createDictationModels } = require(path.join(repo, "packages/core/src/dictation.cjs"));
    polishModels = createDictationModels({
      cli: async (name) => (name === "claude" && claudeBin ? { command: claudeBin } : { problem: "skipped" }),
      clientVersion: "eval",
    });
    polishModels = { claude: polishModels.claude };
  }
  return (await polishDictation({ text, terms, chatTitle: CHAT_TITLE, provider: "claude" }, { models: polishModels })).text;
}

async function mapLimit(items, limit, work) {
  const results = Array.from({ length: items.length });
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await work(items[index], index);
      }
    }),
  );
  return results;
}

const words = (text) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .split(/[^\p{L}\p{N}']+/u)
    .filter(Boolean);
function wordErrors(reference, hypothesis) {
  const a = words(reference);
  const b = words(hypothesis);
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = row;
  }
  return { errors: previous[b.length], length: a.length };
}
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasTerm = (text, term) => new RegExp(`(?<![\\p{L}\\p{N}_-])${escape(term)}(?![\\p{L}\\p{N}_-])`, "u").test(text);

const items = buildClips();
console.error(`${items.length} clips, engines ${engines.join(", ")}, variants ${variants.join(", ")}`);
const rows = [];
const groups = (key) => {
  const map = new Map();
  for (const clip of items) {
    const name = key(clip);
    if (!map.has(name)) map.set(name, []);
    map.get(name).push(clip);
  }
  return map;
};
const recognizers = [
  ...(engines.includes("apple") ? [{ engine: "apple", model: "dictation" }] : []),
  ...(engines.includes("whisper") ? whisperModels.map((model) => ({ engine: "whisper", model })) : []),
  ...(engines.includes("parakeet") ? parakeetModels.map((model) => ({ engine: "parakeet", model })) : []),
];
for (const { engine, model } of recognizers) {
  // polish reuses snap's transcript; recognizing once per vocabulary keeps the run short.
  const recognized = new Map();
  for (const variant of variants) {
    for (const [group, batch] of groups((clip) => `${clip.item.language}\0${clip.condition}`)) {
      const [language, condition] = group.split("\0");
      // Apple's Portuguese dictation on macOS 27 returns one word or a garble for these voices, so it can't stand in for the phone's.
      if (engine === "apple" && language !== "en") continue;
      if (engine === "parakeet" && !PARAKEET[model].languages.includes(language)) continue;
      const setup = variantOf(variant, language);
      for (const pipeline of pipelines) {
        const vocabularyKey =
          engine === "parakeet" ? "any" : ["snap", "polish", "local"].includes(variant) ? "new" : variant === "chat-polish" ? "chat" : variant;
        const recognizeKey = `${vocabularyKey}:${group}:${pipeline}`;
        if (!recognized.has(recognizeKey)) {
          console.error(`${engine}/${model} ${vocabularyKey} ${language} ${condition} ${pipeline} (${batch.length} clips)`);
          const recognize = (pcm) =>
            engine === "apple"
              ? runApple(pcm, setup.terms, language)
              : engine === "parakeet"
                ? runParakeet(model, pcm)
                : runWhisper(model, pcm, setup.prompt, language);
          const heard = [];
          for (const clip of batch) heard.push(await throughPipeline(pipeline, wavPcm(clip.file), recognize));
          recognized.set(recognizeKey, heard);
        }
        const heard = recognized.get(recognizeKey);
        const finals =
          variant === "local"
            ? localPolish(
                batch.map((clip, index) => setup.post(heard[index].text)),
                setup.terms,
              )
            : await mapLimit(batch, variant.endsWith("polish") ? 6 : 1, async (clip, index) => {
                const snapped = setup.post(heard[index].text);
                if (!variant.endsWith("polish")) return { text: snapped, extra: 0 };
                const started = Date.now();
                return { text: await polish(snapped, setup.terms), extra: Date.now() - started };
              });
        batch.forEach((clip, index) => {
          const text = finals[index].text;
          const { errors, length } = wordErrors(clip.item.expected, text);
          const found = clip.item.terms.filter((term) => hasTerm(text, term));
          rows.push({
            engine,
            model,
            variant,
            pipeline,
            condition,
            voice: clip.voice,
            language,
            id: clip.item.id,
            control: clip.item.terms.length === 0,
            expected: clip.item.expected,
            heard: heard[index].text,
            text,
            errors,
            length,
            terms: clip.item.terms.length,
            found: found.length,
            missed: clip.item.terms.filter((term) => !found.includes(term)),
            ms: heard[index].ms + finals[index].extra,
          });
        });
      }
    }
  }
}
for (const server of appleServers.values()) server.child.stdin.end();
for (const context of whisperContexts.values()) await (await context).release?.();

const percent = (value) => `${(100 * value).toFixed(1)}%`;
function summarize(filter) {
  const picked = rows.filter(filter);
  const termTotal = picked.reduce((sum, row) => sum + row.terms, 0);
  const termFound = picked.reduce((sum, row) => sum + row.found, 0);
  const speech = picked.filter((row) => !row.control);
  const controls = picked.filter((row) => row.control);
  const wer = (set) =>
    set.reduce((sum, row) => sum + row.errors, 0) /
    Math.max(
      1,
      set.reduce((sum, row) => sum + row.length, 0),
    );
  return {
    clips: picked.length,
    termRecall: termTotal ? termFound / termTotal : 0,
    wer: wer(speech),
    controlWer: wer(controls),
    ms: picked.reduce((sum, row) => sum + row.ms, 0) / Math.max(1, picked.length),
  };
}
const lines = [
  `# Dictation eval`,
  "",
  `${items.length} clips · voices ${[...new Set(items.map((clip) => clip.voice))].join(", ")} · vocabulary ${baseRef}: ${baseTerms.length} terms, this checkout: ${newTerms.length}`,
  "",
  "WER counts every word, controls and term cases alike; term recall is the share of technical words spelled exactly.",
  "",
];
const languages = [...new Set(items.map((clip) => clip.item.language))];
const allConditions = [...new Set(items.map((clip) => clip.condition))];
const cells = languages.flatMap((language) => allConditions.map((condition) => ({ language, condition })));
lines.push(
  `| Recognizer | Variant | Pipeline | ${cells.map((cell) => `${cell.language} ${cell.condition} WER`).join(" | ")} | Term recall | ms/clip |`,
  `|---|---|---|${cells.map(() => "---").join("|")}|---|---|`,
);
const summary = [];
const allWer = (filter) => {
  const picked = rows.filter(filter);
  return (
    picked.reduce((sum, row) => sum + row.errors, 0) /
    Math.max(
      1,
      picked.reduce((sum, row) => sum + row.length, 0),
    )
  );
};
for (const { engine, model } of recognizers)
  for (const variant of variants)
    for (const pipeline of pipelines) {
      const mine = (row) => row.engine === engine && row.model === model && row.variant === variant && row.pipeline === pipeline;
      const result = summarize(mine);
      if (!result.clips) continue;
      const byCell = cells.map(({ language, condition }) => {
        const filter = (row) => mine(row) && row.language === language && row.condition === condition;
        return rows.some(filter) ? allWer(filter) : null;
      });
      summary.push({ engine, model, variant, pipeline, ...result, cells: cells.map((cell, index) => ({ ...cell, wer: byCell[index] })) });
      lines.push(
        `| ${engine} ${model} | ${variant} | ${pipeline} | ${byCell.map((wer) => (wer === null ? "–" : percent(wer))).join(" | ")} | ${percent(result.termRecall)} | ${Math.round(result.ms)} |`,
      );
    }
const missedCount = new Map();
for (const row of rows.filter((item) => item.variant === variants.at(-1)))
  for (const term of row.missed) missedCount.set(term, (missedCount.get(term) ?? 0) + 1);
lines.push(
  "",
  `## Most missed terms (${variants.at(-1)})`,
  "",
  [...missedCount]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([term, count]) => `${term} ×${count}`)
    .join(", ") || "none",
);
fs.writeFileSync(path.join(out, "report.md"), `${lines.join("\n")}\n`);
fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ summary, rows }, null, 2));
console.log(lines.join("\n"));
console.log(`\nTranscripts: ${path.join(out, "results.json")}`);
