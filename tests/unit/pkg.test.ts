import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseManifest } from "../../src/pkg/manifest.ts";
import { findManifest, initPackage, lockPackage } from "../../src/pkg/manager.ts";
import { loadProgram } from "../../src/loader/loader.ts";
import { parse } from "../../src/parser/parser.ts";
import { check } from "../../src/types/checker.ts";
import { compile } from "../../src/compiler/compiler.ts";
import { runBytecode } from "../../src/vm/vm.ts";

test("manifest parsing", () => {
  const { manifest, diagnostics } = parseManifest(`
[package]
name = "app"
version = "1.2.3"

[dependencies]
math = { path = "../math" }
util = "../util"   # a comment
`);
  assert.equal(diagnostics.length, 0);
  assert.equal(manifest?.name, "app");
  assert.equal(manifest?.version, "1.2.3");
  assert.equal(manifest?.dependencies.get("math"), "../math");
  assert.equal(manifest?.dependencies.get("util"), "../util");
});

test("a manifest without a name is reported", () => {
  const { manifest, diagnostics } = parseManifest('[dependencies]\nmath = "../math"\n');
  assert.equal(manifest, null);
  assert.equal(diagnostics.length, 1);
});

test("dependency packages resolve imports", () => {
  const dir = mkdtempSync(join(tmpdir(), "vela-pkg-"));
  try {
    mkdirSync(join(dir, "math", "src"), { recursive: true });
    writeFileSync(join(dir, "math", "vela.toml"), '[package]\nname = "math"\nversion = "0.2.0"\n');
    writeFileSync(join(dir, "math", "src", "math.vela"), "fn double(x: int) -> int { return x * 2; }\n");
    mkdirSync(join(dir, "app"), { recursive: true });
    writeFileSync(join(dir, "app", "vela.toml"), '[package]\nname = "app"\n\n[dependencies]\nmath = "../math"\n');
    writeFileSync(join(dir, "app", "main.vela"), "import math;\nfn main() { print(double(21)); }\n");

    const loaded = loadProgram(join(dir, "app", "main.vela"));
    assert.equal(loaded.diagnostics.length, 0);
    const { program, diagnostics } = parse(loaded.source);
    assert.equal(diagnostics.length, 0);
    assert.equal(check(program).diagnostics.length, 0);
    assert.deepEqual([...runBytecode(compile(program).main).output], ["42"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("initPackage and lockPackage", () => {
  const dir = mkdtempSync(join(tmpdir(), "vela-pkg-"));
  try {
    mkdirSync(join(dir, "app"), { recursive: true });
    mkdirSync(join(dir, "dep"), { recursive: true });
    writeFileSync(join(dir, "dep", "vela.toml"), '[package]\nname = "dep"\nversion = "0.3.0"\n');

    const init = initPackage(join(dir, "app"));
    assert.match(init.message, /created/);

    writeFileSync(
      join(dir, "app", "vela.toml"),
      '[package]\nname = "app"\nversion = "1.0.0"\n\n[dependencies]\ndep = "../dep"\n',
    );
    const manifestPath = findManifest(join(dir, "app"));
    assert.ok(manifestPath !== null);

    const lock = lockPackage(manifestPath!);
    assert.equal(lock.locked, 1);
    assert.equal(lock.diagnostics.length, 0);
    const lockContent = JSON.parse(readFileSync(lock.path, "utf8")) as {
      dependencies: Record<string, { version: string }>;
    };
    assert.equal(lockContent.dependencies.dep?.version, "0.3.0");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
