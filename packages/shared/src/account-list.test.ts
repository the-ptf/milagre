import assert from "node:assert/strict";
import test from "node:test";
import type { AccountsSnapshot, ProjectAccountScope } from "./model";
import {
  accountRows,
  accountStatus,
  accountTitle,
  listedTerminalRows,
  openAccounts,
  projectChoices,
  switchOrder,
  terminalRows,
  toggleTarget,
} from "./account-list.ts";

const snapshot: AccountsSnapshot = {
  providers: [
    {
      provider: "codex",
      installed: true,
      selectedId: "personal",
      accounts: [
        { id: "default", provider: "codex", label: "Connected CLI account", state: "ready", plan: "plus", email: "a@x.dev" },
        { id: "personal", provider: "codex", label: "Personal", state: "ready", plan: "pro" },
        { id: "work", provider: "codex", label: "Work", state: "signed-out" },
      ],
    },
    {
      provider: "antigravity",
      installed: false,
      selectedId: "default",
      accounts: [{ id: "default", provider: "antigravity", label: "Default account", state: "unknown" }],
    },
    {
      provider: "kiro",
      installed: true,
      selectedId: "default",
      accounts: [{ id: "default", provider: "kiro", label: "Connected CLI account", state: "ready", email: "k@x.dev" }],
    },
    {
      provider: "grok",
      installed: false,
      selectedId: "default",
      accounts: [{ id: "default", provider: "grok", label: "Connected CLI account", state: "unknown" }],
    },
    {
      provider: "claude",
      installed: false,
      selectedId: "default",
      accounts: [{ id: "default", provider: "claude", label: "Connected CLI account", state: "unknown" }],
    },
  ],
};

test("the terminal's own login reads as the CLI login, with its plan", () => {
  const [cli, personal, work] = snapshot.providers[0]!.accounts;
  assert.equal(accountTitle("codex", cli!), "Codex · Terminal");
  assert.deepEqual(accountStatus("codex", cli!), { label: "CLI login · Plus", tone: "cli" });
  assert.deepEqual(accountStatus("codex", personal!), { label: "Signed in · Pro", tone: "ready" });
  assert.deepEqual(accountStatus("codex", work!), { label: "Not signed in", tone: "warning" });
  assert.equal(accountTitle("antigravity", snapshot.providers[1]!.accounts[0]!), "Antigravity · Main");
});

test("a renamed default account shows the name it was given, still as the CLI login", () => {
  const cli = { ...snapshot.providers[0]!.accounts[0]!, label: "Personal", renamed: true as const };
  assert.equal(accountTitle("codex", cli), "Codex · Personal");
  assert.equal(accountStatus("codex", cli).label, "CLI login · Plus");
  assert.equal(accountTitle("antigravity", { ...snapshot.providers[1]!.accounts[0]!, label: "Lab", renamed: true }), "Antigravity · Lab");
});

test("providers Milagre signs in are listed; the rest sit under the terminal section", () => {
  assert.deepEqual(
    accountRows(snapshot).map((row) => `${row.provider}:${row.account.id}:${row.isDefault}`),
    ["codex:default:false", "codex:personal:true", "codex:work:false"],
    "a provider that is not installed stays out of the list, even one Milagre installs; Add account offers it",
  );
  const signedOut: AccountsSnapshot = {
    providers: [
      {
        provider: "claude",
        installed: true,
        selectedId: "default",
        accounts: [
          { id: "default", provider: "claude", label: "Connected CLI account", state: "signed-out" },
          { id: "work", provider: "claude", label: "Work", state: "signed-out" },
        ],
      },
      {
        provider: "opencode",
        installed: true,
        selectedId: "default",
        accounts: [{ id: "default", provider: "opencode", label: "OpenCode", state: "signed-out" }],
      },
    ],
  };
  assert.deepEqual(
    accountRows(signedOut).map((row) => row.account.id),
    ["work"],
    "a built-in login that is not signed in is hidden; an added account whose sign-in expired stays to re-authenticate",
  );
  assert.deepEqual(listedTerminalRows(signedOut), [], "a terminal provider is listed only while signed in");
  assert.deepEqual(
    terminalRows(snapshot).map((row) => `${row.provider}:${row.detail}`),
    ["kiro:k@x.dev", "grok:Not installed", "claude:Not installed"],
  );
  assert.deepEqual(
    listedTerminalRows(snapshot).map((row) => row.provider),
    ["kiro"],
    "a terminal provider that is not installed stays out of the list; Add account still offers it",
  );
  const pi = (state: "ready" | "error" | "unknown"): AccountsSnapshot => ({
    providers: [{ provider: "pi", installed: true, selectedId: "default", accounts: [{ id: "default", provider: "pi", label: "Pi", state }] }],
  });
  assert.deepEqual(
    (["ready", "error", "unknown"] as const).map((state) => listedTerminalRows(pi(state)).length),
    [1, 0, 0],
    "Pi has no sign-in of its own: it is listed only once it has a model to run",
  );
});

const scope = (key: string, accounts: ProjectAccountScope["accounts"] = {}): ProjectAccountScope => ({
  key,
  name: key,
  kind: "project",
  projects: [{ id: key, path: key, name: key }],
  accounts,
});
const scopes = [scope("alpha"), scope("beta", { codex: "work" }), scope("gamma", { codex: "default" }), scope("delta", { codex: "personal" })];
const onDefault = (id: string) => scope("epsilon", { codex: id });

test("a Project on the account comes first, others name the account they run on unless it is the default", () => {
  const work = projectChoices(scopes, "codex", "work", snapshot);
  assert.equal(work.on, 1);
  assert.equal(work.total, 4);
  assert.deepEqual(
    work.choices.map((choice) => [choice.scope.key, choice.on, choice.elsewhere, choice.cli]),
    [
      ["beta", true, null, false],
      ["alpha", false, null, false],
      ["gamma", false, "CLI login", true],
      ["delta", false, null, false],
    ],
  );
  assert.equal(projectChoices([onDefault("gone")], "codex", "work", snapshot).choices[0]!.elsewhere, "Removed account");
  const fallback = projectChoices(scopes, "codex", "personal", snapshot, "ALP");
  assert.deepEqual(
    fallback.choices.map((choice) => choice.scope.key),
    ["alpha"],
  );
  assert.equal(fallback.on, 2, "the default account counts the Projects that follow it");
});

test("ticking pins the account; unticking follows the default; the default can't be unticked", () => {
  const { choices } = projectChoices(scopes, "codex", "work", snapshot);
  assert.equal(
    toggleTarget(
      choices.find((c) => c.scope.key === "alpha")!,
      "work",
      "personal",
    ),
    "work",
  );
  assert.equal(
    toggleTarget(
      choices.find((c) => c.scope.key === "beta")!,
      "work",
      "personal",
    ),
    null,
  );
  const personal = projectChoices(scopes, "codex", "personal", snapshot).choices;
  assert.equal(
    toggleTarget(
      personal.find((c) => c.scope.key === "beta")!,
      "personal",
      "personal",
    ),
    null,
  );
  assert.equal(
    toggleTarget(
      personal.find((c) => c.scope.key === "alpha")!,
      "personal",
      "personal",
    ),
    undefined,
  );
});

test("the switch order lists each provider's signed-in accounts, only where there is one to switch to", () => {
  const snapshot = {
    providers: [
      {
        provider: "claude",
        selectedId: "default",
        accounts: [
          { id: "default", label: "Connected CLI account", state: "ready" },
          { id: "out", label: "Expired", state: "signed-out" },
          { id: "work", label: "Work", state: "ready" },
        ],
      },
      { provider: "codex", selectedId: "default", accounts: [{ id: "default", label: "Connected CLI account", state: "ready" }] },
    ],
  } as AccountsSnapshot;
  assert.deepEqual(switchOrder(snapshot), [{ provider: "claude", names: ["Terminal", "Work"] }]);
  assert.deepEqual(switchOrder(null), []);
});

test("opening Accounts shows the saved list, then the terminal accounts rechecked on their computer", async () => {
  const team: AccountsSnapshot = {
    providers: [{ provider: "claude", selectedId: "default", accounts: [{ id: "default", provider: "claude", label: "CLI", state: "ready", plan: "team" }] }],
  };
  const max: AccountsSnapshot = { providers: [{ ...team.providers[0], accounts: [{ ...team.providers[0].accounts[0], plan: "max" }] }] };
  const reads: unknown[] = [];
  const shown: AccountsSnapshot[] = [];
  let failed = 0;
  await openAccounts(
    async (refresh) => (reads.push(refresh), refresh === "terminal" ? max : team),
    (value) => shown.push(value),
    () => failed++,
  );
  assert.deepEqual(reads, [false, "terminal"]);
  assert.deepEqual(shown, [team, max]);
  assert.equal(failed, 0);

  shown.length = 0;
  await openAccounts(
    async (refresh) => {
      if (refresh === "terminal") throw new Error("Invalid arguments: refresh");
      return team;
    },
    (value) => shown.push(value),
    () => failed++,
  );
  assert.deepEqual(shown, [team], "a computer that refuses the recheck keeps its saved list and no error");
  assert.equal(failed, 0);

  shown.length = 0;
  await openAccounts(
    async (refresh) => {
      if (refresh === false) throw new Error("offline");
      return max;
    },
    (value) => shown.push(value),
    () => failed++,
  );
  assert.deepEqual(shown, [max]);
  assert.equal(failed, 1);
});
