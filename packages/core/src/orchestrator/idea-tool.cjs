const { z } = require("zod");
const { IDEA_TOOL } = require("@milagre/shared/orchestrator-ideas");

const IDEA_INPUT = {
  title: z.string().trim().min(1).max(80).describe("The work in a few words, as a task title, e.g. 'Guard the passkey request'"),
  text: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .describe(
      "One short line in the owner's language that names the problem so they recognise it, not its cause, e.g. 'Desktop sign-in shows the passkey prompt twice too.'",
    ),
  detail: z
    .string()
    .trim()
    .max(60)
    .optional()
    .describe("A few words on where or since when, without the Project's name, e.g. 'failing since 07:12' or 'SignInSheet.tsx:88'"),
  brief: z.string().trim().min(1).max(4000).describe("What the task should do and why, with the files and evidence you read"),
};

/** The read-only `orchestrator_propose_idea` tool of a side session; `run` decides what a proposal does. */
function ideaTool({ description, run }) {
  return { name: IDEA_TOOL, description, input: IDEA_INPUT, readOnly: true, run };
}

/** What a look for ideas is told about the ones Angelo already proposed in the Project, so it doesn't reword one: no paragraph, or one. */
function alreadyProposed(titles) {
  if (!titles.length) return [];
  return [`Angelo already proposed these here. Don't propose any of them again, even in other words:\n${titles.map((title) => `- ${title}`).join("\n")}`];
}

module.exports = { alreadyProposed, ideaTool, IDEA_INPUT };
