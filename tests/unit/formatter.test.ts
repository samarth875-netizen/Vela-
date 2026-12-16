import { test } from "node:test";
import assert from "node:assert/strict";
import { format } from "../../src/formatter/formatter.ts";
import { parse } from "../../src/parser/parser.ts";

test("formats brace style with canonical spacing", () => {
  const { text } = format("fn main(){let x=1+2;if x>2{print(x);}}");
  assert.match(text, /fn main\(\) \{/);
  assert.match(text, /let x = 1 \+ 2;/);
  assert.match(text, /if x > 2 \{/);
});

test("formatting is idempotent", () => {
  const source = "fn main() {\n  let xs = [1,2,3];\n  print(xs);\n}\n";
  const once = format(source).text;
  const twice = format(once).text;
  assert.equal(twice, once);
});

test("comments survive formatting", () => {
  const source = "// header\nfn main() { /* inline */ let x = 1; # tail\n}\n";
  const { text } = format(source);
  assert.match(text, /\/\/ header/);
  assert.match(text, /\/\* inline \*\//);
  assert.match(text, /# tail/);
});

test("formatted output still parses", () => {
  const source =
    "struct P{x:int;y:int;} fn f(p:P)->int{return p.x+p.y;} fn main(){let p=P{x:1,y:2};print(f(p));}";
  const { text } = format(source);
  const { diagnostics } = parse(text);
  assert.equal(diagnostics.length, 0);
});

test("python style keeps its structure", () => {
  const source = "def main():\n    let x = 1\n    if x < 2:\n        print(x)\n";
  const { text } = format(source);
  const { diagnostics } = parse(text);
  assert.equal(diagnostics.length, 0);
  assert.match(text, /\n  let x = 1/);
});

test("blank lines collapse to one", () => {
  const source = "fn a() {\n}\n\n\n\nfn b() {\n}\n";
  const { text } = format(source);
  assert.equal(text, "fn a() {\n}\n\nfn b() {\n}\n");
});

test("invalid source is returned unchanged", () => {
  const source = "fn main() { let x = @; }";
  assert.equal(format(source).text, source);
  assert.equal(format(source).changed, false);
});
