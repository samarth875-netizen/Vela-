import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/parser/parser.ts";
import { check } from "../../src/types/checker.ts";
import { runProgram, runProgramTests } from "../../src/interp/interp.ts";
import { compile } from "../../src/compiler/compiler.ts";
import { runBytecode, runBytecodeTests } from "../../src/vm/vm.ts";

const source = `
fn add(a: int, b: int) -> int { return a + b; }

test "addition" {
  assert(add(1, 2) == 3);
}

test "failure" {
  assert(add(1, 2) == 4, "one plus two is not four");
}

test "throws" {
  throw "boom";
}
`;

test("test blocks run and report results in both backends", () => {
  const { program, diagnostics } = parse(source);
  assert.equal(diagnostics.length, 0, `parse: ${diagnostics.map((d) => d.message).join(", ")}`);
  assert.equal(check(program).diagnostics.length, 0);

  const interpreted = runProgramTests(program);
  assert.deepEqual(
    interpreted.results.map((result) => result.passed),
    [true, false, false],
  );
  assert.match(interpreted.results[1]!.message ?? "", /one plus two/);

  const compiled = compile(program);
  const executed = runBytecodeTests(compiled.main);
  assert.deepEqual(executed.results, interpreted.results);
});

test("test blocks are not executed by run", () => {
  const { program } = parse('test "side effect" { print("should not print"); }');

  const interpreted = runProgram(program);
  assert.equal(interpreted.output.length, 0);

  const compiled = compile(program);
  const executed = runBytecode(compiled.main);
  assert.equal(executed.output.length, 0);
});

test("assert without a message reports the default failure", () => {
  const { program } = parse('test "plain" { assert(false); }');
  const run = runProgramTests(program);
  assert.equal(run.results[0]!.passed, false);
  assert.equal(run.results[0]!.message, "assertion failed");
});
