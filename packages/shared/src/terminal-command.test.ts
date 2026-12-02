import assert from "node:assert/strict";
import test from "node:test";
import { terminalCommand } from "./terminal-command.ts";

test("terminalCommand runs shell fences as written", () => {
  assert.equal(terminalCommand("bash", "npm install\nnpm test\n"), "npm install\nnpm test");
  assert.equal(terminalCommand("PowerShell", "Get-ChildItem"), "Get-ChildItem");
  assert.equal(terminalCommand("sh title=setup", "ls"), "ls");
});

test("terminalCommand offers nothing for code that isn't a shell script", () => {
  assert.equal(terminalCommand("ts", "const a = 1"), null);
  assert.equal(terminalCommand(undefined, "ls"), null);
  assert.equal(terminalCommand("bash", "  \n"), null);
});

test("terminalCommand never runs a console or terminal transcript, whose output could pass for commands", () => {
  assert.equal(terminalCommand("console", "$ npm test\nok 1 passes\n$ git status\nclean"), null);
  assert.equal(terminalCommand("terminal", "PS C:\\repo> dir"), null);
  assert.equal(terminalCommand("shellsession", "$ rm -rf build"), null);
});
