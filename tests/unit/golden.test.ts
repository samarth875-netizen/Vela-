import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "../../src/parser/parser.ts";
import { check } from "../../src/types/checker.ts";
import { compile } from "../../src/compiler/compiler.ts";
import { runBytecode } from "../../src/vm/vm.ts";
import { runProgram } from "../../src/interp/interp.ts";
import { optimize } from "../../src/optimizer/optimizer.ts";

const goldenDir = join(import.meta.dirname, "..", "golden");
const programs = readdirSync(goldenDir).filter((name) => name.endsWith(".vela"));

test("the golden corpus is not empty", () => {
  assert.ok(programs.length > 0);
});

for (const file of programs) {
  test(`golden: ${file}`, () => {
    const source = readFileSync(join(goldenDir, file), "utf8");
    const expected = readFileSync(join(goldenDir, file.replace(/\.vela$/, ".out")), "utf8")
      .replace(/\r\n/g, "\n")
      .trimEnd();

    const { program, diagnostics } = parse(source);
    assert.equal(diagnostics.length, 0, `parse: ${diagnostics.map((d) => d.message).join(", ")}`);
    assert.equal(check(program).diagnostics.length, 0, "checker rejected the program");

    const vmOutput = [...runBytecode(compile(optimize(program)).main).output].join("\n");
    assert.equal(vmOutput, expected, "VM output");

    const interpOutput = [...runProgram(program).output].join("\n");
    assert.equal(interpOutput, expected, "interpreter output");
  });
}
