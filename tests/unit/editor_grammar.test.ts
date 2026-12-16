import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const editors = join(import.meta.dirname, "..", "..", "editors");

test("the TextMate grammar is valid JSON with a Vela scope", () => {
  const grammar = JSON.parse(readFileSync(join(editors, "vscode", "syntaxes", "vela.tmLanguage.json"), "utf8"));
  assert.equal(grammar.scopeName, "source.vela");
  assert.ok(Array.isArray(grammar.patterns));
  assert.ok(grammar.repository.strings);
  assert.ok(grammar.repository.keywords);
});

test("the language configuration is valid JSON", () => {
  const config = JSON.parse(readFileSync(join(editors, "vscode", "language-configuration.json"), "utf8"));
  assert.equal(config.comments.lineComment, "#");
  assert.ok(Array.isArray(config.brackets));
});
