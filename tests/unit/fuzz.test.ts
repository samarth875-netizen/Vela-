import { test } from "node:test";
import assert from "node:assert/strict";
import { fuzz } from "../../src/fuzz/harness.ts";
import { generateProgram } from "../../src/fuzz/generator.ts";

test("the generator is deterministic per seed", () => {
  assert.equal(generateProgram(42), generateProgram(42));
  assert.notEqual(generateProgram(42), generateProgram(43));
});

test("generated programs agree between the interpreter and the VM", () => {
  const failures = fuzz(250, 1);
  assert.equal(
    failures.length,
    0,
    failures
      .slice(0, 2)
      .map((f) => `seed ${f.seed}\n${f.source}\n--- interp ---\n${f.interpreted}\n--- vm ---\n${f.executed}`)
      .join("\n\n"),
  );
});
