import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "../parser/parser.ts";
import { check, createCheckerSession, type CheckerSession } from "../types/checker.ts";
import { compile } from "../compiler/compiler.ts";
import { disassemble } from "../compiler/chunk.ts";
import { runBytecode, runBytecodeTests, createVmSession, type VmSession } from "../vm/vm.ts";
import { runProgram } from "../interp/interp.ts";
import { renderDiagnostic, type Diagnostic } from "../diagnostics.ts";
import { VelaRuntimeError } from "../runtime/errors.ts";
import { fuzz } from "../fuzz/harness.ts";
import { optimize } from "../optimizer/optimizer.ts";
import { loadProgram, mapDiagnostic, type LoadedProgram } from "../loader/loader.ts";
import { findManifest, initPackage, lockPackage, readManifest, MANIFEST_FILE } from "../pkg/manager.ts";
import { startServer } from "../lsp/server.ts";
import { format } from "../formatter/formatter.ts";
import { generateDocs } from "../docs/generator.ts";
import type { Program } from "../ast/ast.ts";

const [command, ...args] = process.argv.slice(2);

switch (command) {
  case "run": runFile(args, false); break;
  case "interpret": runFile(args, true); break;
  case "check": checkFile(args); break;
  case "test": testFile(args); break;
  case "disasm": disasmFile(args); break;
  case "repl": await repl(); break;
  case "fuzz": runFuzz(args); break;
  case "pkg": runPkg(args); break;
  case "lsp": startServer(); break;
  case "fmt": fmtFile(args); break;
  case "doc": docFile(args); break;
  case undefined: usage(); break;
  default:
    console.error(`unknown command '${command}'`);
    usage();
    process.exitCode = 1;
}

function usage(): void {
  console.log(`Vela - a statically typed language with an interpreter and a bytecode VM

usage:
  vela run <file>          compile and execute with the VM
  vela run --profile <file>  like run, but print opcode counts
  vela interpret <file>    execute with the reference interpreter
  vela check <file>        parse and type-check only
  vela test <file>         run the in-language test blocks
  vela disasm <file>       print the bytecode
  vela repl                interactive prompt
  vela fuzz [count] [seed]  run the differential fuzzer
  vela pkg <init|lock|list> manage the package manifest and lockfile
  vela lsp                 start the language server on stdio
  vela fmt <file>          format source (--write to edit in place, --check to test)
  vela doc <file>          generate Markdown docs from doc comments (--out <file>)

imports:
  import "utils.vela";     inline a file relative to the current one
  import math;             inline math.vela next to the file (or in lib/)`);
}

interface LoadedInput {
  readonly loaded: LoadedProgram;
  readonly program: Program;
}

function loadInput(args: readonly string[]): LoadedInput | null {
  const path = args[0];
  if (path === undefined) {
    console.error("error: missing file path");
    return null;
  }
  const loaded = loadProgram(path);
  if (loaded.diagnostics.length > 0) {
    reportMapped(loaded, loaded.diagnostics);
    return null;
  }
  const { program, diagnostics } = parse(loaded.source);
  if (diagnostics.length > 0) {
    reportMapped(loaded, diagnostics);
    return null;
  }
  const checked = check(program);
  if (checked.diagnostics.length > 0) {
    reportMapped(loaded, checked.diagnostics);
    return null;
  }
  return { loaded, program };
}

function reportMapped(loaded: LoadedProgram, diagnostics: readonly Diagnostic[]): void {
  for (const diagnostic of diagnostics) {
    const mapped = mapDiagnostic(loaded, diagnostic);
    console.error(renderDiagnostic(mapped.source, mapped.diagnostic, mapped.path));
  }
}

function runFile(args: readonly string[], useInterpreter: boolean): void {
  const profile = args.includes("--profile");
  const input = loadInput(args.filter((arg) => arg !== "--profile"));
  if (input === null) {
    process.exitCode = 1;
    return;
  }
  try {
    if (useInterpreter) {
      for (const line of runProgram(input.program).output) console.log(line);
      return;
    }
    const compiled = compile(optimize(input.program));
    if (compiled.diagnostics.length > 0) {
      reportMapped(input.loaded, compiled.diagnostics);
      process.exitCode = 1;
      return;
    }
    const result = runBytecode(compiled.main, { profile });
    for (const line of result.output) console.log(line);
    if (result.profile !== undefined) {
      console.log("\nopcode        count");
      const rows = [...result.profile].sort((a, b) => b[1] - a[1]).slice(0, 15);
      for (const [op, count] of rows) console.log(`${op.padEnd(14)}${count}`);
    }
  } catch (error) {
    if (!(error instanceof VelaRuntimeError)) throw error;
    const mapped = mapDiagnostic(input.loaded, {
      severity: "error",
      code: "R0001",
      message: error.message,
      span: error.span,
    });
    console.error(renderDiagnostic(mapped.source, mapped.diagnostic, mapped.path));
    for (const frame of error.trace) console.error(`  in fn ${frame}`);
    process.exitCode = 1;
  }
}

function checkFile(args: readonly string[]): void {
  const input = loadInput(args);
  if (input === null) {
    process.exitCode = 1;
    return;
  }
  console.log(`ok: ${input.loaded.entryPath}`);
}

function testFile(args: readonly string[]): void {
  const input = loadInput(args);
  if (input === null) {
    process.exitCode = 1;
    return;
  }
  const compiled = compile(optimize(input.program));
  if (compiled.diagnostics.length > 0) {
    reportMapped(input.loaded, compiled.diagnostics);
    process.exitCode = 1;
    return;
  }
  const run = runBytecodeTests(compiled.main);
  for (const line of run.output) console.log(line);
  let failed = 0;
  for (const result of run.results) {
    if (result.passed) {
      console.log(`ok   ${result.name}`);
    } else {
      failed += 1;
      console.log(`FAIL ${result.name}: ${result.message ?? "failed"}`);
    }
  }
  console.log(`\n${run.results.length - failed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

function disasmFile(args: readonly string[]): void {
  const input = loadInput(args);
  if (input === null) {
    process.exitCode = 1;
    return;
  }
  const compiled = compile(optimize(input.program));
  if (compiled.diagnostics.length > 0) {
    reportMapped(input.loaded, compiled.diagnostics);
    process.exitCode = 1;
    return;
  }
  console.log(disassemble(compiled.main));
}

function runFuzz(args: readonly string[]): void {
  const count = Number(args[0] ?? "500");
  const seed = Number(args[1] ?? "1");
  const failures = fuzz(count, seed);
  if (failures.length === 0) {
    console.log(`ok: ${count} generated programs agree (seeds ${seed}..${seed + count - 1})`);
    return;
  }
  console.error(`${failures.length} failure(s)`);
  for (const failure of failures.slice(0, 3)) {
    console.error(`\n--- seed ${failure.seed} ---\n${failure.source}`);
    console.error(`--- interp ---\n${failure.interpreted}`);
    console.error(`--- vm ---\n${failure.executed}`);
  }
  process.exitCode = 1;
}

function docFile(args: readonly string[]): void {
  const outIndex = args.indexOf("--out");
  const outPath = outIndex === -1 ? undefined : args[outIndex + 1];
  const path = args.find(
    (arg, index) => !arg.startsWith("--") && (outIndex === -1 || index !== outIndex + 1),
  );
  if (path === undefined) {
    console.error("error: missing file path");
    process.exitCode = 1;
    return;
  }
  const markdown = generateDocs(readFileSync(path, "utf8"), { title: path });
  if (outPath !== undefined) {
    writeFileSync(outPath, markdown);
    console.log(`wrote ${outPath}`);
  } else {
    process.stdout.write(markdown);
  }
}

function fmtFile(args: readonly string[]): void {
  const write = args.includes("--write");
  const checkOnly = args.includes("--check");
  const path = args.find((arg) => !arg.startsWith("--"));
  if (path === undefined) {
    console.error("error: missing file path");
    process.exitCode = 1;
    return;
  }
  const source = readFileSync(path, "utf8");
  const result = format(source);
  if (checkOnly) {
    if (result.changed) {
      console.error(`would reformat ${path}`);
      process.exitCode = 1;
    } else {
      console.log(`ok: ${path}`);
    }
    return;
  }
  if (write) {
    if (result.changed) writeFileSync(path, result.text);
    console.log(`${result.changed ? "formatted" : "unchanged"}: ${path}`);
    return;
  }
  process.stdout.write(result.text);
}

function runPkg(args: readonly string[]): void {
  const [subcommand] = args;
  switch (subcommand) {
    case "init": {
      const result = initPackage(process.cwd());
      console.log(`${result.message}: ${result.path}`);
      return;
    }
    case "lock": {
      const manifestPath = findManifest(process.cwd());
      if (manifestPath === null) {
        console.error(`error: no ${MANIFEST_FILE} found`);
        process.exitCode = 1;
        return;
      }
      const result = lockPackage(manifestPath);
      for (const diagnostic of result.diagnostics) {
        console.error(`${diagnostic.severity}[${diagnostic.code}]: ${diagnostic.message}`);
      }
      console.log(`locked ${result.locked} dependenc${result.locked === 1 ? "y" : "ies"} -> ${result.path}`);
      if (result.diagnostics.length > 0) process.exitCode = 1;
      return;
    }
    case "list": {
      const manifestPath = findManifest(process.cwd());
      if (manifestPath === null) {
        console.error(`error: no ${MANIFEST_FILE} found`);
        process.exitCode = 1;
        return;
      }
      const { manifest, diagnostics } = readManifest(manifestPath);
      for (const diagnostic of diagnostics) console.error(`${diagnostic.severity}[${diagnostic.code}]: ${diagnostic.message}`);
      if (manifest === null) {
        process.exitCode = 1;
        return;
      }
      console.log(`${manifest.name} ${manifest.version}`);
      for (const [name, path] of manifest.dependencies) console.log(`  ${name} -> ${path}`);
      return;
    }
    default:
      console.error("usage: vela pkg <init|lock|list>");
      process.exitCode = 1;
  }
}

async function repl(): Promise<void> {
  const rl = createInterface({ input: stdin, output: stdout });
  const checkerSession = createCheckerSession();
  const vmSession = createVmSession();
  let buffer: string[] = [];

  stdout.write("vela> ");
  for await (const line of rl) {
    if (line.trim() === ":quit" || line.trim() === ":q") break;
    buffer.push(line);
    const entry = buffer.join("\n");

    const parsedEntry = parse(entry);
    if (parsedEntry.diagnostics.length > 0) {
      // Errors pointing at the end of the input mean the entry is unfinished.
      if (parsedEntry.diagnostics.some((d) => d.span.start >= entry.length)) {
        stdout.write("...> ");
        continue;
      }
      buffer = [];
      // Not a declaration: echo it as an expression if possible, otherwise
      // run it as statements inside a function.
      const trimmed = entry.trim().replace(/;$/, "");
      const echoSource = `fn __repl() {\nprint(${trimmed});\n}`;
      const echoed = parse(echoSource);
      const wrappedSource = echoed.diagnostics.length === 0 ? echoSource : `fn __repl() {\n${entry}\n}`;
      const wrapped = echoed.diagnostics.length === 0 ? echoed : parse(wrappedSource);
      if (wrapped.diagnostics.length === 0) {
        checkerSession.forget(["__repl"]);
        executeEntry(wrapped.program, wrappedSource, "__repl", checkerSession, vmSession);
      } else {
        for (const diagnostic of parsedEntry.diagnostics) {
          console.error(renderDiagnostic(entry, diagnostic, "<repl>"));
        }
      }
      stdout.write("vela> ");
      continue;
    }
    buffer = [];

    checkerSession.forget(topLevelNames(parsedEntry.program));
    const hasMain = parsedEntry.program.declarations.some(
      (decl) => decl.kind === "fn_decl" && decl.name.name === "main",
    );
    executeEntry(parsedEntry.program, entry, hasMain ? "main" : null, checkerSession, vmSession);
    stdout.write("vela> ");
  }
  rl.close();
}

/** Checks, compiles and runs one REPL entry against the persistent sessions. */
function executeEntry(
  program: Program,
  source: string,
  callTarget: string | null,
  checkerSession: CheckerSession,
  vmSession: VmSession,
): void {
  const checked = checkerSession.check(program);
  if (checked.diagnostics.length > 0) {
    for (const diagnostic of checked.diagnostics) {
      console.error(renderDiagnostic(source, diagnostic, "<repl>"));
    }
    return;
  }
  const compiled = compile(optimize(program));
  try {
    for (const outputLine of vmSession.runEntry(compiled.main, callTarget)) console.log(outputLine);
  } catch (error) {
    if (!(error instanceof VelaRuntimeError)) throw error;
    console.error(`runtime error: ${error.message}`);
  }
}

/** Names bound at the top level of an entry, which the REPL may rebind. */
function topLevelNames(program: Program): string[] {
  const names: string[] = [];
  for (const decl of program.declarations) {
    if (decl.kind === "fn_decl" || decl.kind === "let_decl") names.push(decl.name.name);
  }
  return names;
}
