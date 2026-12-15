import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/parser/parser.ts";
import { runProgram, VelaRuntimeError } from "../../src/interp/interp.ts";

function run(source: string): string[] {
  const { program, diagnostics } = parse(source);
  assert.equal(diagnostics.length, 0, `unexpected parse diagnostics: ${diagnostics.map((d) => d.message).join(", ")}`);
  return [...runProgram(program).output];
}

function runError(source: string): VelaRuntimeError {
  const { program, diagnostics } = parse(source);
  assert.equal(diagnostics.length, 0, `unexpected parse diagnostics: ${diagnostics.map((d) => d.message).join(", ")}`);
  try {
    runProgram(program);
  } catch (error) {
    if (error instanceof VelaRuntimeError) return error;
    throw error;
  }
  return assert.fail("expected a runtime error");
}

test("arithmetic: precedence, integer division, modulo", () => {
  assert.deepEqual(
    run(`
      fn main() {
        print(1 + 2 * 3);
        print(7 / 2);
        print(7 % 2);
        print(7.0 / 2);
        print(-5 + 2);
      }
    `),
    ["7", "3", "1", "3.5", "-3"],
  );
});

test("float arithmetic and mixed int/float", () => {
  assert.deepEqual(run("fn main() { print(1 + 2.5); print(2.5 * 2); print(1.5 - 0.5); }"), ["3.5", "5", "1"]);
});

test("string concatenation and escapes", () => {
  assert.deepEqual(run('fn main() { print("a" + "b"); print("tab:\\tend"); }'), ["ab", "tab:\tend"]);
});

test("booleans, comparisons and short-circuit", () => {
  assert.deepEqual(
    run(`
      fn side() -> bool { print("side"); return true; }
      fn main() {
        print(1 < 2);
        print(2 <= 2);
        print("a" < "b");
        print(false && side());
        print(true || side());
        print(!(1 == 2));
      }
    `),
    ["true", "true", "true", "false", "true", "true"],
  );
});

test("if / else if / else", () => {
  assert.deepEqual(
    run(`
      fn classify(n: int) -> string {
        if n < 0 { return "neg"; } else if n == 0 { return "zero"; } else { return "pos"; }
      }
      fn main() {
        print(classify(-3));
        print(classify(0));
        print(classify(9));
      }
    `),
    ["neg", "zero", "pos"],
  );
});

test("while loop with mutable let", () => {
  assert.deepEqual(
    run(`
      fn main() {
        let i = 0;
        while i < 5 {
          print(i);
          i = i + 1;
        }
      }
    `),
    ["0", "1", "2", "3", "4"],
  );
});

test("recursion: factorial", () => {
  assert.deepEqual(
    run(`
      fn fact(n: int) -> int {
        if n <= 1 { return 1; }
        return n * fact(n - 1);
      }
      fn main() { print(fact(5)); }
    `),
    ["120"],
  );
});

test("block scoping and shadowing", () => {
  assert.deepEqual(
    run(`
      fn main() {
        let x = 1;
        { let x = 2; print(x); }
        print(x);
      }
    `),
    ["2", "1"],
  );
});

test("arrays: literal, index, element assignment, len", () => {
  assert.deepEqual(
    run(`
      fn main() {
        let xs = [1, 2, 3];
        xs[1] = 20;
        print(xs[1]);
        print(len(xs));
        print(xs);
      }
    `),
    ["20", "3", "[1, 20, 3]"],
  );
});

test("structs: declaration, literal, field access and assignment", () => {
  assert.deepEqual(
    run(`
      struct Point { x: int; y: int; }
      fn main() {
        let p = Point { x: 3, y: 4 };
        p.x = 10;
        print(p.x + p.y);
        print(p);
      }
    `),
    ["14", "Point { x: 10, y: 4 }"],
  );
});

test("struct literal with a missing field is a runtime error", () => {
  const error = runError(`
    struct Point { x: int; y: int; }
    fn main() { let p = Point { x: 1 }; }
  `);
  assert.match(error.message, /missing field 'y'/);
});

test("index out of bounds is a runtime error", () => {
  const error = runError("fn main() { let xs = [1]; print(xs[3]); }");
  assert.match(error.message, /out of bounds/);
});

test("division by zero is a runtime error", () => {
  const error = runError("fn main() { print(1 / 0); }");
  assert.match(error.message, /division by zero/);
});

test("calling a non-function is a runtime error", () => {
  const error = runError("fn main() { let x = 1; x(); }");
  assert.match(error.message, /cannot call a value of type int/);
});

test("assigning to a const is a runtime error", () => {
  const error = runError("fn main() { const x = 1; x = 2; }");
  assert.match(error.message, /immutable/);
});

test("undefined variable is a runtime error", () => {
  const error = runError("fn main() { print(y); }");
  assert.match(error.message, /undefined variable 'y'/);
});

test("runtime errors carry a span", () => {
  const error = runError("fn main() { print(1 / 0); }");
  assert.ok(error.span.end > error.span.start);
});
