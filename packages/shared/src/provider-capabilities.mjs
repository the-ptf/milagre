const flags = (values) => Object.freeze(values);

export const DEFAULT_CAPABILITIES = flags({
  steer: false,
  compact: false,
  backgroundSubagents: false,
  subagentRecovery: false,
  advisor: false,
  managedInstall: false,
  addAccounts: false,
  holdsToolCalls: false,
});

const table = {
  claude: flags({ ...DEFAULT_CAPABILITIES, steer: true, compact: true, backgroundSubagents: true, advisor: true, addAccounts: true, holdsToolCalls: true }),
  codex: flags({ ...DEFAULT_CAPABILITIES, steer: true, compact: true, subagentRecovery: true, advisor: true, addAccounts: true, holdsToolCalls: true }),
  antigravity: flags({ ...DEFAULT_CAPABILITIES, steer: true, subagentRecovery: true, managedInstall: true, addAccounts: true }),
  kiro: flags({ ...DEFAULT_CAPABILITIES }),
  grok: flags({ ...DEFAULT_CAPABILITIES }),
  opencode: flags({ ...DEFAULT_CAPABILITIES, steer: true, compact: true, advisor: true }),
  pi: flags({ ...DEFAULT_CAPABILITIES, steer: true, compact: true }),
};

/** The provider's capabilities, frozen; an unknown provider gets DEFAULT_CAPABILITIES. */
export function providerCapabilities(provider) {
  return typeof provider === "string" && Object.hasOwn(table, provider) ? table[provider] : DEFAULT_CAPABILITIES;
}
