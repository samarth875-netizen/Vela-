import type {
  AssignExpr,
  BinaryOp,
  Block,
  Expr,
  LetDecl,
  Pattern,
  Program,
  Stmt,
  StructLit,
  TypeExpr,
  UnaryOp,
} from "../ast/ast.ts";
import type { Span } from "../span.ts";
import { Env } from "./env.ts";
import {
  type Value,
  UNIT,
  arrayVal,
  boolVal,
  floatVal,
  intVal,
  showValue,
  stringVal,
  structVal,
  typeNameOf,
  valuesEqual,
} from "./value.ts";
import { VelaRuntimeError, VelaThrown, MAX_CALL_DEPTH } from "../runtime/errors.ts";
import type { TestResult, TestRun } from "../runtime/testing.ts";
import { applyBinary, applyUnary } from "../runtime/ops.ts";
import { callBuiltin, BUILTIN_NAMES } from "../runtime/builtins.ts";

export { VelaRuntimeError } from "../runtime/errors.ts";

export interface RunResult {
  readonly output: readonly string[];
}

export interface RunOptions {
  /** Rough evaluation budget; guards against runaway programs in tests. */
  readonly maxSteps?: number;
}

/** Executes a parsed program and returns captured stdout lines. */
export function runProgram(program: Program, options: RunOptions = {}): RunResult {
  return new Interpreter(options.maxSteps ?? null).run(program);
}

/** Executes only the `test` blocks of a program, after running declarations. */
export function runProgramTests(program: Program, options: RunOptions = {}): TestRun {
  return new Interpreter(options.maxSteps ?? null).runTests(program);
}

class ReturnSignal {
  readonly value: Value;

  constructor(value: Value) {
    this.value = value;
  }
}

class BreakSignal {}

class ContinueSignal {}

class Interpreter {
  private readonly globals = new Env();
  private readonly structs = new Map<string, Map<string, TypeExpr>>();
  private readonly methods = new Map<string, Map<string, Value>>();
  private readonly output: string[] = [];
  private callDepth = 0;
  private readonly maxSteps: number | null;
  private steps = 0;

  constructor(maxSteps: number | null = null) {
    this.maxSteps = maxSteps;
  }

  run(program: Program, callMain = true): RunResult {
    for (const decl of program.declarations) {
      if (decl.kind === "struct_decl") this.declareStruct(decl.name.name, decl.fields);
    }
    for (const name of BUILTIN_NAMES) {
      this.defineGlobal(name, { kind: "builtin", name }, { start: 0, end: 0 });
    }
    for (const decl of program.declarations) {
      if (decl.kind !== "enum_decl") continue;
      for (const variant of decl.variants) {
        const value: Value =
          variant.fields.length === 0
            ? { kind: "enum", enumName: decl.name.name, variant: variant.name.name, fields: [] }
            : { kind: "variant_ctor", enumName: decl.name.name, variant: variant.name.name, arity: variant.fields.length };
        this.defineGlobal(variant.name.name, value, variant.name.span);
      }
    }
    for (const decl of program.declarations) {
      if (decl.kind === "fn_decl") {
        this.defineGlobal(
          decl.name.name,
          { kind: "fn", name: decl.name.name, params: decl.params, body: decl.body, closure: this.globals },
          decl.span,
        );
      }
    }
    for (const decl of program.declarations) {
      if (decl.kind !== "impl_block") continue;
      for (const method of decl.methods) {
        const value: Value = {
          kind: "fn",
          name: `${decl.typeName.name}.${method.name.name}`,
          params: method.params,
          body: method.body,
          closure: this.globals,
        };
        this.defineGlobal(`${decl.typeName.name}$${method.name.name}`, value, method.span);
        const table = this.methods.get(decl.typeName.name) ?? new Map<string, Value>();
        this.methods.set(decl.typeName.name, table);
        table.set(method.name.name, value);
      }
    }
    for (const decl of program.declarations) {
      if (decl.kind === "let_decl") this.execLet(decl, this.globals);
    }
    const main = this.globals.lookup("main");
    if (callMain && main !== undefined && main.kind === "fn") {
      try {
        this.call(main, [], program.span);
      } catch (signal) {
        if (signal instanceof VelaThrown) {
          throw new VelaRuntimeError(`uncaught error: ${showValue(signal.value)}`, signal.span);
        }
        throw signal;
      }
    }
    return { output: this.output };
  }

  // -- declarations -------------------------------------------------------

  private declareStruct(name: string, fields: readonly { name: { name: string }; type: TypeExpr }[]): void {
    const fieldTypes = new Map<string, TypeExpr>();
    for (const field of fields) fieldTypes.set(field.name.name, field.type);
    this.structs.set(name, fieldTypes);
  }

  private defineGlobal(name: string, value: Value, span: Span): void {
    if (!this.globals.define(name, value, false)) {
      throw new VelaRuntimeError(`'${name}' is already defined`, span);
    }
  }

  private execLet(decl: LetDecl, env: Env): void {
    const value = this.eval(decl.initializer, env);
    if (!env.define(decl.name.name, value, !decl.isConst)) {
      throw new VelaRuntimeError(`'${decl.name.name}' is already defined in this scope`, decl.name.span);
    }
  }

  // -- statements ---------------------------------------------------------

  private execBlock(block: Block, parent: Env): void {
    const env = new Env(parent);
    for (const stmt of block.statements) this.execStmt(stmt, env);
  }

  private execStmt(stmt: Stmt, env: Env): void {
    switch (stmt.kind) {
      case "let_decl":
        this.execLet(stmt, env);
        return;
      case "fn_decl": {
        const fn: Value = { kind: "fn", name: stmt.name.name, params: stmt.params, body: stmt.body, closure: env };
        if (!env.define(stmt.name.name, fn, false)) {
          throw new VelaRuntimeError(`'${stmt.name.name}' is already defined in this scope`, stmt.name.span);
        }
        return;
      }
      case "block":
        this.execBlock(stmt, env);
        return;
      case "if_stmt": {
        const condition = this.expectBool(this.eval(stmt.condition, env), stmt.condition.span);
        if (condition) {
          this.execBlock(stmt.thenBranch, env);
        } else if (stmt.elseBranch !== null) {
          if (stmt.elseBranch.kind === "if_stmt") this.execStmt(stmt.elseBranch, env);
          else this.execBlock(stmt.elseBranch, env);
        }
        return;
      }
      case "while_stmt": {
        for (;;) {
          const condition = this.expectBool(this.eval(stmt.condition, env), stmt.condition.span);
          if (!condition) return;
          if (this.runLoopBody(stmt.body, env) === "break") return;
        }
      }
      case "for_stmt": {
        const iterable = this.eval(stmt.iterable, env);
        if (stmt.rangeEnd !== null) {
          if (iterable.kind !== "int") {
            throw new VelaRuntimeError(`range start must be int, got ${typeNameOf(iterable)}`, stmt.iterable.span);
          }
          const end = this.eval(stmt.rangeEnd, env);
          if (end.kind !== "int") {
            throw new VelaRuntimeError(`range end must be int, got ${typeNameOf(end)}`, stmt.rangeEnd.span);
          }
          for (let i = iterable.value; i < end.value; i += 1) {
            const loopEnv = new Env(env);
            loopEnv.define(stmt.name.name, intVal(i), true);
            if (this.runLoopBody(stmt.body, loopEnv) === "break") return;
          }
          return;
        }
        if (iterable.kind !== "array") {
          throw new VelaRuntimeError(`cannot iterate over ${typeNameOf(iterable)}`, stmt.iterable.span);
        }
        for (const element of iterable.elements) {
          const loopEnv = new Env(env);
          loopEnv.define(stmt.name.name, element, true);
          if (this.runLoopBody(stmt.body, loopEnv) === "break") return;
        }
        return;
      }
      case "break_stmt":
        throw new BreakSignal();
      case "continue_stmt":
        throw new ContinueSignal();
      case "throw_stmt":
        throw new VelaThrown(this.eval(stmt.value, env), stmt.span);
      case "try_stmt": {
        try {
          this.execBlock(stmt.body, env);
        } catch (signal) {
          if (!(signal instanceof VelaThrown)) throw signal;
          const catchEnv = new Env(env);
          catchEnv.define(stmt.errorName.name, signal.value, false);
          this.execBlock(stmt.handler, catchEnv);
        }
        return;
      }
      case "return_stmt":
        throw new ReturnSignal(stmt.value === null ? UNIT : this.eval(stmt.value, env));
      case "expr_stmt":
        this.eval(stmt.expression, env);
        return;
    }
  }

  // -- expressions --------------------------------------------------------

  runTests(program: Program): TestRun {
    this.run(program, false);
    const results: TestResult[] = [];
    for (const decl of program.declarations) {
      if (decl.kind !== "test_decl") continue;
      try {
        this.execBlock(decl.body, new Env(this.globals));
        results.push({ name: decl.name, passed: true });
      } catch (error) {
        if (error instanceof VelaRuntimeError) {
          results.push({ name: decl.name, passed: false, message: error.message });
        } else if (error instanceof VelaThrown) {
          results.push({ name: decl.name, passed: false, message: `uncaught error: ${showValue(error.value)}` });
        } else {
          throw error;
        }
      }
    }
    return { results, output: this.output };
  }

  private runLoopBody(body: Block, loopEnv: Env): "break" | "continue" | null {
    try {
      this.execBlock(body, loopEnv);
      return null;
    } catch (signal) {
      if (signal instanceof BreakSignal) return "break";
      if (signal instanceof ContinueSignal) return "continue";
      throw signal;
    }
  }

  private matchPattern(pattern: Pattern, value: Value, bindings: Map<string, Value>): boolean {
    switch (pattern.kind) {
      case "wildcard_pattern":
        return true;
      case "literal_pattern":
        return valuesEqual(value, this.eval(pattern.literal, new Env()));
      case "ident_pattern": {
        if (value.kind === "enum" && value.variant === pattern.name.name) return true;
        if (pattern.name.name === "_") return true;
        bindings.set(pattern.name.name, value);
        return true;
      }
      case "variant_pattern": {
        if (value.kind !== "enum" || value.variant !== pattern.name.name) return false;
        if (value.fields.length !== pattern.args.length) return false;
        return pattern.args.every((arg, i) => this.matchPattern(arg, value.fields[i]!, bindings));
      }
    }
  }

  private eval(expr: Expr, env: Env): Value {
    this.steps += 1;
    if (this.maxSteps !== null && this.steps > this.maxSteps) {
      throw new VelaRuntimeError("step limit exceeded", expr.span);
    }
    switch (expr.kind) {
      case "int_lit":
        return intVal(expr.value);
      case "float_lit":
        return floatVal(expr.value);
      case "string_lit":
        return stringVal(expr.value);
      case "bool_lit":
        return boolVal(expr.value);
      case "nil_lit":
        return { kind: "nil" };
      case "ident_expr": {
        const value = env.lookup(expr.name);
        if (value === undefined) throw new VelaRuntimeError(`undefined variable '${expr.name}'`, expr.span);
        return value;
      }
      case "paren":
        return this.eval(expr.expression, env);
      case "unary":
        return this.evalUnary(expr.op, this.eval(expr.operand, env), expr.span);
      case "binary": {
        if (expr.op === "and" || expr.op === "or") {
          const left = this.expectBool(this.eval(expr.left, env), expr.left.span);
          if (expr.op === "and" && !left) return boolVal(false);
          if (expr.op === "or" && left) return boolVal(true);
          return boolVal(this.expectBool(this.eval(expr.right, env), expr.right.span));
        }
        const left = this.eval(expr.left, env);
        const right = this.eval(expr.right, env);
        return this.evalBinary(expr.op, left, right, expr.span);
      }
      case "call": {
        const callee = this.eval(expr.callee, env);
        const args = expr.args.map((arg) => this.eval(arg, env));
        return this.call(callee, args, expr.span);
      }
      case "index": {
        const object = this.eval(expr.object, env);
        const index = this.eval(expr.index, env);
        if (object.kind !== "array") throw new VelaRuntimeError(`cannot index ${typeNameOf(object)}`, expr.object.span);
        if (index.kind !== "int") throw new VelaRuntimeError(`array index must be int, got ${typeNameOf(index)}`, expr.index.span);
        if (index.value < 0 || index.value >= object.elements.length) {
          throw new VelaRuntimeError(
            `index ${index.value} out of bounds for array of length ${object.elements.length}`,
            expr.span,
          );
        }
        return object.elements[index.value]!;
      }
      case "field": {
        const object = this.eval(expr.object, env);
        if (object.kind === "struct") {
          const field = object.fields.get(expr.field.name);
          if (field !== undefined) return field;
        }
        if (object.kind === "struct" || object.kind === "enum") {
          const typeName = object.kind === "struct" ? object.typeName : object.enumName;
          const method = this.methods.get(typeName)?.get(expr.field.name);
          if (method !== undefined) return { kind: "bound_method", function: method, receiver: object };
          throw new VelaRuntimeError(
            `${object.kind === "struct" ? "struct" : "enum"} '${typeName}' has no field or method '${expr.field.name}'`,
            expr.field.span,
          );
        }
        throw new VelaRuntimeError(`cannot access field on ${typeNameOf(object)}`, expr.object.span);
      }
      case "array_lit":
        return arrayVal(expr.elements.map((element) => this.eval(element, env)));
      case "tuple_expr":
        return arrayVal(expr.elements.map((element) => this.eval(element, env)));
      case "struct_lit":
        return this.evalStructLit(expr, env);
      case "assign":
        return this.evalAssign(expr, env);
      case "match_expr": {
        const scrutinee = this.eval(expr.scrutinee, env);
        for (const arm of expr.arms) {
          const bindings = new Map<string, Value>();
          if (this.matchPattern(arm.pattern, scrutinee, bindings)) {
            const armEnv = new Env(env);
            for (const [name, value] of bindings) armEnv.define(name, value, false);
            return this.eval(arm.body, armEnv);
          }
        }
        throw new VelaRuntimeError("no match arm matched", expr.span);
      }
      case "fn_expr":
        return { kind: "fn", name: "<lambda>", params: expr.params, body: expr.body, closure: env };
      case "error_expr":
        throw new VelaRuntimeError("cannot evaluate an invalid expression", expr.span);
    }
  }

  private evalStructLit(expr: StructLit, env: Env): Value {
    const declared = this.structs.get(expr.typeName.name);
    if (declared === undefined) {
      throw new VelaRuntimeError(`unknown struct type '${expr.typeName.name}'`, expr.typeName.span);
    }
    const fields = new Map<string, Value>();
    for (const init of expr.fields) {
      if (!declared.has(init.name.name)) {
        throw new VelaRuntimeError(`struct '${expr.typeName.name}' has no field '${init.name.name}'`, init.name.span);
      }
      if (fields.has(init.name.name)) {
        throw new VelaRuntimeError(`duplicate field '${init.name.name}' in struct literal`, init.name.span);
      }
      fields.set(init.name.name, this.eval(init.value, env));
    }
    for (const name of declared.keys()) {
      if (!fields.has(name)) {
        throw new VelaRuntimeError(`missing field '${name}' in '${expr.typeName.name}' literal`, expr.span);
      }
    }
    return structVal(expr.typeName.name, fields);
  }

  private evalAssign(expr: AssignExpr, env: Env): Value {
    const value = this.eval(expr.value, env);
    const target = expr.target;
    if (target.kind === "ident_expr") {
      const result = env.assign(target.name, value);
      if (result === "missing") throw new VelaRuntimeError(`undefined variable '${target.name}'`, target.span);
      if (result === "immutable") throw new VelaRuntimeError(`cannot assign to immutable binding '${target.name}'`, target.span);
      return value;
    }
    if (target.kind === "index") {
      const object = this.eval(target.object, env);
      const index = this.eval(target.index, env);
      if (object.kind !== "array") throw new VelaRuntimeError(`cannot index ${typeNameOf(object)}`, target.object.span);
      if (index.kind !== "int") throw new VelaRuntimeError(`array index must be int, got ${typeNameOf(index)}`, target.index.span);
      if (index.value < 0 || index.value >= object.elements.length) {
        throw new VelaRuntimeError(
          `index ${index.value} out of bounds for array of length ${object.elements.length}`,
          target.span,
        );
      }
      object.elements[index.value] = value;
      return value;
    }
    if (target.kind === "field") {
      const object = this.eval(target.object, env);
      if (object.kind !== "struct") throw new VelaRuntimeError(`cannot access field on ${typeNameOf(object)}`, target.object.span);
      if (!object.fields.has(target.field.name)) {
        throw new VelaRuntimeError(`struct '${object.typeName}' has no field '${target.field.name}'`, target.field.span);
      }
      object.fields.set(target.field.name, value);
      return value;
    }
    throw new VelaRuntimeError("invalid assignment target", target.span);
  }

  private evalUnary(op: UnaryOp, operand: Value, span: Span): Value {
    return applyUnary(op, operand, span);
  }

  private evalBinary(op: BinaryOp, left: Value, right: Value, span: Span): Value {
    return applyBinary(op, left, right, span);
  }

  // -- calls ----------------------------------------------------------------

  private call(callee: Value, args: Value[], span: Span): Value {
    if (callee.kind === "bound_method") return this.call(callee.function, [callee.receiver, ...args], span);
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
    if (callee.kind !== "fn") {
      throw new VelaRuntimeError(`cannot call a value of type ${typeNameOf(callee)}`, span);
    }
    const declaration = callee;
    if (args.length !== declaration.params.length) {
      throw new VelaRuntimeError(
        `function '${callee.name}' expects ${declaration.params.length} argument(s), got ${args.length}`,
        span,
      );
    }
    const env = new Env(callee.closure);
    declaration.params.forEach((param, i) => {
      env.define(param.name.name, args[i]!, false);
    });
    this.callDepth += 1;
    if (this.callDepth > MAX_CALL_DEPTH) {
      this.callDepth -= 1;
      throw new VelaRuntimeError("stack overflow: call depth exceeded", span);
    }
    try {
      try {
        this.execBlock(declaration.body, env);
      } catch (signal) {
        if (signal instanceof ReturnSignal) return signal.value;
        throw signal;
      }
      return UNIT;
    } finally {
      this.callDepth -= 1;
    }
  }

  private expectBool(value: Value, span: Span): boolean {
    if (value.kind !== "bool") throw new VelaRuntimeError(`expected a bool, got ${typeNameOf(value)}`, span);
    return value.value;
  }
}

