/** "auto" lets Whisper detect languages. Explicit languages can use Apple dictation; `locale` is its default region. */
export const DICTATION_LANGUAGES = [
  { code: "auto", name: "Automatic", locale: null },
  { code: "en", name: "English", locale: "en-US" },
  { code: "pt", name: "Portuguese", locale: "pt-BR" },
  { code: "es", name: "Spanish", locale: "es-ES" },
  { code: "fr", name: "French", locale: "fr-FR" },
  { code: "de", name: "German", locale: "de-DE" },
  { code: "it", name: "Italian", locale: "it-IT" },
  { code: "nl", name: "Dutch", locale: "nl-NL" },
  { code: "sv", name: "Swedish", locale: "sv-SE" },
  { code: "da", name: "Danish", locale: "da-DK" },
  { code: "no", name: "Norwegian", locale: "nb-NO" },
  { code: "fi", name: "Finnish", locale: "fi-FI" },
  { code: "pl", name: "Polish", locale: "pl-PL" },
  { code: "cs", name: "Czech", locale: "cs-CZ" },
  { code: "ro", name: "Romanian", locale: "ro-RO" },
  { code: "hu", name: "Hungarian", locale: "hu-HU" },
  { code: "el", name: "Greek", locale: "el-GR" },
  { code: "tr", name: "Turkish", locale: "tr-TR" },
  { code: "ru", name: "Russian", locale: "ru-RU" },
  { code: "uk", name: "Ukrainian", locale: "uk-UA" },
  { code: "ar", name: "Arabic", locale: "ar-SA" },
  { code: "he", name: "Hebrew", locale: "he-IL" },
  { code: "hi", name: "Hindi", locale: "hi-IN" },
  { code: "id", name: "Indonesian", locale: "id-ID" },
  { code: "ms", name: "Malay", locale: "ms-MY" },
  { code: "th", name: "Thai", locale: "th-TH" },
  { code: "vi", name: "Vietnamese", locale: "vi-VN" },
  { code: "ja", name: "Japanese", locale: "ja-JP" },
  { code: "ko", name: "Korean", locale: "ko-KR" },
  { code: "zh", name: "Chinese", locale: "zh-CN" },
];

const CODES = new Set(DICTATION_LANGUAGES.map((language) => language.code));

export function dictationLanguage(value) {
  if (value === "pt-en") return "auto";
  return typeof value === "string" && CODES.has(value) ? value : "auto";
}

/**
 * The locale Apple transcribes in: the picked language's, or "" for the phone's first preferred language, which the
 * native side reads (its UI language, not the region format: "en-BR" is English with Brazilian dates, which no recognizer has).
 */
export function appleLocale(language) {
  return DICTATION_LANGUAGES.find((item) => item.code === language)?.locale ?? "";
}

const APP_TERMS = [
  "Milagre",
  "Claude",
  "Claude Code",
  "Codex",
  "Antigravity",
  "Kiro",
  "Opus",
  "Sonnet",
  "Haiku",
  "Worktree",
  "Chat",
  "Routine",
  "Heartbeat",
  "MCP",
  "ACP",
  "pull request",
];
const DEV_TERMS = [
  "GitHub",
  "OpenAI",
  "Gemini",
  "GPT",
  "Anthropic",
  "TypeScript",
  "JavaScript",
  "React",
  "React Native",
  "Expo",
  "Expo Router",
  "Electron",
  "Node",
  "npm",
  "Vite",
  "Tailwind",
  "Supabase",
  "Vercel",
  "Cloudflare",
  "Docker",
  "Postgres",
  "Linear",
  "Slack",
  "Xcode",
  "TestFlight",
  "iOS",
  "iPad",
  "Android",
  "API",
  "CLI",
  "SDK",
  "JSON",
  "CI",
  "PR",
  "OTA",
  "EAS",
];
const NOISE = new Set(["src", "lib", "dist", "build", "test", "tests", "app", "apps", "packages", "index", "main", "utils", "scripts", "docs", "assets"]);
const MAX_TERMS = 150;
/** Task titles are long and change every day; past a few they crowd the names out of Whisper's prompt. */
const CALL_TASKS = 5;
const RECENT_FILES = 20;
const CODE_NAME = /[a-z][A-Z]|^[A-Z][a-z]+[A-Z]|[a-z]_[a-z]/;

function stem(file) {
  const name = String(file).split("/").at(-1) ?? "";
  const base = name.replace(/\..*$/, "");
  return base.length >= 3 && /[A-Za-z]/.test(base) && !NOISE.has(base.toLowerCase()) ? base : "";
}

function fileTerm(file) {
  const name = String(file).split("/").at(-1) ?? "";
  const base = stem(file);
  if (!base) return "";
  if (CODE_NAME.test(base)) return base;
  return /\.[A-Za-z0-9]{1,5}$/.test(name) ? name : "";
}

/**
 * The names a source file declares that someone would say: functions, classes, types and exported constants with more
 * than one word in them (`createStreamingDictation`, `PromptComposer`, `snap_terms`), in the order they appear, at most `limit`.
 */
export function codeNames(source, limit = 8) {
  const names = [];
  const add = (name) => {
    if (name.length >= 6 && CODE_NAME.test(name) && !names.includes(name)) names.push(name);
  };
  const text = String(source ?? "").slice(0, 200_000);
  const declaration =
    /^[ \t]*(?:(?:export|default|async|public|private|internal|static|pub|open|final)\s+)*(?:function\*?|class|def|func|fn|struct|protocol|enum|interface|type)\s+([A-Za-z_$][\w$]*)/gm;
  for (const match of text.matchAll(declaration)) add(match[1]);
  for (const match of text.matchAll(/^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) add(match[1]);
  for (const match of text.matchAll(/module\.exports\s*=\s*\{([^}]*)\}/g))
    for (const name of match[1].split(/[\s,:]+/)) if (/^[A-Za-z_$][\w$]*$/.test(name)) add(name);
  return names.slice(0, limit);
}

const FILE_NAME =
  /[\w.-]*[A-Za-z][\w-]*\.(?:[cm]?[jt]sx?|d\.ts|json|md|mdx|swift|kt|kts|py|go|rs|rb|java|cs|css|scss|html|ya?ml|toml|sh|sql|vue|svelte|dart|php|gradle|plist|xml)(?!\w|\.\w)/g;

/**
 * The names a Chat has already used, which the next message likely says again: file names as fileTerm names them
 * (`voice-dictation.ts`, `PromptComposer`, from a path or on their own), code names (`useDictation`, `PromptComposer`) and short acronyms in backticks. `messages` are
 * the Chat's message bodies, oldest first; the newest count first. At most `limit`.
 */
export function chatTerms(messages, limit = 40) {
  const found = [];
  const add = (term) => {
    if (term && !found.includes(term)) found.push(term);
  };
  for (const body of [...(messages ?? [])].toReversed()) {
    if (found.length >= limit) break;
    const text = String(body ?? "")
      .slice(0, 20_000)
      .replace(/https?:\/\/\S+/g, " ");
    for (const match of text.matchAll(FILE_NAME)) {
      add(fileTerm(match[0]));
    }
    for (const match of text.matchAll(/(?<![\w./-])[A-Za-z_$][\w$]{5,}(?![\w.(/-]*\.[a-z])/g)) if (CODE_NAME.test(match[0])) add(match[0]);
    for (const match of text.matchAll(/`([A-Z][A-Z0-9]{1,5})`/g)) add(match[1]);
  }
  return found.slice(0, limit);
}

/**
 * The words a dictated message about this project likely contains, most telling first: the app's names, the project, branch
 * and Chat title, the names the Chat has already used (`chat`, from chatTerms), then what the user is working on (the files
 * changed most recently, `recent`, and the names declared in them, `names`), the usual tools and services, then the rest of the project's code names (PascalCase and camelCase file
 * names, which recognizers split or swap for common words) and its folders. Unique, at most 150.
 */
export function dictationTerms({ projectName, branch, chatTitle, chat = [], files = [], recent = [], names = [] } = {}) {
  const terms = [...APP_TERMS];
  if (projectName) terms.push(projectName);
  if (branch && !/^(main|master|HEAD)$/.test(branch)) terms.push(branch.replace(/^[^/]+\//, "").replace(/[-_]+/g, " "));
  if (chatTitle) terms.push(chatTitle);
  terms.push(...chat);
  const visible = (file) =>
    !String(file)
      .split("/")
      .some((part) => part.startsWith("."));
  const working = recent.filter(visible).slice(0, RECENT_FILES).map(fileTerm).filter(Boolean);
  for (let i = 0, j = 0; i < working.length || j < names.length; i++, j += 2) {
    if (i < working.length) terms.push(working[i]);
    terms.push(...names.slice(j, j + 2));
  }
  terms.push(...DEV_TERMS);
  const code = [];
  const folders = [];
  for (const file of files) {
    if (!visible(file)) continue;
    const parts = String(file).split("/");
    const name = stem(file);
    if (name && CODE_NAME.test(name)) code.push(name);
    for (const folder of parts.slice(0, -1)) if (!NOISE.has(folder.toLowerCase()) && !folder.includes(".")) folders.push(folder);
  }
  terms.push(...code, ...folders);
  const seen = new Set();
  return terms
    .map((term) => String(term).trim())
    .filter((term) => {
      const key = term.toLowerCase();
      if (!term || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_TERMS);
}

export function composerTerms(draft = "", selected = "", attachments = [], quotes = []) {
  const names = attachments.slice(0, 32).map((path) => path.split(/[\\/]/).at(-1));
  return [...new Set([...names, ...chatTerms([draft, ...quotes.slice(-8), selected])])].filter((name) => name && name.length <= 128);
}

export function takeVocabulary(focused, corrections, context) {
  return [...new Set([...focused, ...corrections.map((item) => item.spelling), ...context])].slice(0, MAX_TERMS);
}

export function recognitionVocabulary(anchor, context, symbols) {
  const focused = composerTerms(anchor.draft, anchor.draft?.slice(anchor.selection.start, anchor.selection.end), anchor.attachments, anchor.quotes);
  let terms = focused;
  let corrections = [];
  void context
    .then((result) => {
      corrections = result?.corrections ?? [];
      terms = takeVocabulary(focused, corrections, result?.terms ?? []);
    })
    .catch(() => {});
  return {
    get terms() {
      return terms;
    },
    preview: (text) => (corrections.length ? text : snapTerms(text, terms)),
    format: (text) => formatDictation(text, corrections, symbols, terms),
  };
}

export function editedCorrection(before, after, selected = "") {
  const original = before.trim().split(/\s+/);
  const edited = after.trim().split(/\s+/);
  let start = 0;
  while (start < original.length && original[start] === edited[start]) start++;
  let a = original.length,
    b = edited.length;
  while (a > start && b > start && original[a - 1] === edited[b - 1]) {
    a--;
    b--;
  }
  const heard = original.slice(start, a).join(" ");
  const spelling = edited.slice(start, b).join(" ");
  if (heard && spelling && heard.length <= 128 && spelling.length <= 128 && (!selected || selected === spelling)) return { heard, spelling };
  return { heard: "", spelling: selected.slice(0, 128) };
}

export function formatDictation(text, corrections, symbols, terms = []) {
  if (corrections.length) {
    const byHeard = new Map(corrections.map(({ heard, spelling }) => [heard.toLowerCase(), spelling]));
    const phrases = [...byHeard.keys()].filter(Boolean).sort((a, b) => b.length - a.length);
    if (phrases.length) {
      const escaped = phrases.map((phrase) => phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const pattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${escaped.join("|")})(?![\\p{L}\\p{M}\\p{N}_])`, "giu");
      let start = 0;
      let result = "";
      for (const match of text.matchAll(pattern)) {
        result += snapTerms(text.slice(start, match.index), terms) + (byHeard.get(match[0].toLowerCase()) ?? match[0]);
        start = match.index + match[0].length;
      }
      text = result + snapTerms(text.slice(start), terms);
    }
  } else text = snapTerms(text, terms);
  if (!symbols) return text;
  return text.replace(/\bbacktick\s+(.+?)\s+backtick\b/gi, (_, code) => "`" + code + "`").replace(/[ \t]*\binsert (?:a )?new ?line\b[.,]?[ \t]*/gi, "\n");
}

const keyOf = (text) =>
  String(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]/gu, "");

const BRANDS = new Set(
  [
    "Milagre",
    "Claude",
    "Claude Code",
    "Codex",
    "Antigravity",
    "Kiro",
    "GitHub",
    "OpenAI",
    "Gemini",
    "Anthropic",
    "TypeScript",
    "JavaScript",
    "Supabase",
    "Vercel",
    "Cloudflare",
    "TestFlight",
    "Xcode",
    "iPad",
    "iOS",
    "Android",
    "npm",
  ].map(keyOf),
);
const CODE_CUES = new Set(
  "function functions hook hooks component components method methods class type interface module variable prop props screen helper constant struct enum endpoint command tool test file função funções componente componentes arquivo método classe tela".split(
    " ",
  ),
);
const DOT_WORDS = new Set(["dot", "ponto", "punto", "point"]);
const MAX_WINDOW = 7;
const NEAR_WINDOW = 3;

function skeleton(text) {
  return keyOf(text)
    .replace(/ph/g, "f")
    .replace(/ck|q/g, "k")
    .replace(/x/g, "ks")
    .replace(/c/g, "k")
    .replace(/z/g, "s")
    .replace(/v/g, "f")
    .replace(/[aeiouhwy]/g, "")
    .replace(/(.)\1+/g, "$1");
}

function termShape(term) {
  const parts = term.split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean);
  const key = keyOf(term);
  return {
    term,
    key,
    brand: BRANDS.has(key),
    file: /\.[A-Za-z0-9]{1,5}$/.test(term) && !/\s/.test(term),
    marked: /.[A-Z]/.test(term) || /^[A-Z0-9]{2,}$/.test(term) || /[._-]/.test(term) || BRANDS.has(key),
    parts: parts.length,
    code: CODE_NAME.test(term) && !/\s/.test(term),
  };
}

/**
 * The transcript with the project's terms spelled as the project spells them, where the recognizer heard their sounds
 * but wrote other words: "code X" > "Codex", "voice dictation dot ts" > "voice-dictation.ts", "N P M" > "npm",
 * "the use dictation hook" > "the useDictation hook", "OpenVoiceDictation.ts" > "Open voice-dictation.ts". A name that is
 * no English word is also matched by its sound ("Milliger" > "Milagre"); anything else needs its exact letters, and a
 * misheard sound is left for the AI fix-up. A two-word code name ("prompt editor") needs a word around it that says it is
 * code (hook, function, file...), because the same two words are ordinary speech.
 */
export function snapTerms(text, terms, names = []) {
  const source = String(text ?? "");
  if (!source || !terms?.length) return source;
  const named = new Set(names.map((name) => keyOf(String(name))));
  const shapes = new Map();
  const sounds = new Map();
  for (const term of terms) {
    const shape = termShape(String(term));
    if (named.has(shape.key)) shape.brand = true;
    if (shape.key.length < 2 || shapes.has(shape.key)) continue;
    shapes.set(shape.key, shape);
    const sound = skeleton(shape.term);
    if (shape.brand && sound.length >= 4 && !sounds.has(sound)) sounds.set(sound, shape);
  }
  const tokens = [...source.matchAll(/[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}_'\u2019-]|\.(?=[\p{L}\p{N}]))*/gu)].map((match) => ({
    text: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
  const joinable = (left, right) => /^[\s.-]*$/.test(source.slice(left.end, right.start));
  const cueNear = (from, to) =>
    [tokens[from - 1], tokens[from - 2], tokens[to + 1], tokens[to + 2]].some((token) => token && CODE_CUES.has(token.text.toLowerCase()));
  const trusted = (shape, from, size) => {
    if (shape.file || shape.brand) return true;
    if (size === 1) return shape.marked;
    if (tokens.slice(from, from + size).every((token) => token.text.length === 1)) return true;
    if (shape.code) return shape.parts >= 3 || cueNear(from, from + size - 1);
    if (/\s/.test(shape.term)) return /\s[A-Z]/.test(shape.term);
    return shape.marked;
  };
  const glued = (token) => {
    for (let at = 1; at < token.text.length - 2; at++) {
      if (!/[a-z]/.test(token.text[at - 1]) || !/[A-Z]/.test(token.text[at])) continue;
      const shape = shapes.get(keyOf(token.text.slice(at)));
      if (shape && (shape.file || (shape.code && shape.parts >= 2))) return { prefix: token.text.slice(0, at), shape };
    }
    return null;
  };
  const windowAt = (i, size) => {
    const window = tokens.slice(i, i + size);
    return window.some((token, index) => index > 0 && !joinable(window[index - 1], token)) ? null : window;
  };
  const exactAt = (i, size) => {
    const window = windowAt(i, size);
    if (!window) return null;
    const spokenDot = window.some((token, index) => index > 0 && index < size - 1 && DOT_WORDS.has(token.text.toLowerCase()));
    const candidates = [keyOf(window.map((token) => token.text).join(""))];
    if (spokenDot)
      candidates.push(
        keyOf(
          window
            .filter((token) => !DOT_WORDS.has(token.text.toLowerCase()))
            .map((token) => token.text)
            .join(""),
        ),
      );
    for (const [index, key] of candidates.entries()) {
      const shape = shapes.get(key);
      if (shape && (index === 0 || shape.file) && trusted(shape, i, size)) return { start: window[0].start, end: window.at(-1).end, term: shape.term, size };
    }
    return null;
  };
  const soundAt = (i, size) => {
    const window = windowAt(i, size);
    const near = window && sounds.get(skeleton(window.map((token) => token.text).join("")));
    if (!near || skeleton(near.term)[0] !== skeleton(window[0].text)[0]) return null;
    return { start: window[0].start, end: window.at(-1).end, term: near.term, size };
  };
  const edits = [];
  for (let i = 0; i < tokens.length;) {
    let matched = null;
    for (let size = Math.min(MAX_WINDOW, tokens.length - i); size >= 1 && !matched; size--) matched = exactAt(i, size);
    for (let size = 1; size <= Math.min(NEAR_WINDOW, tokens.length - i) && !matched; size++) matched = soundAt(i, size);
    const joined = !matched && glued(tokens[i]);
    if (joined) matched = { start: tokens[i].start, end: tokens[i].end, term: `${joined.prefix} ${joined.shape.term}`, size: 1 };
    if (matched) {
      if (source.slice(matched.start, matched.end) !== matched.term) edits.push(matched);
      i += matched.size;
    } else i++;
  }
  let result = source;
  for (const edit of edits.toReversed()) result = result.slice(0, edit.start) + edit.term + result.slice(edit.end);
  return result;
}

export const DICTATION_SHORTCUT_MODES = Object.freeze([
  { value: "hold", label: "Hold to talk", description: "Talk while you hold the shortcut. Letting go finishes the take." },
  { value: "toggle", label: "Press to start, press to stop", description: "Press once to talk, again to finish. Escape discards the take." },
]);

export function dictationShortcutMode(value) {
  return value === "toggle" ? "toggle" : "hold";
}

export const DICTATION_FIX_MODELS = Object.freeze([
  { value: "auto", label: "Automatic", name: "", description: "The smallest model of the Chat's agent" },
  { value: "claude", label: "Claude Haiku 4.5", name: "Claude Haiku", description: "" },
  { value: "codex", label: "Codex · GPT-6 Luna", name: "GPT-6 Luna", description: "" },
  { value: "antigravity", label: "Antigravity · Gemini 3.8 Flash", name: "Gemini Flash", description: "" },
  { value: "kiro", label: "Kiro · Claude Haiku 4.5", name: "Kiro Haiku", description: "" },
]);

export function dictationFixModel(value) {
  return DICTATION_FIX_MODELS.some((model) => model.value === value) ? value : "auto";
}

/** The agent a take's fix-up asks first: the picked one, or for Automatic the Chat's own (Claude when it has none). */
export function fixUpProvider(model, chatProvider) {
  const picked = dictationFixModel(model);
  if (picked !== "auto") return picked;
  if (chatProvider === "pi") return "pi";
  return DICTATION_FIX_MODELS.some((item) => item.value === chatProvider && item.value !== "auto") ? chatProvider : "claude";
}

export function fixUpModelName(model, chatProvider) {
  const provider = fixUpProvider(model, chatProvider);
  return DICTATION_FIX_MODELS.find((item) => item.value === provider)?.name ?? "";
}

// Whisper reads at most 224 tokens of prompt and drops the start of a longer one; about 600 characters stays under that.
const PROMPT_CHARACTERS = 600;
const MULTILINGUAL_HINT = "Olá, vamos conversar and switch languages when needed.";

/** Whisper's prompt: the terms as a comma list, cut at a term boundary so the most telling ones stay. */
export function whisperPrompt(terms, language) {
  const hint = language && dictationLanguage(language) === "auto" ? `${MULTILINGUAL_HINT} ` : "";
  let prompt = "";
  for (const term of terms) {
    const next = prompt ? `${prompt}, ${term}` : term;
    if (hint.length + next.length > PROMPT_CHARACTERS) break;
    prompt = next;
  }
  return `${hint}${prompt ? `${prompt}.` : ""}`.trimEnd();
}

/**
 * The language Whisper is told to listen for: the saved preference, or English for a model that only knows English
 * (which never detects or transcribes anything else).
 */
export function whisperLanguage(language, model) {
  return model?.english ? "en" : dictationLanguage(language);
}

const WHISPER_REVISION = "5359861c739e955e79d9a303bcbc70fb988958b1";
const whisperModel = (id, purpose, name, file, size, sha256, { english = false, accuracy, speed }) => {
  const url = `https://huggingface.co/ggerganov/whisper.cpp/resolve/${WHISPER_REVISION}/${file}`;
  return { id, engine: "whisper", purpose, name, english, accuracy, speed, file, size, sha256, url, files: [{ file, size, sha256, url }] };
};
const PARAKEET_REPO = "csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8";
const PARAKEET_REVISION = "ed5d745623472f97cfc2e6c2916ee248798fc5a8";
const PARAKEET_FILES = [
  ["encoder.int8.onnx", 652282294, "1afbe69c1ffdabee94755f42e4daf1d93549131a3da11356bda84fcef0f2c479"],
  ["decoder.int8.onnx", 11845274, "0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5"],
  ["joiner.int8.onnx", 6355277, "cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98"],
  ["tokens.txt", 93939, "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d"],
].map(([name, size, sha256]) => ({
  file: `parakeet-tdt-0.6b-v3/${name}`,
  size,
  sha256,
  url: `https://huggingface.co/${PARAKEET_REPO}/resolve/${PARAKEET_REVISION}/${name}`,
}));
// NVIDIA Parakeet TDT 0.6B v3: 25 European languages, detected on its own. It takes no prompt, so the project's words reach
// it only through snapTerms and the fix-up; on Brazilian Portuguese it trails Whisper (scripts/dictation-eval).
const PARAKEET = {
  id: "parakeet-v3",
  engine: "parakeet",
  purpose: "Fastest, English and European languages",
  name: "Parakeet TDT 0.6B v3",
  english: false,
  accuracy: 2,
  speed: 3,
  size: PARAKEET_FILES.reduce((sum, file) => sum + file.size, 0),
  files: PARAKEET_FILES,
};
// The same weights converted for Core ML by FluidAudio, which the iPhone runs on its Neural Engine.
const COREML_REPO = "FluidInference/parakeet-tdt-0.6b-v3-coreml";
const COREML_REVISION = "7dd20fe6b1797d35f5e3307e8b1732d9a178edfe";
const COREML_FILES = [
  ["Preprocessor.mlmodelc/analytics/coremldata.bin", 243, "c9beeb989c8d66f8be11df59bc6df277ec76cee404f6865b46243835ef562f6d"],
  ["Preprocessor.mlmodelc/coremldata.bin", 486, "dbde3f2300842c1fd51ef3ff948a0bcffe65ffd2dca10707f2509f32c1d65b1d"],
  ["Preprocessor.mlmodelc/metadata.json", 2841, "2a98699e22d279dd37fa1d238aeb1c6db1df0d6fad687775324157689d8f3acf"],
  ["Preprocessor.mlmodelc/model.mil", 28181, "4b8518a956450fec57f06c2a21bdffc26973f7f1fa6842fb38fe917f896b6b93"],
  ["Preprocessor.mlmodelc/weights/weight.bin", 491072, "129b76e3aeafa8afa3ea76d995b964b145fe83700d579f6ff42c4c38fa0968ea"],
  ["Encoder.mlmodelc/analytics/coremldata.bin", 243, "42e638870d73f26b332918a3496ce36793fbb413a81cbd3d16ba01328637a105"],
  ["Encoder.mlmodelc/coremldata.bin", 485, "d48034a167a82e88fc3df64f60af963ab3983538271175b8319e7d5720a0fb86"],
  ["Encoder.mlmodelc/metadata.json", 2921, "da24da9cca943fb29d7fa8e376d57fca7cb3aa08ca51b956b0b0e56813f087e9"],
  ["Encoder.mlmodelc/model.mil", 959769, "ed7b19156ca29fa7dfd6891deb9fda4b0e8893f68597c985d135736546a43808"],
  ["Encoder.mlmodelc/weights/weight.bin", 445187200, "e2020f323703477a5b21d7c2d282c403e371afb5962e79877e3033e73ba6f421"],
  ["Decoder.mlmodelc/analytics/coremldata.bin", 243, "4238c4e81ecd0dc94bd7dfbb60f7e2cc824107c1ffe0387b8607b72833dba350"],
  ["Decoder.mlmodelc/coremldata.bin", 554, "18647af085d87bd8f3121c8a9b4d4564c1ede038dab63d295b4e745cf2d7fb99"],
  ["Decoder.mlmodelc/metadata.json", 3427, "a39e93cd8371b8ded92635c7804fcd0590f0d1dd9415c6d19a0484be073077d9"],
  ["Decoder.mlmodelc/model.mil", 13110, "ef2a0a281695398a62fde86ac269c68f73d5b578d7ed3b31f2ba91a2d1ea1f35"],
  ["Decoder.mlmodelc/weights/weight.bin", 23604992, "48adf0f0d47c406c8253d4f7fef967436a39da14f5a65e66d5a4b407be355d41"],
  ["JointDecisionv3.mlmodelc/analytics/coremldata.bin", 243, "26def4bf73dd56d29dee21c8ef97cb8969e62f6120ed1adc91e46828e2737b6c"],
  ["JointDecisionv3.mlmodelc/coremldata.bin", 521, "f5fc08b741400f0088492c9e839418b1e18522f19cba28d361dd030c5f398342"],
  ["JointDecisionv3.mlmodelc/metadata.json", 3453, "d9307211b9a37e0f0ac260c7660b1571a3de25841035cfdf9b58fd40425f890f"],
  ["JointDecisionv3.mlmodelc/model.mil", 11775, "be60732943389a047175111a83f8839f3eb39d4803adafa828a0871b2f39818d"],
  ["JointDecisionv3.mlmodelc/weights/weight.bin", 12642764, "4e0e63d840032f7f07ddb1d64446051166281e5491bf22da8a945c41f6eedb3e"],
  ["parakeet_vocab.json", 151122, "7ec60e05f1b24480736ec0eed40900f4626bce1fa9a60fd700ec7e2a59198735"],
].map(([name, size, sha256]) => ({
  file: `parakeet-tdt-0.6b-v3-coreml/${name}`,
  size,
  sha256,
  url: `https://huggingface.co/${COREML_REPO}/resolve/${COREML_REVISION}/${name}`,
}));
const PHONE_PARAKEET = { ...PARAKEET, purpose: "Fast, English and European languages" };
const TURBO = ["ggml-large-v3-turbo-q5_0.bin", 574041195, "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2"];
const MEDIUM_EN = ["ggml-medium.en-q5_0.bin", 539225533, "76733e26ad8fe1c7a5bf7531a9d41917b2adc0f20f2e4f5531688a8c6cd88eb0"];
const SMALL = ["ggml-small-q5_1.bin", 190085487, "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb"];
const SMALL_EN = ["ggml-small.en-q5_1.bin", 190098681, "bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30"];
const BASE = ["ggml-base-q5_1.bin", 59707625, "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898"];
const TINY = ["ggml-tiny-q5_1.bin", 32152673, "818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7"];

/** Each platform's models; the first is the default. `accuracy` and `speed` are 1..3, relative on that platform. */
export const SPEECH_MODELS = {
  desktop: [
    whisperModel("large-v3-turbo", "Best, any language", "Whisper Large v3 Turbo", ...TURBO, { accuracy: 3, speed: 2 }),
    whisperModel("medium-en", "Best for English", "Whisper Medium.en", ...MEDIUM_EN, { english: true, accuracy: 3, speed: 2 }),
    PARAKEET,
    whisperModel("small", "Balanced, any language", "Whisper Small", ...SMALL, { accuracy: 2, speed: 3 }),
    whisperModel("base", "Fastest, any language", "Whisper Base", ...BASE, { accuracy: 1, speed: 3 }),
  ],
  phone: [
    whisperModel("small", "Balanced, any language", "Whisper Small", ...SMALL, { accuracy: 2, speed: 2 }),
    whisperModel("large-v3-turbo", "Most accurate, needs a recent phone", "Whisper Large v3 Turbo", ...TURBO, { accuracy: 3, speed: 1 }),
    PHONE_PARAKEET,
    whisperModel("small-en", "Balanced, English", "Whisper Small.en", ...SMALL_EN, { english: true, accuracy: 2, speed: 2 }),
    whisperModel("base", "Fast, any language", "Whisper Base", ...BASE, { accuracy: 1, speed: 3 }),
    whisperModel("tiny", "Fastest, any language", "Whisper Tiny", ...TINY, { accuracy: 1, speed: 3 }),
  ],
};

/** The phone's models on `os`: an iPhone runs Parakeet from its Core ML files, Android from the ONNX ones. */
export function phoneSpeechModels(os) {
  if (os !== "ios") return SPEECH_MODELS.phone;
  const parakeet = { ...PHONE_PARAKEET, files: COREML_FILES, size: COREML_FILES.reduce((sum, file) => sum + file.size, 0) };
  return SPEECH_MODELS.phone.map((model) => (model.id === parakeet.id ? parakeet : model));
}

export function speechModelFor(platform, id) {
  const models = SPEECH_MODELS[platform];
  return models.find((model) => model.id === id) ?? models[0];
}

const NON_SPEECH = /\[(?:BLANK_AUDIO|MUSIC|NOISE|SILENCE|INAUDIBLE)[^\]]*\]|\((?:music|silence|noise|inaudible)[^)]*\)/gi;

// Whisper writes lines it learned from video captions for sound with no words in it; matched by letters alone.
const CAPTION_LINES = [
  "E aí",
  "Eaí",
  "E aí galera",
  "E aí pessoal",
  "Obrigado por assistir",
  "Obrigada por assistir",
  "Até a próxima",
  "Até o próximo vídeo",
  "Inscreva-se no canal",
  "Legendas pela comunidade Amara.org",
  "Thanks for watching",
  "Thank you for watching",
  "Thank you so much for watching",
  "Please subscribe",
  "Don't forget to subscribe",
  "Like and subscribe",
  "See you next time",
  "See you in the next video",
  "Bye bye",
  "Subtitles by the Amara.org community",
  "Gracias por ver",
  "Gracias por ver el video",
  "Suscríbete",
  "Suscríbete al canal",
  "Hasta la próxima",
  "Subtítulos realizados por la comunidad de Amara.org",
  "Merci d'avoir regardé",
  "Merci d'avoir regardé cette vidéo",
  "Abonnez-vous",
  "À bientôt",
  "Sous-titres réalisés par la communauté d'Amara.org",
  "Danke fürs Zuschauen",
  "Vielen Dank fürs Zuschauen",
  "Bis zum nächsten Mal",
  "Untertitel im Auftrag des ZDF",
  "Untertitelung des ZDF",
  "Untertitel von Stephanie Geiges",
  "Grazie per aver guardato",
  "Alla prossima",
  "Iscriviti al canale",
  "Sottotitoli creati dalla comunità Amara.org",
  "Bedankt voor het kijken",
  "Tot de volgende keer",
  "Ondertitels ingediend door de Amara.org gemeenschap",
  "Ondertiteld door de Amara.org gemeenschap",
  "Tack för att du tittade",
  "Tak for at se med",
  "Takk for at du så på",
  "Kiitos katsomisesta",
  "Dziękuję za oglądanie",
  "Děkuji za zhlédnutí",
  "Mulțumesc pentru vizionare",
  "Köszönöm a figyelmet",
  "Ευχαριστώ για την παρακολούθηση",
  "İzlediğiniz için teşekkürler",
  "İzlediğiniz için teşekkür ederim",
  "Спасибо за просмотр",
  "Продолжение следует",
  "Субтитры сделал DimaTorzok",
  "Субтитры добавил DimaTorzok",
  "Дякую за перегляд",
  "شكرا على المشاهدة",
  "شكرا للمشاهدة",
  "תודה שצפיתם",
  "देखने के लिए धन्यवाद",
  "Terima kasih telah menonton",
  "Terima kasih kerana menonton",
  "ขอบคุณที่รับชม",
  "Cảm ơn các bạn đã theo dõi",
  "ご視聴ありがとうございました",
  "시청해주셔서 감사합니다",
  "谢谢观看",
  "請訂閱",
  "字幕由Amara.org社区提供",
];
// Whisper also invents thanks and goodbyes on such sound.
const FAREWELL_LINES = [
  "Obrigado",
  "Obrigada",
  "Tchau",
  "Tchau tchau",
  "Thank you",
  "Thanks",
  "Thank you very much",
  "Bye",
  "Goodbye",
  "Gracias",
  "Muchas gracias",
  "Adiós",
  "Merci",
  "Merci beaucoup",
  "Au revoir",
  "Danke",
  "Vielen Dank",
  "Tschüss",
  "Grazie",
  "Grazie mille",
  "Ciao",
  "Bedankt",
  "ありがとうございました",
  "감사합니다",
  "谢谢",
  "谢谢大家",
  "Спасибо",
];

const lineKey = (text) =>
  String(text)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const CAPTION_KEYS = new Set(CAPTION_LINES.map(lineKey));
const FAREWELL_KEYS = new Set(FAREWELL_LINES.map(lineKey));
const isCaption = (line) => CAPTION_KEYS.has(lineKey(line)) || /(?:^| )amara org(?: |$)/.test(lineKey(line));
const LAST_SENTENCE = /^(.*[.!?…])\s+([^.!?…]+?)[.!?…]*$/su;

function speechOf(text) {
  const line = String(text ?? "")
    .replace(NON_SPEECH, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!line || isCaption(line)) return "";
  const split = LAST_SENTENCE.exec(line);
  return split && isCaption(split[2]) ? split[1].trim() : line;
}

function echoesPrompt(transcript, prompt) {
  if (!prompt || !transcript) return false;
  const heard = lineKey(transcript);
  if (prompt.startsWith(MULTILINGUAL_HINT)) {
    if (heard === lineKey(MULTILINGUAL_HINT) || heard === lineKey(prompt)) return true;
    prompt = prompt.slice(MULTILINGUAL_HINT.length);
  }
  const terms = prompt.split(",").map(lineKey).filter(Boolean);
  for (let start = 0; start + 2 < terms.length; start++) {
    let phrase = terms[start];
    for (let end = start + 1; heard.startsWith(phrase + " ") && end < terms.length; end++) {
      phrase += " " + terms[end];
      if (end >= start + 2 && phrase === heard) return true;
    }
  }
  return false;
}

/**
 * What Whisper heard, without its non-speech markers and the caption lines it invents for sound that holds no words. Given
 * its `segments`, each is judged on its own, so a hallucinated trailer after the last words goes and the words stay; the
 * joined `text` alone is judged as one line. "" when nothing else was said, including when every segment is a farewell.
 */
export function whisperText(text, segments, prompt = "") {
  const lines = (Array.isArray(segments) && segments.length ? segments.map((segment) => speechOf(segment?.text)) : [speechOf(text)]).filter(Boolean);
  if (lines.every((line) => FAREWELL_KEYS.has(lineKey(line)))) return "";
  const transcript = lines.join(" ");
  return echoesPrompt(transcript, prompt) ? "" : transcript;
}

// On a silent clip Whisper writes a line it learned from video captions ("Thank you."), so silence never reaches it.
const SPEECH_DB = -50;
const WINDOW = 1600; // 100 ms at 16 kHz

/** Whether 16-bit samples never get louder than a quiet room, measured over 100 ms windows. */
export function silentPcm(samples) {
  for (let start = 0; start < samples.length; start += WINDOW) {
    const end = Math.min(samples.length, start + WINDOW);
    let sum = 0;
    for (let i = start; i < end; i++) sum += (samples[i] / 32768) ** 2;
    if (10 * Math.log10(sum / (end - start) || 1e-16) > SPEECH_DB) return false;
  }
  return true;
}

export function lastDictationStore(read, write) {
  let fallback = "";
  let latest = null;
  const get = () => {
    try {
      return read() || fallback;
    } catch {
      return fallback;
    }
  };
  const put = (text) => {
    fallback = text;
    try {
      write(text);
    } catch {}
  };
  return {
    get,
    save(text, correction) {
      const take = Symbol();
      latest = take;
      put(text);
      void correction?.then(
        (fixed) => {
          if (fixed && latest === take && get() === text) put(fixed);
        },
        () => {},
      );
    },
  };
}

/**
 * What a call with the Orchestrator tells Whisper to expect: its name, the Project names and the titles of recent
 * tasks, so "Milagre" or "rd-events" isn't heard as something close.
 */
export function callTerms({ name = "", projects = [], tasks = [] } = {}) {
  const recent = Array.from({ length: Math.min(CALL_TASKS, tasks.length) }, (_, index) => tasks[tasks.length - 1 - index]);
  const terms = [name, ...projects, ...APP_TERMS, ...recent].map((term) => String(term ?? "").trim());
  return [...new Set(terms.filter(Boolean))].slice(0, MAX_TERMS);
}

/**
 * A call's transcript with its one-word names (the Orchestrator's name, Project names, Milagre's own words) spelled as
 * the call knows them, matched by sound too: a hands-free microphone turns "happiergym" into "HappyRgem".
 */
export function snapCallTerms(text, terms) {
  return snapTerms(
    text,
    terms,
    terms.filter((term) => !/\s/.test(String(term))),
  );
}
