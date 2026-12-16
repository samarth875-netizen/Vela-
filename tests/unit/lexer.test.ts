import { test } from "node:test";
import assert from "node:assert/strict";
import { lex } from "../../src/lexer/lexer.ts";
import { renderDiagnostic } from "../../src/diagnostics.ts";

function kinds(source: string): string[] {
  return lex(source)
    .tokens.filter((t) => t.kind !== "newline")
    .map((t) => t.kind);
}

test("empty input yields only eof", () => {
  assert.deepEqual(kinds(""), ["eof"]);
});

test("keywords are distinguished from identifiers", () => {
  assert.deepEqual(kinds("let iffy if _while while2 fn"), [
    "kw_let",
    "ident",
    "kw_if",
    "ident",
    "ident",
    "kw_fn",
    "eof",
  ]);
});

test("numbers: ints, floats and exponents", () => {
  const { tokens } = lex("42 3.14 1e3 2.5e-2 7E+1");
  assert.deepEqual(tokens.map((t) => t.kind), [
    "int_lit",
    "float_lit",
    "float_lit",
    "float_lit",
    "float_lit",
    "newline",
    "eof",
  ]);
  assert.deepEqual(
    tokens.slice(0, 5).map((t) => t.value),
    [42, 3.14, 1000, 0.025, 70],
  );
});

test("a dot not followed by a digit does not extend a number", () => {
  const { tokens, diagnostics } = lex("1.foo");
  assert.deepEqual(tokens.map((t) => t.kind), ["int_lit", "dot", "ident", "newline", "eof"]);
  assert.equal(diagnostics.length, 0);
});

test("strings decode escape sequences", () => {
  const { tokens, diagnostics } = lex('"hi" "a\\nb" "quote: \\""');
  assert.equal(diagnostics.length, 0);
  assert.deepEqual(
    tokens.slice(0, 3).map((t) => t.value),
    ["hi", "a\nb", 'quote: "'],
  );
});

test("operators, including longest match", () => {
  assert.deepEqual(kinds("== != <= >= && || -> + - * / % = < > ! ."), [
    "eq",
    "neq",
    "le",
    "ge",
    "and",
    "or",
    "arrow",
    "plus",
    "minus",
    "star",
    "slash",
    "percent",
    "assign",
    "lt",
    "gt",
    "bang",
    "dot",
    "eof",
  ]);
});

test("spans point at the right source text", () => {
  const source = "let x = 12;";
  const { tokens } = lex(source);
  const text = (t: (typeof tokens)[number]) => source.slice(t.span.start, t.span.end);
  assert.equal(text(tokens[0]!), "let");
  assert.equal(text(tokens[1]!), "x");
  assert.equal(text(tokens[2]!), "=");
  assert.equal(text(tokens[3]!), "12");
  assert.equal(text(tokens[4]!), ";");
});

test("line and block comments are skipped", () => {
  assert.deepEqual(kinds("// hello\n1 /* block */ 2"), ["int_lit", "int_lit", "eof"]);
});

test("block comments nest", () => {
  assert.deepEqual(kinds("/* a /* b */ c */ 1"), ["int_lit", "eof"]);
});

test("unterminated string reports E0003", () => {
  const { diagnostics } = lex('"abc');
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0]!.code, "E0003");
});

test("unterminated block comment reports E0002", () => {
  const { diagnostics } = lex("/* abc");
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0]!.code, "E0002");
});

test("unexpected character reports E0001", () => {
  const { diagnostics } = lex("@");
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0]!.code, "E0001");
});

test("unknown escape reports E0004", () => {
  const { diagnostics } = lex('"a\\q"');
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0]!.code, "E0004");
});

test("single & and | are rejected", () => {
  const { diagnostics } = lex("a & b | c");
  assert.deepEqual(diagnostics.map((d) => d.code), ["E0005", "E0005"]);
});

test("CRLF line endings are whitespace", () => {
  assert.deepEqual(kinds("let x = 1\r\nlet y = 2\r\n"), [
    "kw_let",
    "ident",
    "assign",
    "int_lit",
    "kw_let",
    "ident",
    "assign",
    "int_lit",
    "eof",
  ]);
});

test("diagnostic rendering includes the position and a caret", () => {
  const source = "let x = @;";
  const { diagnostics } = lex(source);
  const rendered = renderDiagnostic(source, diagnostics[0]!);
  assert.match(rendered, /1:9/);
  assert.match(rendered, /\^/);
});

test("indentation produces indent and dedent tokens", () => {
  const { tokens, diagnostics } = lex("fn f():\n  let x = 1\n  let y = 2\nlet z = 3\n");
  assert.equal(diagnostics.length, 0);
  const structural = tokens
    .filter((t) => t.kind === "indent" || t.kind === "dedent")
    .map((t) => t.kind);
  assert.deepEqual(structural, ["indent", "dedent"]);
});

test("def, elif and # comments", () => {
  const { tokens, diagnostics } = lex("def f():\n  # comment\n  return 1\n");
  assert.equal(diagnostics.length, 0);
  const actual = tokens.filter((t) => t.kind !== "newline").map((t) => t.kind);
  assert.deepEqual(actual, [
    "kw_fn",
    "ident",
    "lparen",
    "rparen",
    "colon",
    "indent",
    "kw_return",
    "int_lit",
    "dedent",
    "eof",
  ]);
});

test("interpolated strings are a single token", () => {
  const { tokens, diagnostics } = lex('"x = ${1 + 2}!"');
  assert.equal(diagnostics.length, 0);
  assert.ok(tokens.some((t) => t.kind === "interp_string"));
});

test("nested quotes inside an interpolation do not end the string", () => {
  const { tokens, diagnostics } = lex('"${f("a")}"');
  assert.equal(diagnostics.length, 0);
  const strings = tokens.filter((t) => t.kind === "interp_string");
  assert.equal(strings.length, 1);
});
