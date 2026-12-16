import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/parser/parser.ts";
import { check } from "../../src/types/checker.ts";

function checkSource(source: string): string[] {
  const { program, diagnostics } = parse(source);
  assert.equal(diagnostics.length, 0, `unexpected parse diagnostics: ${diagnostics.map((d) => d.message).join(", ")}`);
  return check(program).diagnostics.map((d) => d.code);
}

test("a full valid program produces no diagnostics", () => {
  assert.deepEqual(
    checkSource(`
      struct Point { x: int; y: int; }

      fn add(a: int, b: int) -> int { return a + b; }

      fn main() {
        let p = Point { x: 1, y: 2 };
        let xs = [1, 2, 3];
        xs[0] = p.x;
        let i = 0;
        while i < len(xs) {
          i = i + 1;
        }
        if i > 0 { print(add(1, 2), p); } else { print("empty"); }
      }
    `),
    [],
  );
});

test("mixed int/float arithmetic infers float", () => {
  assert.deepEqual(checkSource("fn main() { let x: float = 1.0 + 2; print(x); }"), []);
});

test("function return type is inferred when omitted", () => {
  assert.deepEqual(checkSource('fn f() { return 1; } fn main() { let x: int = f(); print(x); }'), []);
});

test("type mismatch in annotation", () => {
  assert.deepEqual(checkSource('fn main() { let x: int = "s"; }'), ["T0001"]);
});

test("undefined variable", () => {
  assert.deepEqual(checkSource("fn main() { print(y); }"), ["T0002"]);
});

test("unknown type", () => {
  assert.deepEqual(checkSource("fn f(x: Nope) {}"), ["T0003"]);
});

test("wrong number of arguments", () => {
  assert.deepEqual(checkSource("fn f(a: int) {} fn main() { f(); }"), ["T0004"]);
});

test("calling a non-function", () => {
  assert.deepEqual(checkSource("fn main() { let x = 1; x(); }"), ["T0005"]);
});

test("assigning to a const", () => {
  assert.deepEqual(checkSource("fn main() { const x = 1; x = 2; }"), ["T0006"]);
});

test("missing struct field", () => {
  assert.deepEqual(
    checkSource("struct Point { x: int; y: int; } fn main() { let p = Point { x: 1 }; }"),
    ["T0007"],
  );
});

test("non-bool condition", () => {
  assert.deepEqual(checkSource("fn main() { if 1 { } }"), ["T0008"]);
});

test("invalid operand types", () => {
  assert.deepEqual(checkSource('fn main() { let x = "s" - 1; }'), ["T0009"]);
});

test("indexing a non-array", () => {
  assert.deepEqual(checkSource("fn main() { let x = 1; print(x[0]); }"), ["T0010"]);
});

test("return type mismatch", () => {
  assert.deepEqual(checkSource('fn f() -> int { return "s"; }'), ["T0001"]);
});

test("array element types must agree", () => {
  assert.deepEqual(checkSource('fn main() { let xs = [1, "a"]; }'), ["T0001"]);
});

test("struct field assignment must match the field type", () => {
  assert.deepEqual(
    checkSource('struct P { x: int; } fn main() { let p = P { x: 1 }; p.x = "s"; }'),
    ["T0001"],
  );
});

test("len rejects non-array/string arguments", () => {
  assert.deepEqual(checkSource("fn main() { print(len(1)); }"), ["T0009"]);
});

test("nested functions type-check", () => {
  assert.deepEqual(
    checkSource('fn main() { let x = 1; fn f() -> int { return x; } print(f()); }'),
    [],
  );
});

test("nested function returning a function type", () => {
  assert.deepEqual(
    checkSource(
      "fn make(n: int) -> fn(int) -> int { fn add(x: int) -> int { return x + n; } return add; }",
    ),
    [],
  );
});

test("generic identity instantiates per use", () => {
  assert.deepEqual(
    checkSource(`
      fn identity<T>(x: T) -> T { return x; }
      fn main() { let a: int = identity(5); let b: string = identity("hi"); print(a, b); }
    `),
    [],
  );
});

test("generic parameters unify consistently", () => {
  assert.deepEqual(
    checkSource(`
      fn same<T>(a: T, b: T) -> T { return a; }
      fn main() { let x: int = same(1, 2); print(x); }
    `),
    [],
  );
});

test("generic parameters reject mismatched arguments", () => {
  assert.deepEqual(
    checkSource(`
      fn same<T>(a: T, b: T) -> T { return a; }
      fn main() { let x = same(1, "s"); }
    `),
    ["T0001"],
  );
});

test("generic body must treat T abstractly", () => {
  assert.deepEqual(checkSource("fn bad<T>(x: T) -> int { return x; }"), ["T0001"]);
});

test("generic array element access", () => {
  assert.deepEqual(
    checkSource(`
      fn first<T>(xs: [T]) -> T { return xs[0]; }
      fn main() { let n: int = first([1, 2]); let s: string = first(["a"]); print(n, s); }
    `),
    [],
  );
});

test("break outside a loop", () => {
  assert.deepEqual(checkSource("fn main() { break; }"), ["T0014"]);
});

test("iterating a non-array", () => {
  assert.deepEqual(checkSource("fn main() { for x in 1 { print(x); } }"), ["T0010"]);
});

test("lambda result types are checked", () => {
  assert.deepEqual(
    checkSource("fn main() { let f = fn (x: int) -> int { return x; }; let s: string = f(1); }"),
    ["T0001"],
  );
});

test("lambdas infer their return type", () => {
  assert.deepEqual(
    checkSource("fn main() { let f = fn (x: int) { return x + 1; }; let n: int = f(1); print(n); }"),
    [],
  );
});

test("non-exhaustive match is reported", () => {
  assert.deepEqual(
    checkSource(`
      enum Color { Red; Green; Blue; }
      fn f(c: Color) -> int {
        return match c {
          Red => 1,
          Green => 2,
        };
      }
    `),
    ["T0015"],
  );
});

test("exhaustive match passes", () => {
  assert.deepEqual(
    checkSource(`
      enum Color { Red; Green; Blue; }
      fn f(c: Color) -> int {
        return match c {
          Red => 1,
          Green => 2,
          Blue => 3,
        };
      }
    `),
    [],
  );
});

test("match on a non-enum needs a wildcard", () => {
  assert.deepEqual(
    checkSource('fn f(n: int) -> string { return match n { 0 => "zero" }; }'),
    ["T0015"],
  );
});

test("match arms must have the same type", () => {
  assert.deepEqual(
    checkSource(`
      enum Color { Red; Green; }
      fn f(c: Color) -> int {
        return match c {
          Red => 1,
          Green => "two",
        };
      }
    `),
    ["T0001"],
  );
});

test("optional value used without narrowing", () => {
  assert.deepEqual(checkSource("fn f(x: int?) -> int { return x; }"), ["T0001"]);
});

test("optional is narrowed by a nil check", () => {
  assert.deepEqual(checkSource("fn f(x: int?) -> int { if x != nil { return x; } return 0; }"), []);
});

test("field access on an optional requires narrowing", () => {
  assert.deepEqual(checkSource("struct P { a: int; } fn f(p: P?) -> int { return p.a; }"), ["T0018"]);
});

test("narrowed optional allows field access", () => {
  assert.deepEqual(
    checkSource("struct P { a: int; } fn f(p: P?) -> int { if p != nil { return p.a; } return 0; }"),
    [],
  );
});

test("generic structs infer and check", () => {
  assert.deepEqual(
    checkSource(`
      struct Box<T> { value: T; }
      fn main() {
        let b = Box { value: 42 };
        let n: int = b.value;
        let s: string = Box { value: "hi" }.value;
        print(n, s);
      }
    `),
    [],
  );
});

test("generic struct field types are checked", () => {
  assert.deepEqual(
    checkSource(`
      struct Box<T> { value: T; }
      fn main() { let b = Box { value: 42 }; let s: string = b.value; }
    `),
    ["T0001"],
  );
});

test("generic struct annotations and functions", () => {
  assert.deepEqual(
    checkSource(`
      struct Pair<A, B> { first: A; second: B; }
      fn swap<A, B>(p: Pair<A, B>) -> Pair<B, A> {
        return Pair { first: p.second, second: p.first };
      }
      fn main() {
        let p = swap(Pair { first: 1, second: "x" });
        print(p.first, p.second);
      }
    `),
    [],
  );
});

test("method calls type-check", () => {
  assert.deepEqual(
    checkSource(`
      struct Point { x: int; y: int; }
      impl Point {
        fn manhattan(self: Point) -> int { return abs(self.x) + abs(self.y); }
      }
      fn main() { let p = Point { x: -3, y: 4 }; print(p.manhattan()); }
    `),
    [],
  );
});

test("unknown methods are reported", () => {
  assert.deepEqual(
    checkSource(`
      struct Point { x: int; }
      fn main() { let p = Point { x: 1 }; print(p.nope()); }
    `),
    ["T0007"],
  );
});

test("trait impls and trait-typed dispatch type-check", () => {
  assert.deepEqual(
    checkSource(`
      trait Shape { fn area(self: Shape) -> float; }
      struct Circle { r: float; }
      impl Shape for Circle {
        fn area(self: Circle) -> float { return 3.14 * self.r * self.r; }
      }
      fn describe(s: Shape) -> float { return s.area(); }
      fn main() { print(describe(Circle { r: 2.0 })); }
    `),
    [],
  );
});

test("missing trait methods are reported", () => {
  assert.deepEqual(
    checkSource(`
      trait Shape { fn area(self: Shape) -> float; }
      struct Circle { r: float; }
      impl Shape for Circle { }
    `),
    ["T0019"],
  );
});

test("types not implementing the trait are rejected", () => {
  assert.deepEqual(
    checkSource(`
      trait Shape { fn area(self: Shape) -> float; }
      struct Circle { r: float; }
      fn describe(s: Shape) -> float { return s.area(); }
      fn main() { print(describe(Circle { r: 2.0 })); }
    `),
    ["T0001"],
  );
});

test("tuple element types are checked", () => {
  assert.deepEqual(
    checkSource('fn main() { let t = (1, "a"); let n: int = t[0]; let s: string = t[1]; print(n, s); }'),
    [],
  );
  assert.deepEqual(checkSource('fn main() { let t = (1, "a"); let b: bool = t[0]; }'), ["T0001"]);
});

test("tuple indices must be literals and in bounds", () => {
  assert.deepEqual(checkSource("fn main() { let t = (1, 2); let i = 0; print(t[i]); }"), ["T0010"]);
  assert.deepEqual(checkSource("fn main() { let t = (1, 2); print(t[5]); }"), ["T0010"]);
});

test("try / catch type-checks", () => {
  assert.deepEqual(checkSource('fn main() { try { throw 1; } catch e { print(e); } }'), []);
});

test("type aliases resolve", () => {
  assert.deepEqual(
    checkSource(`
      type Pair = (int, string);
      fn first(p: Pair) -> int { return p[0]; }
      fn main() { let p: Pair = (1, "a"); print(first(p)); }
    `),
    [],
  );
});

test("recursive type aliases are reported", () => {
  assert.deepEqual(checkSource("type A = A; fn main() { let x: A = 1; }"), ["T0020"]);
});

test("recursive struct types", () => {
  assert.deepEqual(
    checkSource(`
      struct Node { value: int; next: Node?; }
      fn sum(n: Node?) -> int {
        if n == nil { return 0; }
        return n.value + sum(n.next);
      }
      fn main() { let n = Node { value: 1, next: Node { value: 2, next: nil } }; print(sum(n)); }
    `),
    [],
  );
});

test("generic recursive structs", () => {
  assert.deepEqual(
    checkSource(`
      struct List<T> { head: T; tail: List<T>?; }
      fn main() { let l: List<int> = List { head: 1, tail: nil }; print(l.head); }
    `),
    [],
  );
});

test("stdlib argument types are checked", () => {
  assert.deepEqual(checkSource("fn main() { print(upper(1)); }"), ["T0001"]);
  assert.deepEqual(checkSource('fn main() { let xs = [1]; push(xs, "a"); }'), ["T0001"]);
});
