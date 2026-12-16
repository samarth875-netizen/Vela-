import { readSync } from "node:fs";
import type { Span } from "../span.ts";
import { VelaRuntimeError } from "./errors.ts";
import { MAX_ARRAY_LENGTH, MAX_STRING_LENGTH } from "./ops.ts";
import {
  UNIT,
  floatVal,
  intVal,
  showValue,
  stringVal,
  typeNameOf,
  type ArrayValue,
  type Value,
} from "../interp/value.ts";

/** Every standard library builtin, in one place. */
export const BUILTIN_NAMES: readonly string[] = [
  "print",
  "len",
  "str",
  "abs",
  "assert",
  "upper",
  "lower",
  "trim",
  "find",
  "split",
  "join",
  "substring",
  "push",
  "pop",
  "slice",
  "sort",
  "sqrt",
  "floor",
  "min",
  "max",
  "random",
  "seedRandom",
  "readLine",
  "readInt",
];

/** Deterministic RNG state for `random`, set by `seedRandom`. */
let randomState = 42;

/** Buffered stdin bytes for `readLine` / `readInt`. */
const stdinBuffer: number[] = [];
let stdinEof = false;

/** Blocking read of one line from stdin; null at end of input. */
function readStdinLine(): string | null {
  for (;;) {
    const newlineIndex = stdinBuffer.indexOf(10);
    if (newlineIndex !== -1) {
      const bytes = stdinBuffer.splice(0, newlineIndex + 1);
      return Buffer.from(bytes.slice(0, -1)).toString("utf8").replace(/\r$/, "");
    }
    if (stdinEof) {
      if (stdinBuffer.length === 0) return null;
      return Buffer.from(stdinBuffer.splice(0)).toString("utf8").replace(/\r$/, "");
    }
    const chunk = Buffer.alloc(256);
    let bytesRead = 0;
    try {
      bytesRead = readSync(0, chunk, 0, chunk.length, null);
    } catch {
      stdinEof = true;
      continue;
    }
    if (bytesRead === 0) {
      stdinEof = true;
      continue;
    }
    for (let i = 0; i < bytesRead; i++) stdinBuffer.push(chunk[i]!);
  }
}

/**
 * Standard library functions shared by the interpreter and the VM.
 * `output` collects lines written by `print`.
 */
export function callBuiltin(name: string, args: Value[], span: Span, output: string[]): Value {
  switch (name) {
    case "print":
      output.push(args.map(showValue).join(" "));
      return UNIT;
    case "len": {
      if (args.length !== 1) throw new VelaRuntimeError(`len expects 1 argument, got ${args.length}`, span);
      const arg = args[0]!;
      if (arg.kind === "array") return intVal(arg.elements.length);
      if (arg.kind === "string") return intVal(arg.value.length);
      throw new VelaRuntimeError(`len expects an array or string, got ${typeNameOf(arg)}`, span);
    }
    case "str": {
      if (args.length !== 1) throw new VelaRuntimeError(`str expects 1 argument, got ${args.length}`, span);
      return stringVal(showValue(args[0]!));
    }
    case "abs": {
      if (args.length !== 1) throw new VelaRuntimeError(`abs expects 1 argument, got ${args.length}`, span);
      const arg = args[0]!;
      if (arg.kind === "int") return intVal(Math.abs(arg.value));
      if (arg.kind === "float") return floatVal(Math.abs(arg.value));
      throw new VelaRuntimeError(`abs expects a number, got ${typeNameOf(arg)}`, span);
    }
    case "assert": {
      const condition = args[0];
      if (condition === undefined || condition.kind !== "bool") {
        throw new VelaRuntimeError("assert expects a bool", span);
      }
      if (!condition.value) {
        throw new VelaRuntimeError(args[1] === undefined ? "assertion failed" : showValue(args[1]), span);
      }
      return UNIT;
    }
    case "upper":
      return stringVal(expectString(args, 0, span).toUpperCase());
    case "lower":
      return stringVal(expectString(args, 0, span).toLowerCase());
    case "trim":
      return stringVal(expectString(args, 0, span).trim());
    case "find":
      return intVal(expectString(args, 0, span).indexOf(expectString(args, 1, span)));
    case "split":
      return {
        kind: "array",
        elements: expectString(args, 0, span).split(expectString(args, 1, span)).map(stringVal),
      };
    case "join": {
      const array = expectArray(args, 0, span);
      const separator = expectString(args, 1, span);
      const parts = array.elements.map((element, i) => {
        if (element.kind !== "string") {
          throw new VelaRuntimeError(`join expects an array of strings, element ${i} is ${typeNameOf(element)}`, span);
        }
        return element.value;
      });
      const joined = parts.join(separator);
      if (joined.length > MAX_STRING_LENGTH) throw new VelaRuntimeError("string too large", span);
      return stringVal(joined);
    }
    case "substring":
      return stringVal(expectString(args, 0, span).slice(expectInt(args, 1, span), expectInt(args, 2, span)));
    case "push": {
      const array = expectArray(args, 0, span);
      const value = args[1];
      if (value === undefined) throw new VelaRuntimeError("push expects 2 arguments", span);
      if (array.elements.length >= MAX_ARRAY_LENGTH) throw new VelaRuntimeError("array too large", span);
      array.elements.push(value);
      return UNIT;
    }
    case "pop": {
      const array = expectArray(args, 0, span);
      return array.elements.pop() ?? { kind: "nil" };
    }
    case "slice": {
      const array = expectArray(args, 0, span);
      return { kind: "array", elements: array.elements.slice(expectInt(args, 1, span), expectInt(args, 2, span)) };
    }
    case "sort": {
      const array = expectArray(args, 0, span);
      const elements = [...array.elements];
      elements.sort(compareValues);
      return { kind: "array", elements };
    }
    case "sqrt":
      return floatVal(Math.sqrt(expectNumber(args, 0, span)));
    case "floor":
      return intVal(Math.floor(expectNumber(args, 0, span)));
    case "min":
    case "max": {
      const a = args[0];
      const b = args[1];
      if (a === undefined || b === undefined || !isNumericValue(a) || !isNumericValue(b)) {
        throw new VelaRuntimeError(`${name} expects two numbers`, span);
      }
      const result = name === "min" ? Math.min(a.value, b.value) : Math.max(a.value, b.value);
      return a.kind === "int" && b.kind === "int" ? intVal(result) : floatVal(result);
    }
    case "random": {
      randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
      return floatVal(randomState / 4294967296);
    }
    case "seedRandom": {
      randomState = expectInt(args, 0, span) >>> 0;
      return UNIT;
    }
    case "readLine": {
      const line = readStdinLine();
      return line === null ? { kind: "nil" } : stringVal(line);
    }
    case "readInt": {
      const line = readStdinLine();
      if (line === null) return { kind: "nil" };
      const parsed = Number.parseInt(line.trim(), 10);
      return Number.isNaN(parsed) ? { kind: "nil" } : intVal(parsed);
    }
    default:
      throw new VelaRuntimeError(`unknown builtin '${name}'`, span);
  }
}

function isNumericValue(value: Value): value is { kind: "int" | "float"; value: number } {
  return value.kind === "int" || value.kind === "float";
}

function expectString(args: Value[], index: number, span: Span): string {
  const arg = args[index];
  if (arg === undefined || arg.kind !== "string") {
    throw new VelaRuntimeError(
      `argument ${index + 1} must be a string, got ${arg === undefined ? "nothing" : typeNameOf(arg)}`,
      span,
    );
  }
  return arg.value;
}

function expectInt(args: Value[], index: number, span: Span): number {
  const arg = args[index];
  if (arg === undefined || arg.kind !== "int") {
    throw new VelaRuntimeError(
      `argument ${index + 1} must be an int, got ${arg === undefined ? "nothing" : typeNameOf(arg)}`,
      span,
    );
  }
  return arg.value;
}

function expectArray(args: Value[], index: number, span: Span): ArrayValue {
  const arg = args[index];
  if (arg === undefined || arg.kind !== "array") {
    throw new VelaRuntimeError(
      `argument ${index + 1} must be an array, got ${arg === undefined ? "nothing" : typeNameOf(arg)}`,
      span,
    );
  }
  return arg;
}

function expectNumber(args: Value[], index: number, span: Span): number {
  const arg = args[index];
  if (arg === undefined || !isNumericValue(arg)) {
    throw new VelaRuntimeError(
      `argument ${index + 1} must be a number, got ${arg === undefined ? "nothing" : typeNameOf(arg)}`,
      span,
    );
  }
  return arg.value;
}

function compareValues(a: Value, b: Value): number {
  if (isNumericValue(a) && isNumericValue(b)) return a.value - b.value;
  if (a.kind === "string" && b.kind === "string") return a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
  throw new VelaRuntimeError(`cannot compare ${typeNameOf(a)} and ${typeNameOf(b)}`, { start: 0, end: 0 });
}
