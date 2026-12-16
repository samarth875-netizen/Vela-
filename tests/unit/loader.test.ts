import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProgram, mapDiagnostic } from "../../src/loader/loader.ts";
import { parse } from "../../src/parser/parser.ts";
import { check } from "../../src/types/checker.ts";
import { compile } from "../../src/compiler/compiler.ts";
import { runBytecode } from "../../src/vm/vm.ts";

function withTempDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "vela-loader-"));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
}

test("imports are inlined and the program runs", () => {
  const dir = withTempDir({
    "main.vela": 'import "math.vela";\nfn main() { print(double(21)); }\n',
    "math.vela": "fn double(x: int) -> int { return x * 2; }\n",
  });
  try {
    const loaded = loadProgram(join(dir, "main.vela"));
    assert.equal(loaded.diagnostics.length, 0);
    assert.match(loaded.source, /fn double/);

    const { program, diagnostics } = parse(loaded.source);
    assert.equal(diagnostics.length, 0);
    assert.equal(check(program).diagnostics.length, 0);
    const compiled = compile(program);
    assert.deepEqual([...runBytecode(compiled.main).output], ["42"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bare module names resolve to .vela files", () => {
  const dir = withTempDir({
    "main.vela": "import math;\nfn main() { print(double(2)); }\n",
    "math.vela": "fn double(x: int) -> int { return x * 2; }\n",
  });
  try {
    const loaded = loadProgram(join(dir, "main.vela"));
    assert.equal(loaded.diagnostics.length, 0);
    assert.match(loaded.source, /fn double/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a file imported twice is inlined once", () => {
  const dir = withTempDir({
    "main.vela": 'import "a.vela";\nimport "a.vela";\nfn main() { print(1); }\n',
    "a.vela": "fn one() -> int { return 1; }\n",
  });
  try {
    const loaded = loadProgram(join(dir, "main.vela"));
    assert.equal(loaded.diagnostics.length, 0);
    const occurrences = loaded.source.split("fn one").length - 1;
    assert.equal(occurrences, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("missing modules are reported", () => {
  const dir = withTempDir({ "main.vela": 'import "nope.vela";\n' });
  try {
    const loaded = loadProgram(join(dir, "main.vela"));
    assert.equal(loaded.diagnostics.length, 1);
    assert.match(loaded.diagnostics[0]!.message, /cannot find module/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("import cycles are reported", () => {
  const dir = withTempDir({
    "a.vela": 'import "b.vela";\n',
    "b.vela": 'import "a.vela";\n',
  });
  try {
    const loaded = loadProgram(join(dir, "a.vela"));
    assert.equal(loaded.diagnostics.length, 1);
    assert.match(loaded.diagnostics[0]!.message, /cycle/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("diagnostics map back to the original file", () => {
  const dir = withTempDir({
    "main.vela": 'import "broken.vela";\nfn main() { }\n',
    "broken.vela": "fn broken( {\n",
  });
  try {
    const loaded = loadProgram(join(dir, "main.vela"));
    const { diagnostics } = parse(loaded.source);
    assert.ok(diagnostics.length > 0);
    const mapped = mapDiagnostic(loaded, diagnostics[0]!);
    assert.ok(mapped.path.endsWith("broken.vela"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
