import { parse } from "../parser/parser.ts";
import { check } from "../types/checker.ts";
import { runProgram } from "../interp/interp.ts";
import { compile } from "../compiler/compiler.ts";
import { runBytecode } from "../vm/vm.ts";
import { VelaRuntimeError } from "../runtime/errors.ts";
import { generateProgram } from "./generator.ts";

export interface FuzzFailure {
  readonly seed: number;
  readonly source: string;
  readonly interpreted: string;
  readonly executed: string;
}

/**
 * Runs one generated program through both backends and returns a failure
 * if they disagree (or if the generated program is not valid Vela).
 */
export function fuzzOne(seed: number): FuzzFailure | null {
  const source = generateProgram(seed);

  const { program, diagnostics } = parse(source);
  if (diagnostics.length > 0) {
    return { seed, source, interpreted: "", executed: `parse: ${diagnostics.map((d) => d.message).join("; ")}` };
  }

  const checkDiagnostics = check(program).diagnostics;
  if (checkDiagnostics.length > 0) {
    return { seed, source, interpreted: "", executed: `check: ${checkDiagnostics.map((d) => d.message).join("; ")}` };
  }

  const interpreted = outcome(() => runProgram(program).output.join("\n"));

  const compiled = compile(program);
  if (compiled.diagnostics.length > 0) {
    return {
      seed,
      source,
      interpreted,
      executed: `compile: ${compiled.diagnostics.map((d) => d.message).join("; ")}`,
    };
  }

  const executed = outcome(() => runBytecode(compiled.main).output.join("\n"));
  if (interpreted === executed) return null;
  return { seed, source, interpreted, executed };
}

function outcome(run: () => string): string {
  try {
    return run();
  } catch (error) {
    if (error instanceof VelaRuntimeError) return `ERROR: ${error.message}`;
    throw error;
  }
}

/** Runs `count` generated programs starting at `startSeed`. */
export function fuzz(count: number, startSeed = 1): FuzzFailure[] {
  const failures: FuzzFailure[] = [];
  for (let seed = startSeed; seed < startSeed + count; seed++) {
    const failure = fuzzOne(seed);
    if (failure !== null) failures.push(failure);
  }
  return failures;
}
