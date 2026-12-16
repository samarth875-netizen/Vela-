import type { BinaryOp, UnaryOp } from "../ast/ast.ts";
import type { Span } from "../span.ts";
import type { FunctionPrototype } from "../compiler/chunk.ts";
import { VelaRuntimeError, VelaThrown, MAX_CALL_DEPTH } from "../runtime/errors.ts";
import { applyBinary, applyUnary } from "../runtime/ops.ts";
import { callBuiltin, BUILTIN_NAMES } from "../runtime/builtins.ts";
import {
  UNIT,
  arrayVal,
  boolVal,
  intVal,
  showValue,
  structVal,
  typeNameOf,
  type ArrayValue,
  type StructValue,
  type UpvalueCell,
  type Value,
  type VmFunctionValue,
} from "../interp/value.ts";

import type { TestResult, TestRun } from "../runtime/testing.ts";

export interface VmRunResult {
  readonly output: readonly string[];
  readonly gc: {
    readonly collections: number;
    readonly collected: number;
  };
  /** Opcode execution counts, when `profile` was enabled. */
  readonly profile?: ReadonlyMap<string, number>;
}

export interface VmOptions {
  /** Instruction budget; guards against runaway programs in tests. */
  readonly maxSteps?: number;
  /** Count executed opcodes and return them in the run result. */
  readonly profile?: boolean;
}

export function runBytecode(main: FunctionPrototype, options: VmOptions = {}): VmRunResult {
  return new VM(options.maxSteps ?? null, options.profile ?? false).run(main);
}

/** Executes only the registered `test` blocks, after the main chunk. */
export function runBytecodeTests(main: FunctionPrototype, options: VmOptions = {}): TestRun {
  return new VM(options.maxSteps ?? null, options.profile ?? false).runTests(main);
}

export interface VmSession {
  runEntry(main: FunctionPrototype, callTarget: string | null): readonly string[];
}

/** A VM that keeps its globals across chunks (used by the REPL). */
export function createVmSession(options: VmOptions = {}): VmSession {
  const vm = new VM(options.maxSteps ?? null, options.profile ?? false);
  return { runEntry: (main, callTarget) => vm.runEntry(main, callTarget) };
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

/** Allocations between collections. */
const GC_THRESHOLD = 256;

/** Objects owned by the VM heap and subject to collection. */
type HeapObject = ArrayValue | StructValue | VmFunctionValue | UpvalueCell;

interface Frame {
  locals: (UpvalueCell | undefined)[];
  upvalues: readonly UpvalueCell[];
  readonly handlers: Handler[];
}

/** An active `try` block: where to resume and the stack height to restore. */
interface Handler {
  readonly target: number;
  readonly stackHeight: number;
}

class VM {
  private readonly stack: Value[] = [];
  private readonly globals = new Map<string, Value>();
  private readonly structs = new Map<string, readonly string[]>();
  private readonly methods = new Map<string, Map<string, Value>>();
  private readonly tests: { globalName: string; displayName: string }[] = [];
  private readonly output: string[] = [];
  private readonly frames: Frame[] = [];
  private readonly heap = new Set<HeapObject>();
  private allocationsSinceGc = 0;
  private collections = 0;
  private collected = 0;

  private readonly maxSteps: number | null;
  private steps = 0;
  private readonly profileCounts: Map<string, number> | null;

  constructor(maxSteps: number | null = null, profile = false) {
    this.maxSteps = maxSteps;
    this.profileCounts = profile ? new Map<string, number>() : null;
    for (const name of BUILTIN_NAMES) {
      this.globals.set(name, { kind: "builtin", name });
    }
  }

  run(main: FunctionPrototype): VmRunResult {
    try {
      this.execute(main);
      const entry = this.globals.get("main");
      if (entry !== undefined && entry.kind === "vm_fn") {
        this.callValue(entry, [], main.chunk.spans[0] ?? { start: 0, end: 0 });
      }
    } catch (error) {
      if (error instanceof VelaThrown) {
        throw new VelaRuntimeError(`uncaught error: ${showValue(error.value)}`, error.span);
      }
      throw error;
    }
    return {
      output: this.output,
      gc: { collections: this.collections, collected: this.collected },
      profile: this.profileCounts ?? undefined,
    };
  }

  /** Runs one chunk, optionally calling a global function by name; returns the new output lines. */
  runEntry(main: FunctionPrototype, callTarget: string | null): readonly string[] {
    const before = this.output.length;
    try {
      this.execute(main);
      if (callTarget !== null) {
        const entry = this.globals.get(callTarget);
        if (entry !== undefined && entry.kind === "vm_fn") {
          this.callValue(entry, [], main.chunk.spans[0] ?? { start: 0, end: 0 });
        }
      }
    } catch (error) {
      if (error instanceof VelaThrown) {
        throw new VelaRuntimeError(`uncaught error: ${showValue(error.value)}`, error.span);
      }
      throw error;
    }
    return this.output.slice(before);
  }

  runTests(main: FunctionPrototype): TestRun {
    const results: TestResult[] = [];
    this.execute(main);
    for (const test of this.tests) {
      const fn = this.globals.get(test.globalName);
      try {
        if (fn !== undefined) this.callValue(fn, [], main.chunk.spans[0] ?? { start: 0, end: 0 });
        results.push({ name: test.displayName, passed: true });
      } catch (error) {
        if (error instanceof VelaRuntimeError) {
          results.push({ name: test.displayName, passed: false, message: error.message });
        } else if (error instanceof VelaThrown) {
          results.push({ name: test.displayName, passed: false, message: `uncaught error: ${showValue(error.value)}` });
        } else {
          throw error;
        }
      }
    }
    return { results, output: this.output };
  }

  // -- execution loop -----------------------------------------------------

  private execute(
    prototype: FunctionPrototype,
    initialLocals: readonly Value[] = [],
    initialUpvalues: readonly UpvalueCell[] = [],
  ): Value {
    let activePrototype = prototype;
    let locals = this.createLocals(activePrototype, initialLocals);
    let upvalues = initialUpvalues;
    const frame: Frame = { locals, upvalues, handlers: [] };
    this.frames.push(frame);
    let code = activePrototype.chunk.code;
    let spans = activePrototype.chunk.spans;
    let ip = 0;

    try {
      while (ip < code.length) {
        if (this.allocationsSinceGc >= GC_THRESHOLD) this.collect();
        this.steps += 1;
        if (this.maxSteps !== null && this.steps > this.maxSteps) {
          throw new VelaRuntimeError("step limit exceeded", spans[ip] ?? { start: 0, end: 0 });
        }
        const instruction = code[ip]!;
        if (this.profileCounts !== null) {
          this.profileCounts.set(instruction.op, (this.profileCounts.get(instruction.op) ?? 0) + 1);
        }
      const span: Span = spans[ip] ?? { start: 0, end: 0 };
      ip += 1;

      switch (instruction.op) {
        case "CONST": {
          const constant = activePrototype.chunk.constants[instruction.index];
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
          const cell = locals[instruction.slot];
          if (cell === undefined) throw new VelaRuntimeError("internal error: bad local slot", span);
          this.stack.push(cell.value);
          break;
        }
        case "SET_LOCAL": {
          const value = this.pop(span);
          const cell = locals[instruction.slot];
          if (cell === undefined) throw new VelaRuntimeError("internal error: bad local slot", span);
          cell.value = value;
          this.stack.push(value);
          break;
        }
        case "DEFINE_LOCAL": {
          const value = this.pop(span);
          let cell = locals[instruction.slot];
          if (cell === undefined) {
            cell = { value: UNIT };
            this.track(cell);
          }
          cell.value = value;
          locals[instruction.slot] = cell;
          break;
        }
        case "GET_UPVALUE": {
          const cell = upvalues[instruction.index];
          if (cell === undefined) throw new VelaRuntimeError("internal error: bad upvalue", span);
          this.stack.push(cell.value);
          break;
        }
        case "SET_UPVALUE": {
          const value = this.pop(span);
          const cell = upvalues[instruction.index];
          if (cell === undefined) throw new VelaRuntimeError("internal error: bad upvalue", span);
          cell.value = value;
          this.stack.push(value);
          break;
        }
        case "CLOSE_LOCAL":
          locals[instruction.slot] = undefined;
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
          if (object.kind === "struct") {
            const field = object.fields.get(instruction.name);
            if (field !== undefined) {
              this.stack.push(field);
              break;
            }
          }
          if (object.kind === "struct" || object.kind === "enum") {
            const typeName = object.kind === "struct" ? object.typeName : object.enumName;
            const method = this.methods.get(typeName)?.get(instruction.name);
            if (method !== undefined) {
              this.stack.push({ kind: "bound_method", function: method, receiver: object });
              break;
            }
            throw new VelaRuntimeError(
              `${object.kind === "struct" ? "struct" : "enum"} '${typeName}' has no field or method '${instruction.name}'`,
              span,
            );
          }
          throw new VelaRuntimeError(`cannot access field on ${typeNameOf(object)}`, span);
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
        case "LEN": {
          const value = this.pop(span);
          if (value.kind === "array") {
            this.stack.push(intVal(value.elements.length));
            break;
          }
          if (value.kind === "string") {
            this.stack.push(intVal(value.value.length));
            break;
          }
          throw new VelaRuntimeError(`len expects an array or string, got ${typeNameOf(value)}`, span);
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
        case "TRY":
          frame.handlers.push({ target: instruction.target, stackHeight: this.stack.length });
          break;
        case "END_TRY":
        case "POP_HANDLER":
          frame.handlers.pop();
          break;
        case "THROW": {
          const value = this.pop(span);
          const handler = frame.handlers.pop();
          if (handler === undefined) {
            this.frames.pop();
            throw new VelaThrown(value, span);
          }
          this.stack.length = handler.stackHeight;
          this.stack.push(value);
          ip = handler.target;
          break;
        }
        case "CALL": {
          const args = this.stack.splice(this.stack.length - instruction.argc, instruction.argc);
          const callee = this.pop(span);
          // Tail call: reuse this frame instead of recursing in the host.
          if (callee.kind === "vm_fn" && code[ip]?.op === "RETURN" && frame.handlers.length === 0) {
            const target = callee.prototype;
            if (args.length !== target.arity) {
              throw new VelaRuntimeError(
                `function '${callee.name}' expects ${target.arity} argument(s), got ${args.length}`,
                span,
              );
            }
            activePrototype = target;
            code = target.chunk.code;
            spans = target.chunk.spans;
            ip = 0;
            upvalues = callee.upvalues;
            frame.upvalues = upvalues;
            locals = this.createLocals(target, args);
            frame.locals = locals;
            break;
          }
          try {
            this.stack.push(this.callValue(callee, args, span));
          } catch (error) {
            if (!(error instanceof VelaThrown)) throw error;
            const handler = frame.handlers.pop();
            if (handler === undefined) {
              this.frames.pop();
              throw error;
            }
            this.stack.length = handler.stackHeight;
            this.stack.push(error.value);
            ip = handler.target;
          }
          break;
        }
        case "RETURN":
          this.frames.pop();
          return this.pop(span);
        case "BUILD_ARRAY": {
          const elements = this.stack.splice(this.stack.length - instruction.count, instruction.count);
          const array = arrayVal(elements);
          this.track(array);
          this.stack.push(array);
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
          const struct = structVal(instruction.name, fields);
          this.track(struct);
          this.stack.push(struct);
          break;
        }
        case "DEFINE_VARIANT": {
          const value: Value =
            instruction.arity === 0
              ? { kind: "enum", enumName: instruction.enumName, variant: instruction.variant, fields: [] }
              : {
                  kind: "variant_ctor",
                  enumName: instruction.enumName,
                  variant: instruction.variant,
                  arity: instruction.arity,
                };
          this.globals.set(instruction.variant, value);
          break;
        }
        case "REGISTER_METHOD": {
          const method = this.globals.get(instruction.globalName);
          if (method === undefined) throw new VelaRuntimeError("internal error: missing method", span);
          const table = this.methods.get(instruction.typeName) ?? new Map<string, Value>();
          this.methods.set(instruction.typeName, table);
          table.set(instruction.methodName, method);
          break;
        }
        case "REGISTER_TEST": {
          this.tests.push({ globalName: instruction.globalName, displayName: instruction.displayName });
          break;
        }
        case "TEST_VARIANT": {
          const value = this.pop(span);
          this.stack.push(boolVal(value.kind === "enum" && value.variant === instruction.name));
          break;
        }
        case "GET_VARIANT_FIELD": {
          const value = this.pop(span);
          if (value.kind !== "enum") throw new VelaRuntimeError(`cannot destructure ${typeNameOf(value)}`, span);
          const field = value.fields[instruction.index];
          if (field === undefined) throw new VelaRuntimeError("internal error: bad variant field", span);
          this.stack.push(field);
          break;
        }
        case "MATCH_FAIL":
          throw new VelaRuntimeError("no match arm matched", span);
        case "CLOSURE": {
          const constant = activePrototype.chunk.constants[instruction.protoIndex];
          if (constant === undefined || constant.kind !== "proto") {
            throw new VelaRuntimeError("internal error: bad function constant", span);
          }
          const captured = instruction.upvalues.map((capture) => {
            if (capture.kind === "upvalue") {
              const cell = upvalues[capture.index];
              if (cell === undefined) throw new VelaRuntimeError("internal error: bad upvalue", span);
              return cell;
            }
            // The local may not be initialized yet (recursive function).
            let cell = locals[capture.slot];
            if (cell === undefined) {
              cell = { value: UNIT };
              this.track(cell);
            }
            locals[capture.slot] = cell;
            return cell;
          });
          const fn: VmFunctionValue = {
            kind: "vm_fn",
            name: constant.proto.name,
            prototype: constant.proto,
            upvalues: captured,
          };
          this.track(fn);
          this.stack.push(fn);
          break;
        }
      }
    }
      this.frames.pop();
      return UNIT;
    } catch (error) {
      if (error instanceof VelaRuntimeError) error.trace.push(activePrototype.name);
      throw error;
    }
  }

  /** Creates a frame's local cells, copying arguments into the first slots. */
  private createLocals(
    prototype: FunctionPrototype,
    args: readonly Value[],
  ): (UpvalueCell | undefined)[] {
    const locals: (UpvalueCell | undefined)[] = new Array(prototype.localCount).fill(undefined);
    args.forEach((value, i) => {
      if (i < locals.length) {
        const cell: UpvalueCell = { value };
        this.track(cell);
        locals[i] = cell;
      }
    });
    return locals;
  }

  // -- calls ----------------------------------------------------------------

  private callValue(callee: Value, args: Value[], span: Span): Value {
    if (callee.kind === "bound_method") {
      return this.callValue(callee.function, [callee.receiver, ...args], span);
    }
    if (callee.kind === "builtin") return callBuiltin(callee.name, args, span, this.output);
    if (callee.kind === "variant_ctor") {
      if (args.length !== callee.arity) {
        throw new VelaRuntimeError(
          `variant '${callee.variant}' expects ${callee.arity} field(s), got ${args.length}`,
          span,
        );
      }
      return { kind: "enum", enumName: callee.enumName, variant: callee.variant, fields: args };
    }
    if (callee.kind === "vm_fn") {
      const prototype = callee.prototype;
      if (args.length !== prototype.arity) {
        throw new VelaRuntimeError(
          `function '${callee.name}' expects ${prototype.arity} argument(s), got ${args.length}`,
          span,
        );
      }
      if (this.frames.length >= MAX_CALL_DEPTH) {
        throw new VelaRuntimeError("stack overflow: call depth exceeded", span);
      }
      return this.execute(prototype, args, callee.upvalues);
    }
    throw new VelaRuntimeError(`cannot call a value of type ${typeNameOf(callee)}`, span);
  }

  // -- garbage collection ---------------------------------------------------

  private track(object: HeapObject): void {
    this.heap.add(object);
    this.allocationsSinceGc += 1;
  }

  /** Mark-sweep: keeps objects reachable from the stack, globals and frames. */
  private collect(): void {
    this.collections += 1;
    const marked = new Set<HeapObject>();

    for (const value of this.stack) this.markValue(value, marked);
    for (const value of this.globals.values()) this.markValue(value, marked);
    for (const frame of this.frames) {
      for (const cell of frame.locals) if (cell !== undefined) this.markCell(cell, marked);
      for (const cell of frame.upvalues) this.markCell(cell, marked);
    }

    for (const object of [...this.heap]) {
      if (!marked.has(object)) {
        this.heap.delete(object);
        this.collected += 1;
      }
    }
    this.allocationsSinceGc = 0;
  }

  private markValue(value: Value, marked: Set<HeapObject>): void {
    switch (value.kind) {
      case "array":
        if (marked.has(value)) return;
        marked.add(value);
        for (const element of value.elements) this.markValue(element, marked);
        return;
      case "struct":
        if (marked.has(value)) return;
        marked.add(value);
        for (const field of value.fields.values()) this.markValue(field, marked);
        return;
      case "vm_fn":
        if (marked.has(value)) return;
        marked.add(value);
        for (const cell of value.upvalues) this.markCell(cell, marked);
        return;
      case "bound_method":
        this.markValue(value.function, marked);
        this.markValue(value.receiver, marked);
        return;
      default:
        return;
    }
  }

  private markCell(cell: UpvalueCell, marked: Set<HeapObject>): void {
    if (marked.has(cell)) return;
    marked.add(cell);
    this.markValue(cell.value, marked);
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
