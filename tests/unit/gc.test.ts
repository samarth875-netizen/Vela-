import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/parser/parser.ts";
import { check } from "../../src/types/checker.ts";
import { compile } from "../../src/compiler/compiler.ts";
import { runBytecode } from "../../src/vm/vm.ts";

function runVm(source: string) {
  const { program, diagnostics } = parse(source);
  assert.equal(diagnostics.length, 0, `parse: ${diagnostics.map((d) => d.message).join(", ")}`);
  assert.equal(check(program).diagnostics.length, 0, "checker rejected the program");
  return runBytecode(compile(program).main);
}

test("garbage is collected during long loops", () => {
  const result = runVm(`
    fn main() {
      let i = 0;
      while i < 2000 {
        let xs = [i, i + 1];
        i = i + 1;
      }
    }
  `);
  assert.ok(result.gc.collections > 0, "expected at least one collection");
  assert.ok(result.gc.collected > 0, "expected objects to be collected");
});

test("captured upvalues survive collection", () => {
  const result = runVm(`
    fn main() {
      let count = 0;
      fn next() -> int { count = count + 1; return count; }
      let i = 0;
      while i < 1000 {
        let xs = [i];
        i = i + 1;
      }
      print(next());
      print(next());
    }
  `);
  assert.deepEqual([...result.output], ["1", "2"]);
});

test("arrays held by variables survive collection", () => {
  const result = runVm(`
    fn main() {
      let kept = [1, 2, 3];
      let i = 0;
      while i < 1000 {
        let xs = [i];
        i = i + 1;
      }
      print(kept);
    }
  `);
  assert.deepEqual([...result.output], ["[1, 2, 3]"]);
});

test("structs reachable only through closures survive collection", () => {
  const result = runVm(`
    struct Holder { value: int; }
    fn main() {
      let h = Holder { value: 7 };
      fn get() -> int { return h.value; }
      let i = 0;
      while i < 1000 {
        let xs = [i];
        i = i + 1;
      }
      print(get());
    }
  `);
  assert.deepEqual([...result.output], ["7"]);
});
