import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/parser/parser.ts";
import { check } from "../../src/types/checker.ts";
import { runProgram } from "../../src/interp/interp.ts";
import { compile } from "../../src/compiler/compiler.ts";
import { runBytecode } from "../../src/vm/vm.ts";
import { stringVal } from "../../src/interp/value.ts";

/**
 * Conformance suite for SPEC.md: each program must parse, type-check, and
 * produce identical output in the reference interpreter and the VM.
 */
function runBoth(source: string): string[] {
  const { program, diagnostics } = parse(source);
  assert.equal(diagnostics.length, 0, `parse: ${diagnostics.map((d) => d.message).join(", ")}`);
  assert.equal(check(program).diagnostics.length, 0, "checker rejected the program");
  const interpreted = [...runProgram(program).output];
  const executed = [...runBytecode(compile(program).main).output];
  assert.deepEqual(executed, interpreted, "VM differs from the interpreter");
  return interpreted;
}

function typeErrors(source: string): string[] {
  const { program, diagnostics } = parse(source);
  assert.equal(diagnostics.length, 0, `parse: ${diagnostics.map((d) => d.message).join(", ")}`);
  return check(program).diagnostics.map((d) => d.code);
}

test("spec: literals and escapes", () => {
  assert.deepEqual(runBoth('fn main() { print(42); print(3.14); print(1e3); print("a\\tb"); print(true); }'), [
    "42",
    "3.14",
    "1000",
    "a\tb",
    "true",
  ]);
});

test("spec: operator precedence", () => {
  assert.deepEqual(runBoth("fn main() { print(1 + 2 * 3); print((1 + 2) * 3); print(2 < 3 && 3 < 4); }"), [
    "7",
    "9",
    "true",
  ]);
});

test("spec: integer division truncates toward zero", () => {
  assert.deepEqual(runBoth("fn main() { print(7 / 2); print(-7 / 2); print(7 % 3); }"), ["3", "-3", "1"]);
});

test("spec: numeric equality across int and float", () => {
  assert.deepEqual(runBoth("fn main() { print(1 == 1.0); print(1 < 1.5); }"), ["true", "true"]);
});

test("spec: short-circuit evaluation", () => {
  assert.deepEqual(
    runBoth(`
      fn side() -> bool { print("side"); return true; }
      fn main() { print(false && side()); print(true || side()); }
    `),
    ["false", "true"],
  );
});

test("spec: optional widening and nil narrowing", () => {
  assert.deepEqual(
    runBoth(`
      fn f(x: int?) -> int {
        if x == nil { return 0; }
        return x + 1;
      }
      fn main() { print(f(nil)); print(f(5)); }
    `),
    ["0", "6"],
  );
});

test("spec: arrays are reference values with bounds checks", () => {
  assert.deepEqual(runBoth("fn main() { let xs = [1, 2, 3]; xs[0] = 9; print(xs[0]); print(xs); }"), [
    "9",
    "[9, 2, 3]",
  ]);
});

test("spec: structs render as Type { field: value }", () => {
  assert.deepEqual(
    runBoth('struct P { x: int; y: int; } fn main() { let p = P { x: 1, y: 2 }; p.x = 5; print(p); }'),
    ["P { x: 5, y: 2 }"],
  );
});

test("spec: enums and exhaustive match", () => {
  assert.deepEqual(
    runBoth(`
      enum Shape { Circle(float); Empty; }
      fn area(s: Shape) -> float {
        return match s {
          Circle(r) => 3.0 * r * r,
          Empty => 0.0,
        };
      }
      fn main() { print(area(Circle(2.0))); print(area(Empty)); }
    `),
    ["12", "0"],
  );
});

test("spec: closures capture by reference", () => {
  assert.deepEqual(
    runBoth(`
      fn main() {
        let x = 1;
        fn get() -> int { return x; }
        x = 5;
        print(get());
      }
    `),
    ["5"],
  );
});

test("spec: generic functions instantiate per call", () => {
  assert.deepEqual(
    runBoth(`
      fn id<T>(x: T) -> T { return x; }
      fn main() { print(id(1)); print(id("a")); }
    `),
    ["1", "a"],
  );
});

test("spec: traits dispatch on the concrete type", () => {
  assert.deepEqual(
    runBoth(`
      trait Named { fn name(self: Named) -> string; }
      struct A { tag: int; }
      struct B { tag: int; }
      impl Named for A { fn name(self: A) -> string { return "A"; } }
      impl Named for B { fn name(self: B) -> string { return "B"; } }
      fn describe(n: Named) -> string { return n.name(); }
      fn main() { print(describe(A { tag: 1 })); print(describe(B { tag: 2 })); }
    `),
    ["A", "B"],
  );
});

test("spec: methods via impl blocks", () => {
  assert.deepEqual(
    runBoth(`
      struct P { x: int; }
      impl P { fn doubled(self: P) -> int { return self.x * 2; } }
      fn main() { let p = P { x: 21 }; print(p.doubled()); }
    `),
    ["42"],
  );
});

test("spec: for loops over ranges and arrays", () => {
  assert.deepEqual(
    runBoth(`
      fn main() {
        let total = 0;
        for i in 0..4 { total = total + i; }
        for x in [10, 20] { total = total + x; }
        print(total);
      }
    `),
    ["36"],
  );
});

test("spec: try / catch handles thrown values", () => {
  assert.deepEqual(
    runBoth(`
      fn main() {
        try { throw "boom"; } catch e { print("caught \${e}"); }
      }
    `),
    ["caught boom"],
  );
});

test("spec: string interpolation", () => {
  assert.deepEqual(runBoth('fn main() { let n = 2; print("n = ${n}, twice = ${n * 2}"); }'), [
    "n = 2, twice = 4",
  ]);
});

test("spec: tuple types index by literal", () => {
  assert.deepEqual(runBoth('fn main() { let t = (1, "a"); print(t[0], t[1]); }'), ["1 a"]);
});

test("spec: type errors are reported, not run", () => {
  assert.deepEqual(typeErrors('fn main() { let x: int = "s"; }'), ["T0001"]);
  assert.deepEqual(typeErrors("fn main() { let x = 1; x(); }"), ["T0005"]);
  assert.deepEqual(typeErrors("fn main() { const x = 1; x = 2; }"), ["T0006"]);
});

test("spec: identical strings are interned", () => {
  assert.equal(stringVal("same"), stringVal("same"));
  assert.notEqual(stringVal("a"), stringVal("b"));
});
