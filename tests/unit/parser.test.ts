import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/parser/parser.ts";

test("empty program parses with no diagnostics", () => {
  const { program, diagnostics } = parse("");
  assert.equal(diagnostics.length, 0);
  assert.equal(program.declarations.length, 0);
});

test("function declaration with params and return type", () => {
  const { program, diagnostics } = parse("fn add(a: int, b: int) -> int { return a + b; }");
  assert.equal(diagnostics.length, 0);
  const fn = program.declarations[0]!;
  assert.equal(fn.kind, "fn_decl");
  if (fn.kind !== "fn_decl") return;
  assert.equal(fn.name.name, "add");
  assert.equal(fn.params.length, 2);
  assert.equal(fn.params[1]!.name.name, "b");
  assert.equal(fn.returnType?.kind, "named_type");
  assert.equal(fn.body.statements.length, 1);
  assert.equal(fn.body.statements[0]!.kind, "return_stmt");
});

test("struct declaration", () => {
  const { program, diagnostics } = parse("struct Point { x: int; y: int; }");
  assert.equal(diagnostics.length, 0);
  const decl = program.declarations[0]!;
  assert.equal(decl.kind, "struct_decl");
  if (decl.kind !== "struct_decl") return;
  assert.equal(decl.fields.length, 2);
  assert.equal(decl.fields[0]!.name.name, "x");
});

test("let and const declarations", () => {
  const { program, diagnostics } = parse("let x = 1; const y: int = 2;");
  assert.equal(diagnostics.length, 0);
  const [first, second] = program.declarations;
  assert.equal(first!.kind, "let_decl");
  assert.equal(second!.kind, "let_decl");
  if (first!.kind !== "let_decl" || second!.kind !== "let_decl") return;
  assert.equal(first!.isConst, false);
  assert.equal(second!.isConst, true);
  assert.equal(second!.typeAnnotation?.kind, "named_type");
});

test("multiplication binds tighter than addition", () => {
  const { program, diagnostics } = parse("let x = 1 + 2 * 3;");
  assert.equal(diagnostics.length, 0);
  const decl = program.declarations[0]!;
  if (decl.kind !== "let_decl") return assert.fail("expected let");
  const init = decl.initializer;
  assert.equal(init.kind, "binary");
  if (init.kind !== "binary") return;
  assert.equal(init.op, "add");
  assert.equal(init.right.kind, "binary");
  if (init.right.kind !== "binary") return;
  assert.equal(init.right.op, "mul");
});

test("parentheses override precedence", () => {
  const { program } = parse("let x = (1 + 2) * 3;");
  const decl = program.declarations[0]!;
  if (decl.kind !== "let_decl") return assert.fail("expected let");
  const init = decl.initializer;
  assert.equal(init.kind, "binary");
  if (init.kind !== "binary") return;
  assert.equal(init.op, "mul");
  assert.equal(init.left.kind, "paren");
});

test("postfix chain: call, index, field", () => {
  const { program, diagnostics } = parse("let x = f(1)[0].name;");
  assert.equal(diagnostics.length, 0);
  const decl = program.declarations[0]!;
  if (decl.kind !== "let_decl") return assert.fail("expected let");
  const init = decl.initializer;
  assert.equal(init.kind, "field");
  if (init.kind !== "field") return;
  assert.equal(init.field.name, "name");
  assert.equal(init.object.kind, "index");
});

test("array literal", () => {
  const { program, diagnostics } = parse("let xs = [1, 2, 3];");
  assert.equal(diagnostics.length, 0);
  const decl = program.declarations[0]!;
  if (decl.kind !== "let_decl") return assert.fail("expected let");
  assert.equal(decl.initializer.kind, "array_lit");
  if (decl.initializer.kind !== "array_lit") return;
  assert.equal(decl.initializer.elements.length, 3);
});

test("struct literal is not confused with a block", () => {
  const { program, diagnostics } = parse(
    "fn f() { let p = Point { x: 1, y: 2 }; if p.x > 0 { let q = 1; } }",
  );
  assert.equal(diagnostics.length, 0);
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  const first = fn.body.statements[0]!;
  if (first.kind !== "let_decl") return assert.fail("expected let");
  assert.equal(first.initializer.kind, "struct_lit");
  assert.equal(fn.body.statements[1]!.kind, "if_stmt");
});

test("dangling else binds to the nearest if", () => {
  const { program, diagnostics } = parse("fn f() { if a { } else if b { } else { } }");
  assert.equal(diagnostics.length, 0);
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  const ifStmt = fn.body.statements[0]!;
  assert.equal(ifStmt.kind, "if_stmt");
  if (ifStmt.kind !== "if_stmt") return;
  assert.equal(ifStmt.elseBranch?.kind, "if_stmt");
});

test("while loop", () => {
  const { program, diagnostics } = parse("fn f() { while x < 10 { x = x + 1; } }");
  assert.equal(diagnostics.length, 0);
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  assert.equal(fn.body.statements[0]!.kind, "while_stmt");
});

test("error recovery keeps parsing later declarations", () => {
  const { program, diagnostics } = parse("let = ; fn ok() { }");
  assert.ok(diagnostics.length >= 1);
  assert.ok(program.declarations.some((d) => d.kind === "fn_decl"));
});

test("missing semicolon reports a diagnostic", () => {
  const { diagnostics } = parse("fn f() { let x = 1 let y = 2; }");
  assert.ok(diagnostics.some((d) => d.code === "P0001"));
});

test("array and function types", () => {
  const { program, diagnostics } = parse("fn f(xs: [int], g: fn(int) -> int) -> [int] { return xs; }");
  assert.equal(diagnostics.length, 0);
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  assert.equal(fn.params[0]!.type.kind, "array_type");
  assert.equal(fn.params[1]!.type.kind, "fn_type");
  assert.equal(fn.returnType?.kind, "array_type");
});

test("generic function type parameters", () => {
  const { program, diagnostics } = parse("fn identity<T>(x: T) -> T { return x; }");
  assert.equal(diagnostics.length, 0);
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  assert.equal(fn.typeParams.length, 1);
  assert.equal(fn.typeParams[0]!.name, "T");
});

test("python-style indentation parses", () => {
  const { program, diagnostics } = parse("def add(a: int, b: int) -> int:\n  return a + b\n");
  assert.equal(diagnostics.length, 0);
  const fn = program.declarations[0]!;
  assert.equal(fn.kind, "fn_decl");
  if (fn.kind !== "fn_decl") return;
  assert.equal(fn.body.statements.length, 1);
});

test("python-style if / elif / else", () => {
  const { program, diagnostics } = parse(
    'def f(x: int):\n  if x < 0:\n    print("neg")\n  elif x == 0:\n    print("zero")\n  else:\n    print("pos")\n',
  );
  assert.equal(diagnostics.length, 0);
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  const ifStmt = fn.body.statements[0]!;
  assert.equal(ifStmt.kind, "if_stmt");
  if (ifStmt.kind !== "if_stmt") return;
  assert.equal(ifStmt.elseBranch?.kind, "if_stmt");
});

test("python-style struct declaration", () => {
  const { program, diagnostics } = parse("struct Point:\n  x: int\n  y: int\n");
  assert.equal(diagnostics.length, 0);
  const decl = program.declarations[0]!;
  if (decl.kind !== "struct_decl") return assert.fail("expected struct");
  assert.equal(decl.fields.length, 2);
});

test("for loops over arrays and ranges", () => {
  const { program, diagnostics } = parse(
    "fn main() { for x in [1, 2] { print(x); } for i in 0..3 { print(i); } }",
  );
  assert.equal(diagnostics.length, 0);
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  assert.equal(fn.body.statements[0]!.kind, "for_stmt");
  const second = fn.body.statements[1]!;
  assert.equal(second.kind, "for_stmt");
  if (second.kind !== "for_stmt") return;
  assert.ok(second.rangeEnd !== null);
});

test("lambda expressions", () => {
  const { program, diagnostics } = parse("fn main() { let f = fn (x: int) -> int { return x; }; }");
  assert.equal(diagnostics.length, 0);
  const fn = program.declarations[0]!;
  if (fn.kind !== "fn_decl") return assert.fail("expected fn");
  const stmt = fn.body.statements[0]!;
  if (stmt.kind !== "let_decl") return assert.fail("expected let");
  assert.equal(stmt.initializer.kind, "fn_expr");
});

test("enum declaration and match expression", () => {
  const { program, diagnostics } = parse(`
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
`);
  assert.equal(diagnostics.length, 0, diagnostics.map((d) => d.message).join(", "));
  assert.equal(program.declarations[0]!.kind, "enum_decl");
  assert.equal(program.declarations[1]!.kind, "fn_decl");
});

test("generic struct syntax", () => {
  const { program, diagnostics } = parse(
    "struct Box<T> { value: T; } fn f(b: Box<int>) -> int { return b.value; }",
  );
  assert.equal(diagnostics.length, 0);
  const struct = program.declarations[0]!;
  if (struct.kind !== "struct_decl") return assert.fail("expected struct");
  assert.equal(struct.typeParams.length, 1);
});

test("impl blocks", () => {
  const { program, diagnostics } = parse(
    "struct Point { x: int; } impl Point { fn get(self: Point) -> int { return self.x; } }",
  );
  assert.equal(diagnostics.length, 0);
  const impl = program.declarations[1]!;
  if (impl.kind !== "impl_block") return assert.fail("expected impl block");
  assert.equal(impl.methods.length, 1);
});

test("python-style impl block", () => {
  const { program, diagnostics } = parse(
    "struct Point { x: int; }\nimpl Point:\n  def get(self: Point) -> int:\n    return self.x\n",
  );
  assert.equal(diagnostics.length, 0);
  const impl = program.declarations[1]!;
  if (impl.kind !== "impl_block") return assert.fail("expected impl block");
  assert.equal(impl.methods.length, 1);
});

test("trait declaration and trait impl", () => {
  const { program, diagnostics } = parse(`
trait Shape {
  fn area(self: Shape) -> float;
}
struct Circle { r: float; }
impl Shape for Circle {
  fn area(self: Circle) -> float { return 3.14 * self.r * self.r; }
}
`);
  assert.equal(diagnostics.length, 0, diagnostics.map((d) => d.message).join(", "));
  assert.equal(program.declarations[0]!.kind, "trait_decl");
  const impl = program.declarations[2]!;
  if (impl.kind !== "impl_block") return assert.fail("expected impl");
  assert.equal(impl.traitName?.name, "Shape");
});

test("tuple literals and types", () => {
  const { diagnostics } = parse(
    'fn f(t: (int, string)) -> int { return t[0]; } fn main() { let pair = (1, "a"); print(pair[1]); }',
  );
  assert.equal(diagnostics.length, 0);
});
