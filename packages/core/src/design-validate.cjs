const { checkDesignCode } = require("@milagre/shared/artifact-document");
const { withDesignHost } = require("./design-host-fonts.cjs");
const { interactiveFeedback } = require("./design-feedback.cjs");

const designImplementation = () => withDesignHost(require("@milagre/shared/design"));

/** design_validate: checks a proposed design without saving it. */
async function validateDesign({ args, api, chatId, screenshot }) {
  if (args.html !== undefined) {
    if (args.document || args.id || args.operations || !args.width || !args.height) throw Error("Send html with width and height, and nothing else.");
    const problems = checkDesignCode(args.html);
    if (problems.length) return JSON.stringify({ valid: false, errors: problems });
    return interactiveFeedback({ valid: true, width: args.width, height: args.height }, args.html, { screenshot });
  }
  let document;
  try {
    const pinned = api.pinKits ? await api.pinKits({ chatId, document: args.document, operations: args.operations }) : args;
    if (args.document !== undefined) {
      if (args.id || args.operations || args.expectedVersion || args.intent) throw Error("Send document OR id, expectedVersion and operations.");
      document = designImplementation().validateDesignDocument(pinned.document);
    } else {
      if (!args.id || !args.expectedVersion || !args.operations) throw Error("Send document OR id, expectedVersion and operations.");
      const current = await api.get({ chatId, id: args.id, format: "design" });
      if (current.version !== args.expectedVersion)
        throw Error(`Design version conflict: expected ${args.expectedVersion}, latest ${current.version}. Read again.`);
      document = designImplementation().applyDesignOperations(current.document, pinned.operations, args.intent);
    }
    await api.validateDesign?.({ chatId, document });
    await designImplementation().loadDesignFonts(document);
    const diagnostics = designImplementation().designDiagnostics(document);
    return JSON.stringify(args.includeDocument ? { valid: true, document, diagnostics } : { valid: true, diagnostics });
  } catch (error) {
    return JSON.stringify({
      valid: false,
      errors: designImplementation().designErrorIssues(error),
      ...(error.code ? { code: error.code } : {}),
      ...(error.diagnostics ? { diagnostics: error.diagnostics } : {}),
      ...(error.code === "DESIGN_KIT_DRIFT" && document ? { diagnostics: designImplementation().designDiagnostics(document) } : {}),
    });
  }
}

module.exports = { validateDesign };
