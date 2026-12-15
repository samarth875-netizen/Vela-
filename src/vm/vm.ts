import type { BinaryOp, UnaryOp } from "../ast/ast.ts";
import type { Span } from "../span.ts";
import type { FunctionPrototype } from "../compiler/chunk.ts";
import { VelaRuntimeError } from "../runtime/errors.ts";
import { applyBinary, applyUnary } from "../runtime/ops.ts";
import {
  UNIT,
  arrayVal,
  intVal,
  showValue,
  structVal,
  typeNameOf,
  type Value,
} from "../interp/value.ts";

export interface VmRunResult {
  readonly output: readonly string[];
}

export function runBytecode(main: FunctionPrototype): VmRunResult {
  return new VM().run(main);
}

const OPCODE_TO_BINARY: Record<
  "ADD" | "SUB" | "MUL" | "DIV" | "MOD" | "EQ" | "NEQ" | "LT" | "LE" | "GT" | "GE",
  BinaryOp
> = {
  ADD: "add",
  SUB: "sub",
  MUL: "mul",
  DIV: "div",
  MOD: "mod",
  EQ: "eq",
  NEQ: "neq",
  LT: "lt",
  LE: "le",
  GT: "gt",
  GE: "ge",
};

class VM {
  private readonly stack: Value[] = [];
  private readonly globals = new Map<string, Value>();
  private readonly structs = new Map<string, readonly string[]>();
  private readonly output: string[] = [];

  constructor() {
    this.globals.set("print", { kind: "builtin", name: "print" });
    this.globals.set("len", { kind: "builtin", name: "len" });
  }

  run(main: FunctionPrototype): VmRunResult {
    this.execute(main);
    const entry = this.globals.get("main");
    if (entry !== undefined && entry.kind === "vm_fn") {
      this.callValue(entry, [], main.chunk.spans[0] ?? { start: 0, end: 0 });
    }
    return { output: this.output };
  }

  // -- execution loop -----------------------------------------------------

  private execute(prototype: FunctionPrototype, initialLocals: readonly Value[] = []): Value {
    const locals: Value[] = new Array<Value>(prototype.localCount).fill(UNIT);
    initialLocals.forEach((value, i) => {
      if (i < locals.length) locals[i] = value;
    });
    const code = prototype.chunk.code;
    const spans = prototype.chunk.spans;
    let ip = 0;

    while (ip < code.length) {
      const instruction = code[ip]!;
      const span: Span = spans[ip] ?? { start: 0, end: 0 };
      ip += 1;

      switch (instruction.op) {
        case "CONST": {
          const constant = prototype.chunk.constants[instruction.index];
          if (constant === undefined || constant.kind !== "value") {
            throw new VelaRuntimeError("internal error: bad constant", span);
          }
          this.stack.push(constant.value);
          break;
        }
        case "UNIT":
          this.stack.push(UNIT);
          break;
        case "POP":
          this.pop(span);
          break;
        case "GET_LOCAL": {
          const value = locals[instruction.slot];
          if (value === undefined) throw new VelaRuntimeError("internal error: bad local slot", span);
          this.stack.push(value);
          break;
        }
        case "SET_LOCAL": {
          const value = this.pop(span);
          locals[instruction.slot] = value;
          this.stack.push(value);
          break;
        }
        case "DEFINE_LOCAL":
          locals[instruction.slot] = this.pop(span);
          break;
        case "GET_GLOBAL": {
          const value = this.globals.get(instruction.name);
          if (value === undefined) {
            throw new VelaRuntimeError(`undefined variable '${instruction.name}'`, span);
          }
          this.stack.push(value);
          break;
        }
        case "SET_GLOBAL": {
          const value = this.pop(span);
          this.globals.set(instruction.name, value);
          this.stack.push(value);
          break;
        }
        case "DEFINE_GLOBAL":
          this.globals.set(instruction.name, this.pop(span));
          break;
        case "GET_FIELD": {
          const object = this.pop(span);
          if (object.kind !== "struct") {
            throw new VelaRuntimeError(`cannot access field on ${typeNameOf(object)}`, span);
          }
          const field = object.fields.get(instruction.name);
          if (field === undefined) {
            throw new VelaRuntimeError(`struct '${object.typeName}' has no field '${instruction.name}'`, span);
          }
          this.stack.push(field);
          break;
        }
        case "SET_FIELD": {
          const value = this.pop(span);
          const object = this.pop(span);
          if (object.kind !== "struct") {
            throw new VelaRuntimeError(`cannot access field on ${typeNameOf(object)}`, span);
          }
          if (!object.fields.has(instruction.name)) {
            throw new VelaRuntimeError(`struct '${object.typeName}' has no field '${instruction.name}'`, span);
          }
          object.fields.set(instruction.name, value);
          this.stack.push(value);
          break;
        }
        case "GET_INDEX": {
          const index = this.pop(span);
          const object = this.pop(span);
          this.stack.push(this.indexValue(object, index, span));
          break;
        }
        case "SET_INDEX": {
          const value = this.pop(span);
          const index = this.pop(span);
          const object = this.pop(span);
          if (object.kind !== "array") {
            throw new VelaRuntimeError(`cannot index ${typeNameOf(object)}`, span);
          }
          if (index.kind !== "int") {
            throw new VelaRuntimeError(`array index must be int, got ${typeNameOf(index)}`, span);
          }
          if (index.value < 0 || index.value >= object.elements.length) {
            throw new VelaRuntimeError(
              `index ${index.value} out of bounds for array of length ${object.elements.length}`,
              span,
            );
          }
          object.elements[index.value] = value;
          this.stack.push(value);
          break;
        }
        case "ADD":
        case "SUB":
        case "MUL":
        case "DIV":
        case "MOD":
        case "EQ":
        case "NEQ":
        case "LT":
        case "LE":
        case "GT":
        case "GE": {
          const right = this.pop(span);
          const left = this.pop(span);
          this.stack.push(applyBinary(OPCODE_TO_BINARY[instruction.op], left, right, span));
          break;
        }
        case "NEG":
        case "NOT": {
          const op: UnaryOp = instruction.op === "NEG" ? "neg" : "not";
          this.stack.push(applyUnary(op, this.pop(span), span));
          break;
        }
        case "JUMP":
          ip = instruction.target;
          break;
        case "JUMP_IF_FALSE":
        case "JUMP_IF_TRUE": {
          const top = this.stack[this.stack.length - 1];
          if (top === undefined || top.kind !== "bool") {
            throw new VelaRuntimeError(`expected a bool, got ${top === undefined ? "nothing" : typeNameOf(top)}`, span);
          }
          const jump = instruction.op === "JUMP_IF_FALSE" ? !top.value : top.value;
          if (jump) ip = instruction.target;
          break;
        }
        case "LOOP":
          ip = instruction.target;
          break;
        case "CALL": {
          const args = this.stack.splice(this.stack.length - instruction.argc, instruction.argc);
          const callee = this.pop(span);
          this.stack.push(this.callValue(callee, args, span));
          break;
        }
        case "RETURN":
          return this.pop(span);
        case "BUILD_ARRAY": {
          const elements = this.stack.splice(this.stack.length - instruction.count, instruction.count);
          this.stack.push(arrayVal(elements));
          break;
        }
        case "DEFINE_STRUCT":
          this.structs.set(instruction.name, instruction.fields);
          break;
        case "BUILD_STRUCT": {
          const declared = this.structs.get(instruction.name);
          if (declared === undefined) {
            throw new VelaRuntimeError(`unknown struct type '${instruction.name}'`, span);
          }
          if (new Set(instruction.fields).size !== instruction.fields.length) {
            throw new VelaRuntimeError(`duplicate field in '${instruction.name}' literal`, span);
          }
          const values = this.stack.splice(this.stack.length - instruction.fields.length, instruction.fields.length);
          const fields = new Map<string, Value>();
          instruction.fields.forEach((name, i) => fields.set(name, values[i]!));
          for (const name of instruction.fields) {
            if (!declared.includes(name)) {
              throw new VelaRuntimeError(`struct '${instruction.name}' has no field '${name}'`, span);
            }
          }
          for (const name of declared) {
            if (!fields.has(name)) {
              throw new VelaRuntimeError(`missing field '${name}' in '${instruction.name}' literal`, span);
            }
          }
          this.stack.push(structVal(instruction.name, fields));
          break;
        }
        case "CLOSURE": {
          const constant = prototype.chunk.constants[instruction.protoIndex];
          if (constant === undefined || constant.kind !== "proto") {
            throw new VelaRuntimeError("internal error: bad function constant", span);
          }
          this.stack.push({ kind: "vm_fn", name: constant.proto.name, prototype: constant.proto });
          break;
        }
      }
    }
    return UNIT;
  }

  // -- calls ----------------------------------------------------------------

  private callValue(callee: Value, args: Value[], span: Span): Value {
    if (callee.kind === "builtin") return this.callBuiltin(callee.name, args, span);
    if (callee.kind === "vm_fn") {
      const prototype = callee.prototype;
      if (args.length !== prototype.arity) {
        throw new VelaRuntimeError(
          `function '${callee.name}' expects ${prototype.arity} argument(s), got ${args.length}`,
          span,
        );
      }
      return this.execute(prototype, args);
    }
    throw new VelaRuntimeError(`cannot call a value of type ${typeNameOf(callee)}`, span);
  }

  private callBuiltin(name: string, args: Value[], span: Span): Value {
    switch (name) {
      case "print":
        this.output.push(args.map(showValue).join(" "));
        return UNIT;
      case "len": {
        if (args.length !== 1) throw new VelaRuntimeError(`len expects 1 argument, got ${args.length}`, span);
        const arg = args[0]!;
        if (arg.kind === "array") return intVal(arg.elements.length);
        if (arg.kind === "string") return intVal(arg.value.length);
        throw new VelaRuntimeError(`len expects an array or string, got ${typeNameOf(arg)}`, span);
      }
      default:
        throw new VelaRuntimeError(`unknown builtin '${name}'`, span);
    }
  }

  // -- helpers --------------------------------------------------------------

  private indexValue(object: Value, index: Value, span: Span): Value {
    if (object.kind !== "array") throw new VelaRuntimeError(`cannot index ${typeNameOf(object)}`, span);
    if (index.kind !== "int") throw new VelaRuntimeError(`array index must be int, got ${typeNameOf(index)}`, span);
    if (index.value < 0 || index.value >= object.elements.length) {
      throw new VelaRuntimeError(
        `index ${index.value} out of bounds for array of length ${object.elements.length}`,
        span,
      );
    }
    return object.elements[index.value]!;
  }

  private pop(span: Span): Value {
    const value = this.stack.pop();
    if (value === undefined) throw new VelaRuntimeError("internal error: stack underflow", span);
    return value;
  }
}
