import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/parser/parser.ts";
import { createCheckerSession } from "../../src/types/checker.ts";
import { compile } from "../../src/compiler/compiler.ts";
import { createVmSession } from "../../src/vm/vm.ts";

test("checker sessions keep declarations across programs", () => {
  const session = createCheckerSession();
  assert.equal(session.check(parse("let x = 2;").program).diagnostics.length, 0);
  assert.equal(session.check(parse("fn f() -> int { return x; }").program).diagnostics.length, 0);
});

test("checker sessions can forget a rebinding", () => {
  const session = createCheckerSession();
  session.check(parse("let x = 2;").program);
  session.forget(["x"]);
  assert.equal(session.check(parse('let x = "s";').program).diagnostics.length, 0);
});

test("vm sessions keep globals across chunks", () => {
  const session = createVmSession();
  const first = compile(parse("let x = 2;").program);
  session.runEntry(first.main, null);
  const second = compile(parse("fn main() { print(x + 1); }").program);
  assert.deepEqual([...session.runEntry(second.main, "main")], ["3"]);
});

test("vm sessions only call main when asked", () => {
  const session = createVmSession();
  const first = compile(parse('fn main() { print("main"); }').program);
  assert.deepEqual([...session.runEntry(first.main, null)], []);
  assert.deepEqual([...session.runEntry(first.main, "main")], ["main"]);
  // A later chunk that does not define main does not re-run the old one.
  const second = compile(parse("let y = 1;").program);
  assert.deepEqual([...session.runEntry(second.main, null)], []);
});
