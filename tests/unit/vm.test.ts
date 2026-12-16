import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/parser/parser.ts";
import { check } from "../../src/types/checker.ts";
import { runProgram } from "../../src/interp/interp.ts";
import { compile } from "../../src/compiler/compiler.ts";
import { runBytecode } from "../../src/vm/vm.ts";
import { VelaRuntimeError } from "../../src/runtime/errors.ts";

/**
 * Differential check: a program must produce identical output in the
 * tree-walking interpreter and in the bytecode VM.
 */
function agree(source: string): string[] {
  const { program, diagnostics } = parse(source);
  assert.equal(diagnostics.length, 0, `parse: ${diagnostics.map((d) => d.message).join(", ")}`);
  assert.equal(check(program).diagnostics.length, 0, "checker rejected the program");

  const interpreted = [...runProgram(program).output];

  const compiled = compile(program);
  assert.equal(compiled.diagnostics.length, 0);
  const executed = [...runBytecode(compiled.main).output];

  assert.deepEqual(executed, interpreted, "VM output differs from the interpreter");
  return executed;
}

function errorFrom(run: () => void): VelaRuntimeError {
  try {
    run();
  } catch (error) {
    if (error instanceof VelaRuntimeError) return error;
    throw error;
  }
  return assert.fail("expected a runtime error");
}

test("arithmetic and precedence agree", () => {
  assert.deepEqual(
    agree("fn main() { print(1 + 2 * 3); print(7 / 2); print(7.0 / 2); print(7 % 2); print(-5 + 2); }"),
    ["7", "3", "3.5", "1", "-3"],
  );
});

test("while loop with mutation agrees", () => {
  assert.deepEqual(
    agree(`
      fn main() {
        let i = 0;
        while i < 5 { print(i); i = i + 1; }
      }
    `),
    ["0", "1", "2", "3", "4"],
  );
});

test("recursion agrees", () => {
  assert.deepEqual(
    agree(`
      fn fact(n: int) -> int {
        if n <= 1 { return 1; }
        return n * fact(n - 1);
      }
      fn main() { print(fact(5)); }
    `),
    ["120"],
  );
});

test("arrays agree", () => {
  assert.deepEqual(
    agree(`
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

test("structs agree", () => {
  assert.deepEqual(
    agree(`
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

test("block scoping and shadowing agree", () => {
  assert.deepEqual(
    agree(`
      fn main() {
        let x = 1;
        { let x = 2; print(x); }
        print(x);
      }
    `),
    ["2", "1"],
  );
});

test("if / else if / else agrees", () => {
  assert.deepEqual(
    agree(`
      fn classify(n: int) -> string {
        if n < 0 { return "neg"; } else if n == 0 { return "zero"; } else { return "pos"; }
      }
      fn main() { print(classify(-3)); print(classify(0)); print(classify(9)); }
    `),
    ["neg", "zero", "pos"],
  );
});

test("short-circuit with side effects agrees", () => {
  assert.deepEqual(
    agree(`
      fn side() -> bool { print("side"); return true; }
      fn main() {
        print(false && side());
        print(true || side());
        print(true && side());
      }
    `),
    ["false", "true", "side", "true"],
  );
});

test("string concatenation agrees", () => {
  assert.deepEqual(agree('fn main() { print("a" + "b"); }'), ["ab"]);
});

test("standard builtins agree", () => {
  assert.deepEqual(
    agree('fn main() { print(str(42)); print(abs(-5)); print(abs(-2.5)); print(len("vela")); }'),
    ["42", "5", "2.5", "4"],
  );
});

test("closures capture and mutate outer locals", () => {
  assert.deepEqual(
    agree(`
      fn main() {
        let x = 10;
        fn add(y: int) -> int { return x + y; }
        print(add(5));
        x = 20;
        print(add(5));
      }
    `),
    ["15", "25"],
  );
});

test("closures returned from functions keep their state", () => {
  assert.deepEqual(
    agree(`
      fn makeCounter() -> fn() -> int {
        let count = 0;
        fn next() -> int { count = count + 1; return count; }
        return next;
      }
      fn main() {
        let c = makeCounter();
        print(c());
        print(c());
        print(c());
        let d = makeCounter();
        print(d());
      }
    `),
    ["1", "2", "3", "1"],
  );
});

test("nested functions can recurse", () => {
  assert.deepEqual(
    agree(`
      fn main() {
        fn fact(n: int) -> int { if n <= 1 { return 1; } return n * fact(n - 1); }
        print(fact(4));
      }
    `),
    ["24"],
  );
});

test("generic functions agree", () => {
  assert.deepEqual(
    agree(`
      fn identity<T>(x: T) -> T { return x; }
      fn pair<A, B>(a: A, b: B) -> B { return b; }
      fn main() {
        print(identity(42));
        print(identity("hi"));
        print(pair(1, "two"));
      }
    `),
    ["42", "hi", "two"],
  );
});

test("python-style source agrees", () => {
  assert.deepEqual(
    agree(`
def add(a: int, b: int) -> int:
  return a + b

def main():
  let x = 1
  if x < 2:
    print(add(x, 3))
  elif x == 2:
    print("two")
  else:
    print("big")
`),
    ["4"],
  );
});

test("for loops, break and continue agree", () => {
  assert.deepEqual(
    agree(`
      fn main() {
        let total = 0;
        for x in [1, 2, 3, 4] {
          if x == 3 { continue; }
          total = total + x;
        }
        for i in 0..5 {
          if i == 2 { break; }
          total = total + i;
        }
        print(total);
      }
    `),
    ["8"],
  );
});

test("nested loops break only the inner loop", () => {
  assert.deepEqual(
    agree(`
      fn main() {
        for i in 0..3 {
          for j in 0..3 {
            if j == 1 { break; }
            print(i * 10 + j);
          }
        }
      }
    `),
    ["0", "10", "20"],
  );
});

test("continue in a while loop agrees", () => {
  assert.deepEqual(
    agree(`
      fn main() {
        let i = 0;
        while i < 5 {
          i = i + 1;
          if i % 2 == 0 { continue; }
          print(i);
        }
      }
    `),
    ["1", "3", "5"],
  );
});

test("python-style for loop agrees", () => {
  assert.deepEqual(agree("def main():\n  for i in 0..3:\n    print(i)\n"), ["0", "1", "2"]);
});

test("lambdas agree", () => {
  assert.deepEqual(
    agree(`
      fn apply(f: fn(int) -> int, x: int) -> int { return f(x); }
      fn main() {
        let double = fn (x: int) -> int { return x * 2; };
        print(apply(double, 21));
        print(apply(fn (x: int) -> int { return x + 1; }, 41));
      }
    `),
    ["42", "42"],
  );
});

test("lambdas capture outer locals", () => {
  assert.deepEqual(
    agree(`
      fn makeAdder(n: int) -> fn(int) -> int {
        return fn (x: int) -> int { return x + n; };
      }
      fn main() {
        let add5 = makeAdder(5);
        print(add5(10));
      }
    `),
    ["15"],
  );
});

test("enums and match agree", () => {
  assert.deepEqual(
    agree(`
      enum Shape {
        Circle(float);
        Rect(float, float);
        Empty;
      }

      fn area(s: Shape) -> float {
        return match s {
          Circle(r) => 3.14 * r * r,
          Rect(w, h) => w * h,
          Empty => 0.0,
        };
      }

      fn main() {
        print(area(Circle(1.0)));
        print(area(Rect(2.0, 3.0)));
        print(area(Empty));
      }
    `),
    ["3.14", "6", "0"],
  );
});

test("match with variant bindings agrees", () => {
  assert.deepEqual(
    agree(`
      enum Option { Some(int); None; }
      fn get(o: Option, fallback: int) -> int {
        return match o {
          Some(x) => x,
          None => fallback,
        };
      }
      fn main() {
        print(get(Some(42), 0));
        print(get(None, 7));
      }
    `),
    ["42", "7"],
  );
});

test("match on literals with a wildcard agrees", () => {
  assert.deepEqual(
    agree(`
      fn describe(n: int) -> string {
        return match n {
          0 => "zero",
          1 => "one",
          _ => "many",
        };
      }
      fn main() { print(describe(0)); print(describe(1)); print(describe(5)); }
    `),
    ["zero", "one", "many"],
  );
});

test("python-style enum and match agree", () => {
  assert.deepEqual(
    agree(`
enum Color:
  Red
  Green

def name(c: Color) -> string:
  return match c:
    Red => "red"
    Green => "green"

def main():
  print(name(Red))
`),
    ["red"],
  );
});

test("optionals with nil checks agree", () => {
  assert.deepEqual(
    agree(`
      fn f(x: int?) -> int { if x != nil { return x + 1; } return 0; }
      fn main() { print(f(5)); print(f(nil)); print(nil); }
    `),
    ["6", "0", "nil"],
  );
});

test("optional structs agree", () => {
  assert.deepEqual(
    agree(`
      struct P { a: int; }
      fn get(p: P?) -> int {
        if p == nil { return -1; } else { return p.a; }
      }
      fn main() { print(get(P { a: 7 })); print(get(nil)); }
    `),
    ["7", "-1"],
  );
});

test("generic structs agree at runtime", () => {
  assert.deepEqual(
    agree(`
      struct Box<T> { value: T; }
      fn unbox<T>(b: Box<T>) -> T { return b.value; }
      fn main() { print(unbox(Box { value: 7 })); print(unbox(Box { value: "hi" })); }
    `),
    ["7", "hi"],
  );
});

test("methods agree", () => {
  assert.deepEqual(
    agree(`
      struct Point { x: int; y: int; }
      impl Point {
        fn manhattan(self: Point) -> int { return abs(self.x) + abs(self.y); }
        fn manhattanSquared(self: Point) -> int {
          let d = self.manhattan();
          return d * d;
        }
        fn shifted(self: Point, dx: int, dy: int) -> Point {
          return Point { x: self.x + dx, y: self.y + dy };
        }
      }
      fn main() {
        let p = Point { x: -3, y: 4 };
        print(p.manhattan());
        print(p.manhattanSquared());
        let q = p.shifted(1, 2);
        print(q.x, q.y);
      }
    `),
    ["7", "49", "-2 6"],
  );
});

test("traits with dynamic dispatch agree", () => {
  assert.deepEqual(
    agree(`
      trait Shape { fn area(self: Shape) -> float; }
      struct Circle { r: float; }
      struct Square { side: float; }
      impl Shape for Circle {
        fn area(self: Circle) -> float { return 3.14 * self.r * self.r; }
      }
      impl Shape for Square {
        fn area(self: Square) -> float { return self.side * self.side; }
      }
      fn describe(s: Shape) -> float { return s.area(); }
      fn main() {
        print(describe(Circle { r: 2.0 }));
        print(describe(Square { side: 3.0 }));
      }
    `),
    ["12.56", "9"],
  );
});

test("tuples agree", () => {
  assert.deepEqual(
    agree('fn main() { let t = (1, "a", true); print(t[0], t[1], t[2]); t[0] = 5; print(t[0]); }'),
    ["1 a true", "5"],
  );
});

test("try / catch agrees", () => {
  assert.deepEqual(
    agree(`
      fn boom(n: int) -> int {
        if n < 0 { throw "negative"; }
        return n;
      }
      fn safe(n: int) -> int {
        try {
          return boom(n);
        } catch e {
          print("caught \${e}");
          return -1;
        }
      }
      fn main() {
        print(safe(5));
        print(safe(-2));
      }
    `),
    ["5", "caught negative", "-1"],
  );
});

test("rethrowing agrees", () => {
  assert.deepEqual(
    agree(`
      fn inner() {
        try { throw 42; } catch e { throw e + 1; }
      }
      fn main() {
        try { inner(); } catch e { print(e); }
      }
    `),
    ["43"],
  );
});

test("break out of a try block agrees", () => {
  assert.deepEqual(
    agree(`
      fn main() {
        for i in 0..5 {
          try {
            if i == 2 { break; }
            print(i);
          } catch e {
            print(e);
          }
        }
        print("done");
      }
    `),
    ["0", "1", "done"],
  );
});

test("python-style try / except agrees", () => {
  assert.deepEqual(
    agree(`
def main():
  try:
    throw "oops"
  except e:
    print("handled \${e}")
`),
    ["handled oops"],
  );
});

test("uncaught errors agree", () => {
  const { program } = parse("fn main() { throw 7; }");
  const interpreted = errorFrom(() => runProgram(program));
  const compiled = compile(program);
  const executed = errorFrom(() => runBytecode(compiled.main));
  assert.equal(executed.message, interpreted.message);
});

test("recursive structs agree", () => {
  assert.deepEqual(
    agree(`
      struct Node { value: int; next: Node?; }
      fn sum(n: Node?) -> int {
        if n == nil { return 0; }
        return n.value + sum(n.next);
      }
      fn main() { let n = Node { value: 1, next: Node { value: 2, next: nil } }; print(sum(n)); }
    `),
    ["3"],
  );
});

test("stack overflow is reported identically", () => {
  const { program } = parse("fn loop(n: int) -> int { return loop(n) + 1; } fn main() { print(loop(0)); }");
  const interpreted = errorFrom(() => runProgram(program));
  const compiled = compile(program);
  const executed = errorFrom(() => runBytecode(compiled.main));
  assert.equal(executed.message, interpreted.message);
  assert.match(executed.message, /stack overflow/);
});

test("runtime errors carry a stack trace", () => {
  const { program } = parse(
    "fn inner() -> int { return 1 / 0; } fn middle() -> int { let r = inner(); return r; } fn main() { print(middle()); }",
  );
  const compiled = compile(program);
  const error = errorFrom(() => runBytecode(compiled.main));
  assert.ok(error.trace.includes("inner"), `trace: ${error.trace.join(", ")}`);
  assert.ok(error.trace.includes("middle"), `trace: ${error.trace.join(", ")}`);
});

test("the VM can profile opcode counts", () => {
  const { program } = parse("fn main() { print(1 + 2); }");
  const result = runBytecode(compile(program).main, { profile: true });
  assert.ok((result.profile?.get("CALL") ?? 0) > 0);
  assert.ok((result.profile?.get("ADD") ?? 0) > 0);
});

test("tail calls do not grow the stack", () => {
  const { program } = parse(`
    fn countdown(n: int) -> int {
      if n == 0 { return 0; }
      return countdown(n - 1);
    }
    fn main() { print(countdown(10000)); }
  `);
  const compiled = compile(program);
  assert.deepEqual([...runBytecode(compiled.main).output], ["0"]);
});

test("extended stdlib agrees", () => {
  assert.deepEqual(
    agree(`
      fn main() {
        print(upper("vela"));
        print(lower("VELA"));
        print(trim("  hi  "));
        print(find("hello", "ll"));
        print(split("a,b,c", ","));
        print(join(["a", "b"], "-"));
        print(substring("hello", 1, 4));
        let xs = [3, 1, 2];
        push(xs, 0);
        print(xs);
        print(sort(xs));
        print(slice(xs, 1, 3));
        print(pop(xs));
        print(xs);
        print(sqrt(9));
        print(floor(2.9));
        print(min(3, 5));
        print(max(2.5, 1));
        seedRandom(7);
        print(random() < 1.0);
      }
    `),
    [
      "VELA",
      "vela",
      "hi",
      "2",
      "[a, b, c]",
      "a-b",
      "ell",
      "[3, 1, 2, 0]",
      "[0, 1, 2, 3]",
      "[1, 2]",
      "0",
      "[3, 1, 2]",
      "3",
      "2",
      "3",
      "2.5",
      "true",
    ],
  );
});

test("string interpolation agrees", () => {
  const source = [
    "fn main() {",
    '  let name = "vela";',
    "  let n = 3;",
    '  print("hello ${name}, n+1 = ${n + 1}");',
    '  print("${1}${2}");',
    '  print("len = ${len("abc")}");',
    '  print("escaped \\${not} interpolated");',
    "}",
  ].join("\n");
  assert.deepEqual(agree(source), [
    "hello vela, n+1 = 4",
    "12",
    "len = 3",
    "escaped ${not} interpolated",
  ]);
});

test("both backends report the same error for division by zero", () => {
  const { program } = parse("fn main() { print(1 / 0); }");
  const interpreted = errorFrom(() => runProgram(program));
  const compiled = compile(program);
  const executed = errorFrom(() => runBytecode(compiled.main));
  assert.equal(executed.message, interpreted.message);
});

test("both backends report the same error for an out-of-bounds index", () => {
  const { program } = parse("fn main() { let xs = [1]; print(xs[3]); }");
  const interpreted = errorFrom(() => runProgram(program));
  const compiled = compile(program);
  const executed = errorFrom(() => runBytecode(compiled.main));
  assert.equal(executed.message, interpreted.message);
});
