import { test } from "node:test";
import assert from "node:assert/strict";
import { generateDocs } from "../../src/docs/generator.ts";

const source = `
/// Adds two numbers.
/// Handles ints.
fn add(a: int, b: int) -> int { return a + b; }

/// A point in 2D.
struct Point {
  x: int;
  y: int;
}

# A color.
enum Color { Red; Green; }

fn undocumented() -> int { return 0; }
`;

test("generates markdown from doc comments", () => {
  const markdown = generateDocs(source);
  assert.match(markdown, /# Vela API/);
  assert.match(markdown, /### fn add\(a: int, b: int\) -> int/);
  assert.match(markdown, /Adds two numbers\.\nHandles ints\./);
  assert.match(markdown, /### struct Point/);
  assert.match(markdown, /A point in 2D\./);
  assert.match(markdown, /### enum Color/);
  assert.match(markdown, /### fn undocumented\(\) -> int/);
});

test("a blank line breaks the doc association", () => {
  const markdown = generateDocs("/// Not attached.\n\nfn f() -> int { return 0; }\n");
  assert.match(markdown, /### fn f\(\) -> int/);
  assert.doesNotMatch(markdown, /Not attached/);
});

test("inline comments are not documentation", () => {
  const markdown = generateDocs(
    "fn f() -> int { return 0; } // trailing\n/// Doc for g.\nfn g() -> int { return 1; }\n",
  );
  assert.doesNotMatch(markdown, /trailing/);
  assert.match(markdown, /Doc for g/);
});

test("block doc comments are cleaned", () => {
  const markdown = generateDocs("/**\n * Computes things.\n */\nfn compute() -> int { return 1; }\n");
  assert.match(markdown, /Computes things\./);
});
