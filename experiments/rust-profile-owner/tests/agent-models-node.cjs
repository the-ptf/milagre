// Node's side of the agent:models differential: account-routing's model cache (createModelCache behind
// cliWhenLoggedIn) over the CLIs and environments a profile owner's launch file names. Prints both reads as JSON.
const fs = require("node:fs");
const path = require("node:path");

const core = path.join(__dirname, "../../../packages/core/src");
const { createModelCache } = require(path.join(core, "agents/models.cjs"));
const { createCliStatus, cliWhenLoggedIn, claudeLoggedOut } = require(path.join(core, "agents/status.cjs"));
const { PROVIDERS } = require("@milagre/shared/providers");

const [launchFile, clientVersion] = process.argv.slice(2);
const launch = JSON.parse(fs.readFileSync(launchFile, "utf8"));
const ACCOUNT = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME", pi: "PI_CODING_AGENT_DIR", antigravity: "GEMINI_HOME", grok: "GROK_HOME" };

function environment(provider, entry) {
  const env = { HOME: entry.home };
  if (ACCOUNT[provider]) env[ACCOUNT[provider]] = entry.configDirectory;
  Object.assign(env, { PATH: entry.path, USER: entry.user, LOGNAME: entry.user });
  if (provider === "codex") env.LANG = "en_US.UTF-8";
  return env;
}

const cli = async (provider) => {
  const entry = launch[provider];
  if (!entry) return { command: null, problem: `${provider} isn't installed.` };
  return { command: entry.program, env: environment(provider, entry) };
};

const home = Object.values(launch).find((entry) => entry?.home)?.home;
const loggedOut = Object.fromEntries(PROVIDERS.map((provider) => [provider, async () => false]));
loggedOut.claude = claudeLoggedOut;
const status = createCliStatus({ cli, cwd: home, clientVersion, loggedOut });
const models = createModelCache({ cli: cliWhenLoggedIn(cli, status), cwd: home, clientVersion });

(async () => {
  const first = await models();
  const second = await models();
  process.stdout.write(`${JSON.stringify([first, second])}\n`);
  process.exit(0);
})();
