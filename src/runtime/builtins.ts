import type { Span } from "../span.ts";
import { VelaRuntimeError } from "./errors.ts";
import {
  UNIT,
  floatVal,
  intVal,
  showValue,
  stringVal,
  typeNameOf,
  type Value,
} from "../interp/value.ts";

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
    default:
      throw new VelaRuntimeError(`unknown builtin '${name}'`, span);
  }
}
