import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { parse } from "../parser/parser.ts";
import { check } from "../types/checker.ts";
import { compile } from "../compiler/compiler.ts";
import { disassemble } from "../compiler/chunk.ts";
import { runBytecode } from "../vm/vm.ts";
import { runProgram } from "../interp/interp.ts";
import { renderDiagnostic, type Diagnostic } from "../diagnostics.ts";
import { VelaRuntimeError } from "../runtime/errors.ts";
import { fuzz } from "../fuzz/harness.ts";
import { optimize } from "../optimizer/optimizer.ts";
import type { Program } from "../ast/ast.ts";

const [command, ...args] = process.argv.slice(2);

switch (command) {
  case "run": runFile(args, false); break;
  case "interpret": runFile(args, true); break;
  case "check": checkFile(args); break;
  case "disasm": disasmFile(args); break;
  case "repl": await repl(); break;
  case "fuzz": runFuzz(args); break;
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
  vela interpret <file>    execute with the reference interpreter
  vela check <file>        parse and type-check only
  vela disasm <file>       print the bytecode
  vela repl                interactive prompt
  vela fuzz [count] [seed]  run the differential fuzzer`);
}

interface SourceFile {
  readonly path: string;
  readonly source: string;
}

function readSource(args: readonly string[]): SourceFile | null {
  const path = args[0];
  if (path === undefined) {
    console.error("error: missing file path");
    return null;
  }
  try {
    return { path, source: readFileSync(path, "utf8") };
  } catch {
    console.error(`error: cannot read '${path}'`);
    return null;
  }
}

function reportDiagnostics(source: string, path: string, diagnostics: readonly Diagnostic[]): void {
  for (const diagnostic of diagnostics) console.error(renderDiagnostic(source, diagnostic, path));
}

function prepare(input: SourceFile): Program | null {
  const { program, diagnostics } = parse(input.source);
  if (diagnostics.length > 0) {
    reportDiagnostics(input.source, input.path, diagnostics);
    return null;
  }
  const checked = check(program);
  if (checked.diagnostics.length > 0) {
    reportDiagnostics(input.source, input.path, checked.diagnostics);
    return null;
  }
  return program;
}

function runFile(args: readonly string[], useInterpreter: boolean): void {
  const input = readSource(args);
  if (input === null) {
    process.exitCode = 1;
    return;
  }
  const program = prepare(input);
  if (program === null) {
    process.exitCode = 1;
    return;
  }
  try {
    if (useInterpreter) {
      for (const line of runProgram(program).output) console.log(line);
      return;
    }
    const compiled = compile(optimize(program));
    if (compiled.diagnostics.length > 0) {
      reportDiagnostics(input.source, input.path, compiled.diagnostics);
      process.exitCode = 1;
      return;
    }
    for (const line of runBytecode(compiled.main).output) console.log(line);
  } catch (error) {
    if (error instanceof VelaRuntimeError) {
      console.error(
        renderDiagnostic(
          input.source,
          { severity: "error", code: "R0001", message: error.message, span: error.span },
          input.path,
        ),
      );
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}

function checkFile(args: readonly string[]): void {
  const input = readSource(args);
  if (input === null) {
    process.exitCode = 1;
    return;
  }
  if (prepare(input) === null) {
    process.exitCode = 1;
    return;
  }
  console.log(`ok: ${input.path}`);
}

function disasmFile(args: readonly string[]): void {
  const input = readSource(args);
  if (input === null) {
    process.exitCode = 1;
    return;
  }
  const { program, diagnostics } = parse(input.source);
  if (diagnostics.length > 0) {
    reportDiagnostics(input.source, input.path, diagnostics);
    process.exitCode = 1;
    return;
  }
  const compiled = compile(optimize(program));
  if (compiled.diagnostics.length > 0) {
    reportDiagnostics(input.source, input.path, compiled.diagnostics);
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

async function repl(): Promise<void> {
  const rl = createInterface({ input: stdin, output: stdout });
  const definitions: string[] = [];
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
      reportDiagnostics(entry, "<repl>", parsedEntry.diagnostics);
      buffer = [];
      stdout.write("vela> ");
      continue;
    }
    buffer = [];

    const source = [...definitions, entry].join("\n");
    const program = prepare({ path: "<repl>", source });
    if (program !== null) {
      try {
        const compiled = compile(optimize(program));
        for (const outputLine of runBytecode(compiled.main).output) console.log(outputLine);
      } catch (error) {
        if (!(error instanceof VelaRuntimeError)) throw error;
        console.error(`runtime error: ${error.message}`);
      }
      // Keep declarations (except main) so the next entry can use them.
      const allDeclarations = parsedEntry.program.declarations.length > 0;
      const hasMain = parsedEntry.program.declarations.some(
        (decl) => decl.kind === "fn_decl" && decl.name.name === "main",
      );
      if (allDeclarations && !hasMain) definitions.push(entry);
    }
    stdout.write("vela> ");
  }
  rl.close();
}
