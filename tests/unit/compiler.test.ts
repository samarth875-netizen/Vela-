import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/parser/parser.ts";
import { compile } from "../../src/compiler/compiler.ts";
import { disassemble } from "../../src/compiler/chunk.ts";

function compileSource(source: string) {
  const { program, diagnostics } = parse(source);
  assert.equal(diagnostics.length, 0, `parse: ${diagnostics.map((d) => d.message).join(", ")}`);
  const result = compile(program);
  assert.equal(result.diagnostics.length, 0);
  return result;
}

test("disassembles the main chunk and nested functions", () => {
  const { main } = compileSource("fn main() { print(1 + 2); }");
  const text = disassemble(main);
  assert.match(text, /== <main>/);
  assert.match(text, /== main/);
  assert.match(text, /CONST/);
  assert.match(text, /ADD/);
  assert.match(text, /CALL 1/);
});

test("while loops emit a backward LOOP and an exit jump", () => {
  const { main } = compileSource("fn main() { let i = 0; while i < 3 { i = i + 1; } }");
  const text = disassemble(main);
  assert.match(text, /JUMP_IF_FALSE -> \d+/);
  assert.match(text, /LOOP -> \d+/);
});

test("short-circuit operators emit conditional jumps", () => {
  const { main } = compileSource("fn main() { let x = true && false; let y = true || false; }");
  const text = disassemble(main);
  assert.match(text, /JUMP_IF_FALSE/);
  assert.match(text, /JUMP_IF_TRUE/);
});

test("struct declarations emit DEFINE_STRUCT", () => {
  const { main } = compileSource("struct P { x: int; } fn main() { let p = P { x: 1 }; }");
  const text = disassemble(main);
  assert.match(text, /DEFINE_STRUCT P/);
  assert.match(text, /BUILD_STRUCT P \{ x \}/);
});

test("captured locals are closed and closures capture upvalues", () => {
  const { main } = compileSource(
    "fn main() { { let x = 1; fn g() -> int { return x; } print(g()); } }",
  );
  const text = disassemble(main);
  assert.match(text, /CLOSE_LOCAL \d+/);
  assert.match(text, /GET_UPVALUE 0/);
  assert.match(text, /CLOSURE \d+ \(local \d+\)/);
});
