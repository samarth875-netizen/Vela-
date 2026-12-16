import { test } from "node:test";
import assert from "node:assert/strict";
import { mutate } from "../../src/fuzz/mutate.ts";
import { generateProgram } from "../../src/fuzz/generator.ts";
import { parse } from "../../src/parser/parser.ts";
import { check } from "../../src/types/checker.ts";
import { compile } from "../../src/compiler/compiler.ts";
import { runBytecode } from "../../src/vm/vm.ts";
import { runProgram } from "../../src/interp/interp.ts";
import { VelaRuntimeError, VelaThrown } from "../../src/runtime/errors.ts";

function outcome(run: () => string): string {
  try {
    return run();
  } catch (error) {
    if (error instanceof VelaRuntimeError) return `ERROR: ${error.message}`;
    if (error instanceof VelaThrown) return "THROWN";
    throw error;
  }
}

/**
 * Robustness fuzzing: mutated programs are usually invalid, but nothing in
 * the front end, compiler or VM may crash on them. Programs that survive
 * checking must still agree between the two backends.
 */
test("mutated programs never crash the compiler or the VM", () => {
  let executed = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const source = mutate(generateProgram(seed), seed);

    const { program, diagnostics } = parse(source);
    if (diagnostics.length > 0) continue;
    if (check(program).diagnostics.length > 0) continue;

    const compiled = compile(program);
    assert.equal(compiled.diagnostics.length, 0, `seed ${seed}: compiler rejected a checked program`);

    const interpreted = outcome(() => runProgram(program, { maxSteps: 50_000 }).output.join("\n"));
    if (interpreted === "ERROR: step limit exceeded") continue; // runaway mutant

    const executedOutput = outcome(() =>
      runBytecode(compiled.main, { maxSteps: 500_000 }).output.join("\n"),
    );
    if (executedOutput === "ERROR: step limit exceeded") continue;

    assert.equal(executedOutput, interpreted, `seed ${seed}:\n${source}`);
    executed += 1;
  }
  assert.ok(executed > 5, `expected some mutants to run, got ${executed}`);
});
