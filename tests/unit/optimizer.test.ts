import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/parser/parser.ts";
import { check } from "../../src/types/checker.ts";
import { optimize } from "../../src/optimizer/optimizer.ts";
import { compile } from "../../src/compiler/compiler.ts";
import { disassemble } from "../../src/compiler/chunk.ts";
import { runProgram } from "../../src/interp/interp.ts";
import { runBytecode } from "../../src/vm/vm.ts";
import { generateProgram } from "../../src/fuzz/generator.ts";

function optimized(source: string) {
  const { program, diagnostics } = parse(source);
  assert.equal(diagnostics.length, 0, `parse: ${diagnostics.map((d) => d.message).join(", ")}`);
  return optimize(program);
}

test("folds integer arithmetic", () => {
  const program = optimized("fn main() { let x = 1 + 2 * 3; }");
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  const stmt = fn.body.statements[0]!;
  if (stmt.kind !== "let_decl") return assert.fail("expected let");
  assert.equal(stmt.initializer.kind, "int_lit");
  if (stmt.initializer.kind !== "int_lit") return;
  assert.equal(stmt.initializer.value, 7);
});

test("folds string concatenation", () => {
  const program = optimized('fn main() { let s = "a" + "b"; }');
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  const stmt = fn.body.statements[0]!;
  if (stmt.kind !== "let_decl") return assert.fail("expected let");
  assert.equal(stmt.initializer.kind, "string_lit");
  if (stmt.initializer.kind !== "string_lit") return;
  assert.equal(stmt.initializer.value, "ab");
});

test("folds unary and short-circuit expressions", () => {
  const program = optimized("fn main() { let a = !true; let b = false && true; let c = true || false; }");
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  const values = fn.body.statements.map((stmt) => {
    if (stmt.kind !== "let_decl") return null;
    if (stmt.initializer.kind !== "bool_lit") return null;
    return stmt.initializer.value;
  });
  assert.deepEqual(values, [false, false, true]);
});

test("removes parentheses", () => {
  const program = optimized("fn main() { let x = ((1)); }");
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  const stmt = fn.body.statements[0]!;
  if (stmt.kind !== "let_decl") return assert.fail("expected let");
  assert.equal(stmt.initializer.kind, "int_lit");
});

test("removes dead statements after return", () => {
  const program = optimized("fn f() -> int { return 1; print(2); let x = 3; }");
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  assert.equal(fn.body.statements.length, 1);
});

test("constant sums no longer emit ADD", () => {
  const program = optimized("fn main() { let x = 1 + 2; }");
  const text = disassemble(compile(program).main);
  assert.doesNotMatch(text, /\bADD\b/);
});

test("division by zero is not folded away", () => {
  const program = optimized("fn main() { let x = 1 / 0; }");
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  const stmt = fn.body.statements[0]!;
  if (stmt.kind !== "let_decl") return assert.fail("expected let");
  assert.equal(stmt.initializer.kind, "binary");
});

test("optimization preserves behavior on generated programs", () => {
  for (let seed = 1; seed <= 100; seed++) {
    const source = generateProgram(seed);
    const { program, diagnostics } = parse(source);
    assert.equal(diagnostics.length, 0, `seed ${seed}: parse failed`);
    assert.equal(check(program).diagnostics.length, 0, `seed ${seed}: check failed`);

    const expected = [...runProgram(program).output];
    const compiled = compile(optimize(program));
    const executed = [...runBytecode(compiled.main).output];
    assert.deepEqual(executed, expected, `seed ${seed}`);
  }
});
