const fs = require("node:fs");
const path = require("node:path");
const { z } = require("zod");

// Agents need real filesystem paths to read a skill's references outside Electron.
const BUNDLED_SKILLS_DIRECTORY = path.join(__dirname, "bundled-skills").replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");

// The tldr rules every reply follows, condensed into default.md. The full skill (SKILL.md and eval.md) is for an explicit
// /tldr, which inlines it like any other skill (skills.cjs expandSkillPrompt).
function bundledWritingInstructions() {
  return [
    "Apply these tldr writing rules by default to all user-facing progress updates and final replies. This default is a writing preference, not an invocation to rewrite the previous message: do not announce activation or append a What changed list to ordinary replies. Keep user input, tool output, quotes and code intact. The user's explicit instructions take precedence over these defaults. If the user says stop tldr or normal mode, disable this default for the rest of the chat until they invoke /tldr again. An explicit /tldr request brings the full tldr skill.",
    fs.readFileSync(path.join(BUNDLED_SKILLS_DIRECTORY, "tldr", "default.md"), "utf8").trim(),
  ].join("\n\n");
}

// One QA persona as a Claude agent definition: its file's frontmatter name and description, and the shared QA rules
// (qa-fleet/agent.md) followed by its own text. A Windows checkout has CRLF line endings.
function personaAgent(text, rules) {
  const [, front, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r\n/g, "\n"));
  const field = (name) => new RegExp(`^${name}: (.+)$`, "m").exec(front)[1].trim();
  return [field("name"), { description: field("description"), prompt: `${rules}\n\n${body.trim()}` }];
}

// The QA fleet's personas as Claude agent types (qa-impatient, qa-mobile...). Codex agents read the same files as
// their brief.
function bundledAgents() {
  const directory = path.join(BUNDLED_SKILLS_DIRECTORY, "qa-fleet");
  const rules = fs.readFileSync(path.join(directory, "agent.md"), "utf8").replace(/\r\n/g, "\n").trim();
  return Object.fromEntries(
    fs
      .readdirSync(path.join(directory, "personas"))
      .filter((file) => file.endsWith(".md"))
      .map((file) => personaAgent(fs.readFileSync(path.join(directory, "personas", file), "utf8"), rules)),
  );
}

/** How the system prompt and tool descriptions name one of these skills; SKILLS_INSTRUCTIONS says how to load one. */
const skillRef = (name) => `Milagre's ${name} skill`;
const SKILLS_INSTRUCTIONS =
  "Milagre's skills: load one with your Skill tool as milagre:<name> when it lists them, otherwise with milagre skill_read. Never look for their files.";

const CLAUDE_PLUGIN = { type: "local", path: BUNDLED_SKILLS_DIRECTORY, skipMcpDiscovery: true };

function bundledSkillNames() {
  return fs
    .readdirSync(BUNDLED_SKILLS_DIRECTORY, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(BUNDLED_SKILLS_DIRECTORY, entry.name, "SKILL.md")))
    .map((entry) => entry.name)
    .sort();
}

function readBundledSkill({ name, file = "SKILL.md" }) {
  if (!bundledSkillNames().includes(name)) throw new Error(`Milagre has no skill named ${name}. Its skills: ${bundledSkillNames().join(", ")}.`);
  const folder = path.join(BUNDLED_SKILLS_DIRECTORY, name);
  const target = path.resolve(folder, file);
  const relative = path.relative(folder, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative))
    throw new Error("file must be a path inside the skill's folder, such as references/layers.md.");
  if (!fs.statSync(target, { throwIfNoEntry: false })?.isFile()) throw new Error(`The ${name} skill has no file ${relative}.`);
  const text = fs.readFileSync(target, "utf8");
  return file === "SKILL.md" ? `Skill ${name}. Its relative references resolve from ${folder}; read them with skill_read and file.\n\n${text}` : text;
}

const SKILL_FILE = new RegExp(`${BUNDLED_SKILLS_DIRECTORY.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}[\\\\/]([\\w-]+)[\\\\/]SKILL\\.md`);
const READS = /^\s*(?:cat|head|tail|less|bat|sed -n)\b/;

/** The bundled skill an agent loaded by reading its SKILL.md from a file read or a plain read command, like `cat`. */
function bundledSkillRead({ file, command } = {}) {
  if (typeof file === "string") return SKILL_FILE.exec(file)?.[1] ?? null;
  return typeof command === "string" && READS.test(command) ? (SKILL_FILE.exec(command)?.[1] ?? null) : null;
}

function skillReadToolDefinitions() {
  return [
    {
      name: "skill_read",
      description:
        "Read one of Milagre's own skills before you first use that part of Milagre in a Chat: artifacts, design, browser, simulator, genui, desktop, qa-fleet and the others the system prompt names. Returns its SKILL.md; pass file to read one of the references it links to. Where your Skill tool lists milagre:<name>, loading it there is the same.",
      input: {
        name: z.string().min(1).max(64).describe("The skill's name, such as artifacts or design."),
        file: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe("A file the skill links to, relative to its folder, such as references/layers.md. Leave out for SKILL.md."),
      },
      readOnly: true,
      run: async (args) => readBundledSkill(args),
    },
  ];
}

module.exports = {
  BUNDLED_SKILLS_DIRECTORY,
  CLAUDE_PLUGIN,
  bundledAgents,
  bundledSkillNames,
  bundledSkillRead,
  bundledWritingInstructions,
  personaAgent,
  readBundledSkill,
  skillReadToolDefinitions,
  skillRef,
  SKILLS_INSTRUCTIONS,
};
