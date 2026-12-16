import type {
  BinaryOp,
  Block,
  EnumDecl,
  Expr,
  FnDecl,
  ForStmt,
  ImplBlock,
  LetDecl,
  Param,
  Pattern,
  Program,
  Stmt,
  StructDecl,
  TestDecl,
} from "../ast/ast.ts";
import type { Span } from "../span.ts";
import { error as diagnostic, type Diagnostic } from "../diagnostics.ts";
import { type Chunk, type Constant, type FunctionPrototype, type Instruction, type UpvalueCapture } from "./chunk.ts";
import { boolVal, floatVal, intVal, stringVal, UNIT, type Value } from "../interp/value.ts";

export interface CompileResult {
  readonly main: FunctionPrototype;
  readonly diagnostics: readonly Diagnostic[];
}

export function compile(program: Program): CompileResult {
  const compiler = new Compiler();
  const main = compiler.compileProgram(program);
  return { main, diagnostics: compiler.diagnostics };
}

type BinaryInstructionOp = "ADD" | "SUB" | "MUL" | "DIV" | "MOD" | "EQ" | "NEQ" | "LT" | "LE" | "GT" | "GE";

const BINARY_OPCODE: Record<Exclude<BinaryOp, "and" | "or">, BinaryInstructionOp> = {
  add: "ADD",
  sub: "SUB",
  mul: "MUL",
  div: "DIV",
  mod: "MOD",
  eq: "EQ",
  neq: "NEQ",
  lt: "LT",
  le: "LE",
  gt: "GT",
  ge: "GE",
};

class ChunkBuilder {
  readonly code: Instruction[] = [];
  readonly spans: Span[] = [];
  readonly constants: Constant[] = [];
  private readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  emit(instruction: Instruction, span: Span): number {
    this.code.push(instruction);
    this.spans.push(span);
    return this.code.length - 1;
  }

  addConstant(constant: Constant): number {
    this.constants.push(constant);
    return this.constants.length - 1;
  }

  /** Points a previously emitted jump at the current end of the code. */
  patchJump(at: number): void {
    this.patchJumpTo(at, this.code.length);
  }

  patchJumpTo(at: number, target: number): void {
    const instruction = this.code[at];
    if (instruction === undefined || !isJumpInstruction(instruction)) {
      throw new Error("internal error: patchJump on a non-jump instruction");
    }
    instruction.target = target;
  }

  build(): Chunk {
    return { name: this.name, code: this.code, spans: this.spans, constants: this.constants };
  }
}

type JumpInstruction = Extract<Instruction, { target: number }>;

function isJumpInstruction(instruction: Instruction): instruction is JumpInstruction {
  return (
    instruction.op === "JUMP" ||
    instruction.op === "JUMP_IF_FALSE" ||
    instruction.op === "JUMP_IF_TRUE" ||
    instruction.op === "LOOP" ||
    instruction.op === "TRY"
  );
}

interface LocalBinding {
  readonly slot: number;
  readonly mutable: boolean;
  captured: boolean;
}

interface LoopContext {
  readonly breakJumps: number[];
  readonly continueJumps: number[];
  /** Handler depth when the loop started, for break/continue cleanup. */
  readonly handlerDepth: number;
}

interface Context {
  readonly builder: ChunkBuilder;
  readonly scopes: Map<string, LocalBinding>[];
  nextSlot: number;
  maxSlot: number;
  readonly isTopLevel: boolean;
  readonly enclosing: Context | null;
  readonly upvalues: UpvalueCapture[];
  readonly loops: LoopContext[];
  handlerDepth: number;
}

class Compiler {
  readonly diagnostics: Diagnostic[] = [];
  private readonly contexts: Context[] = [];
  private testCounter = 0;

  compileProgram(program: Program): FunctionPrototype {
    this.contexts.push({
      builder: new ChunkBuilder("<main>"),
      scopes: [],
      nextSlot: 0,
      maxSlot: 0,
      isTopLevel: true,
      enclosing: null,
      upvalues: [],
      loops: [],
      handlerDepth: 0,
    });
    this.beginScope();
    for (const declaration of program.declarations) {
      switch (declaration.kind) {
        case "struct_decl": this.compileStructDecl(declaration); break;
        case "enum_decl": this.compileEnumDecl(declaration); break;
        case "impl_block": this.compileImplBlock(declaration); break;
        case "trait_decl": break; // traits are purely static
        case "type_alias": break; // aliases are purely static
        case "test_decl": this.compileTestDecl(declaration); break;
        case "fn_decl": this.compileFnDecl(declaration); break;
        case "let_decl": this.compileTopLevelLet(declaration); break;
      }
    }
    this.endScope();
    this.emit({ op: "UNIT" }, program.span);
    this.emit({ op: "RETURN" }, program.span);
    const context = this.contexts.pop()!;
    return {
      name: "<main>",
      arity: 0,
      localCount: context.maxSlot,
      upvalueCount: 0,
      chunk: context.builder.build(),
    };
  }

  // -- declarations -------------------------------------------------------

  private compileStructDecl(decl: StructDecl): void {
    this.emit(
      { op: "DEFINE_STRUCT", name: decl.name.name, fields: decl.fields.map((field) => field.name.name) },
      decl.span,
    );
  }

  private compileTestDecl(decl: TestDecl): void {
    const globalName = `$test_${this.testCounter++}`;
    this.compileFunctionPrototype(`test "${decl.name}"`, [], decl.body, decl.span);
    this.emit({ op: "DEFINE_GLOBAL", name: globalName }, decl.span);
    this.emit({ op: "REGISTER_TEST", globalName, displayName: decl.name }, decl.span);
  }

  private compileEnumDecl(decl: EnumDecl): void {
    for (const variant of decl.variants) {
      this.emit(
        { op: "DEFINE_VARIANT", enumName: decl.name.name, variant: variant.name.name, arity: variant.fields.length },
        variant.span,
      );
    }
  }

  private compileImplBlock(decl: ImplBlock): void {
    for (const method of decl.methods) {
      const globalName = `${decl.typeName.name}$${method.name.name}`;
      this.compileFunctionPrototype(
        `${decl.typeName.name}.${method.name.name}`,
        method.params,
        method.body,
        method.span,
      );
      this.emit({ op: "DEFINE_GLOBAL", name: globalName }, method.span);
      this.emit(
        { op: "REGISTER_METHOD", typeName: decl.typeName.name, methodName: method.name.name, globalName },
        method.span,
      );
    }
  }

  private compileTopLevelLet(decl: LetDecl): void {
    this.compileExpr(decl.initializer);
    this.emit({ op: "DEFINE_GLOBAL", name: decl.name.name }, decl.span);
  }

  private compileFnDecl(decl: FnDecl): void {
    // Declare the name before compiling the body so the function can recurse.
    const localSlot = this.current().isTopLevel ? null : this.declareLocal(decl.name.name, false);
    this.compileFunctionPrototype(decl.name.name, decl.params, decl.body, decl.span);
    if (localSlot === null) this.emit({ op: "DEFINE_GLOBAL", name: decl.name.name }, decl.span);
    else this.emit({ op: "DEFINE_LOCAL", slot: localSlot }, decl.span);
  }

  /** Compiles a function body and leaves its closure on the operand stack. */
  private compileFunctionPrototype(
    name: string,
    params: readonly Param[],
    body: Block,
    span: Span,
  ): void {
    const enclosing = this.current();
    this.contexts.push({
      builder: new ChunkBuilder(name),
      scopes: [],
      nextSlot: 0,
      maxSlot: 0,
      isTopLevel: false,
      enclosing,
      upvalues: [],
      loops: [],
      handlerDepth: 0,
    });
    this.beginScope();
    for (const param of params) this.declareLocal(param.name.name, false);
    this.compileBlock(body);
    this.emit({ op: "UNIT" }, span);
    this.emit({ op: "RETURN" }, span);
    const context = this.contexts.pop()!;

    const prototype: FunctionPrototype = {
      name,
      arity: params.length,
      localCount: context.maxSlot,
      upvalueCount: context.upvalues.length,
      chunk: context.builder.build(),
    };
    const protoIndex = enclosing.builder.addConstant({ kind: "proto", proto: prototype });
    this.emit({ op: "CLOSURE", protoIndex, upvalues: context.upvalues }, span);
  }

  // -- statements ---------------------------------------------------------

  private compileBlock(block: Block): void {
    this.beginScope();
    for (const stmt of block.statements) this.compileStmt(stmt);
    this.endScope();
  }

  private compileStmt(stmt: Stmt): void {
    switch (stmt.kind) {
      case "let_decl": {
        this.compileExpr(stmt.initializer);
        const slot = this.declareLocal(stmt.name.name, !stmt.isConst);
        this.emit({ op: "DEFINE_LOCAL", slot }, stmt.span);
        return;
      }
      case "block":
        this.compileBlock(stmt);
        return;
      case "fn_decl":
        this.compileFnDecl(stmt);
        return;
      case "if_stmt": {
        this.compileExpr(stmt.condition);
        const jumpToElse = this.emit({ op: "JUMP_IF_FALSE", target: 0 }, stmt.condition.span);
        this.emit({ op: "POP" }, stmt.condition.span);
        this.compileBlock(stmt.thenBranch);
        const jumpToEnd = this.emit({ op: "JUMP", target: 0 }, stmt.span);
        this.patch(jumpToElse);
        this.emit({ op: "POP" }, stmt.span);
        if (stmt.elseBranch !== null) {
          if (stmt.elseBranch.kind === "if_stmt") this.compileStmt(stmt.elseBranch);
          else this.compileBlock(stmt.elseBranch);
        }
        this.patch(jumpToEnd);
        return;
      }
      case "while_stmt": {
        const loopStart = this.current().builder.code.length;
        this.compileExpr(stmt.condition);
        const exitJump = this.emit({ op: "JUMP_IF_FALSE", target: 0 }, stmt.condition.span);
        this.emit({ op: "POP" }, stmt.condition.span);
        const loop: LoopContext = { breakJumps: [], continueJumps: [], handlerDepth: this.current().handlerDepth };
        this.current().loops.push(loop);
        this.compileBlock(stmt.body);
        this.current().loops.pop();
        this.emit({ op: "LOOP", target: loopStart }, stmt.span);
        this.patch(exitJump);
        this.emit({ op: "POP" }, stmt.span);
        for (const jump of loop.breakJumps) this.patch(jump);
        for (const jump of loop.continueJumps) this.patchTo(jump, loopStart);
        return;
      }
      case "for_stmt":
        this.compileFor(stmt);
        return;
      case "break_stmt": {
        const loop = this.currentLoop();
        if (loop === null) return;
        this.emitHandlerCleanup(loop.handlerDepth);
        loop.breakJumps.push(this.emit({ op: "JUMP", target: 0 }, stmt.span));
        return;
      }
      case "continue_stmt": {
        const loop = this.currentLoop();
        if (loop === null) return;
        this.emitHandlerCleanup(loop.handlerDepth);
        loop.continueJumps.push(this.emit({ op: "LOOP", target: 0 }, stmt.span));
        return;
      }
      case "throw_stmt":
        this.compileExpr(stmt.value);
        this.emit({ op: "THROW" }, stmt.span);
        return;
      case "try_stmt": {
        const tryJump = this.emit({ op: "TRY", target: 0 }, stmt.span);
        this.current().handlerDepth += 1;
        this.compileBlock(stmt.body);
        this.current().handlerDepth -= 1;
        this.emit({ op: "END_TRY" }, stmt.span);
        const endJump = this.emit({ op: "JUMP", target: 0 }, stmt.span);

        this.patch(tryJump);
        this.beginScope();
        const errorSlot = this.declareLocal(stmt.errorName.name, false);
        this.emit({ op: "DEFINE_LOCAL", slot: errorSlot }, stmt.errorName.span);
        this.compileBlock(stmt.handler);
        this.endScope();
        this.patch(endJump);
        return;
      }
      case "return_stmt": {
        if (stmt.value === null) this.emit({ op: "UNIT" }, stmt.span);
        else this.compileExpr(stmt.value);
        this.emit({ op: "RETURN" }, stmt.span);
        return;
      }
      case "expr_stmt": {
        this.compileExpr(stmt.expression);
        this.emit({ op: "POP" }, stmt.span);
        return;
      }
    }
  }

  private compileFor(stmt: ForStmt): void {
    this.beginScope();

    if (stmt.rangeEnd !== null) {
      const startSlot = this.declareLocal("$start", false);
      const endSlot = this.declareLocal("$end", false);
      const variableSlot = this.declareLocal(stmt.name.name, true);

      this.compileExpr(stmt.iterable);
      this.emit({ op: "DEFINE_LOCAL", slot: startSlot }, stmt.span);
      this.compileExpr(stmt.rangeEnd);
      this.emit({ op: "DEFINE_LOCAL", slot: endSlot }, stmt.span);

      const loopStart = this.current().builder.code.length;
      this.emit({ op: "GET_LOCAL", slot: startSlot }, stmt.span);
      this.emit({ op: "GET_LOCAL", slot: endSlot }, stmt.span);
      this.emit({ op: "LT" }, stmt.span);
      const exitJump = this.emit({ op: "JUMP_IF_FALSE", target: 0 }, stmt.span);
      this.emit({ op: "POP" }, stmt.span);
      this.emit({ op: "GET_LOCAL", slot: startSlot }, stmt.span);
      this.emit({ op: "DEFINE_LOCAL", slot: variableSlot }, stmt.span);

      const loop: LoopContext = { breakJumps: [], continueJumps: [], handlerDepth: this.current().handlerDepth };
      this.current().loops.push(loop);
      this.compileBlock(stmt.body);
      this.current().loops.pop();

      const continueTarget = this.current().builder.code.length;
      for (const jump of loop.continueJumps) this.patchTo(jump, continueTarget);
      this.emit({ op: "CLOSE_LOCAL", slot: variableSlot }, stmt.span);
      this.emit({ op: "GET_LOCAL", slot: startSlot }, stmt.span);
      this.emitConstant(intVal(1), stmt.span);
      this.emit({ op: "ADD" }, stmt.span);
      this.emit({ op: "SET_LOCAL", slot: startSlot }, stmt.span);
      this.emit({ op: "POP" }, stmt.span);
      this.emit({ op: "LOOP", target: loopStart }, stmt.span);

      this.patch(exitJump);
      this.emit({ op: "POP" }, stmt.span);
      for (const jump of loop.breakJumps) this.patch(jump);
    } else {
      const arraySlot = this.declareLocal("$array", false);
      const indexSlot = this.declareLocal("$index", false);
      const variableSlot = this.declareLocal(stmt.name.name, true);

      this.compileExpr(stmt.iterable);
      this.emit({ op: "DEFINE_LOCAL", slot: arraySlot }, stmt.span);
      this.emitConstant(intVal(0), stmt.span);
      this.emit({ op: "DEFINE_LOCAL", slot: indexSlot }, stmt.span);

      const loopStart = this.current().builder.code.length;
      this.emit({ op: "GET_LOCAL", slot: indexSlot }, stmt.span);
      this.emit({ op: "GET_LOCAL", slot: arraySlot }, stmt.span);
      this.emit({ op: "LEN" }, stmt.span);
      this.emit({ op: "LT" }, stmt.span);
      const exitJump = this.emit({ op: "JUMP_IF_FALSE", target: 0 }, stmt.span);
      this.emit({ op: "POP" }, stmt.span);
      this.emit({ op: "GET_LOCAL", slot: arraySlot }, stmt.span);
      this.emit({ op: "GET_LOCAL", slot: indexSlot }, stmt.span);
      this.emit({ op: "GET_INDEX" }, stmt.span);
      this.emit({ op: "DEFINE_LOCAL", slot: variableSlot }, stmt.span);

      const loop: LoopContext = { breakJumps: [], continueJumps: [], handlerDepth: this.current().handlerDepth };
      this.current().loops.push(loop);
      this.compileBlock(stmt.body);
      this.current().loops.pop();

      const continueTarget = this.current().builder.code.length;
      for (const jump of loop.continueJumps) this.patchTo(jump, continueTarget);
      this.emit({ op: "CLOSE_LOCAL", slot: variableSlot }, stmt.span);
      this.emit({ op: "GET_LOCAL", slot: indexSlot }, stmt.span);
      this.emitConstant(intVal(1), stmt.span);
      this.emit({ op: "ADD" }, stmt.span);
      this.emit({ op: "SET_LOCAL", slot: indexSlot }, stmt.span);
      this.emit({ op: "POP" }, stmt.span);
      this.emit({ op: "LOOP", target: loopStart }, stmt.span);

      this.patch(exitJump);
      this.emit({ op: "POP" }, stmt.span);
      for (const jump of loop.breakJumps) this.patch(jump);
    }

    this.endScope();
  }

  // -- match ------------------------------------------------------------------

  private compileMatch(expr: Extract<Expr, { kind: "match_expr" }>): void {
    this.beginScope();
    const tempSlot = this.declareLocal("$match", false);
    this.compileExpr(expr.scrutinee);
    this.emit({ op: "DEFINE_LOCAL", slot: tempSlot }, expr.scrutinee.span);

    const endJumps: number[] = [];
    for (const arm of expr.arms) {
      this.beginScope();
      const failJumps: number[] = [];
      this.compilePattern(arm.pattern, tempSlot, failJumps);
      this.compileExpr(arm.body);
      endJumps.push(this.emit({ op: "JUMP", target: 0 }, arm.span));
      for (const jump of failJumps) this.patch(jump);
      if (failJumps.length > 0) this.emit({ op: "POP" }, arm.span);
      this.endScope();
    }

    this.emit({ op: "MATCH_FAIL" }, expr.span);
    for (const jump of endJumps) this.patch(jump);
    this.endScope();
  }

  /** Emits tests for `pattern` against the value in local `slot`. */
  private compilePattern(pattern: Pattern, slot: number, failJumps: number[]): void {
    switch (pattern.kind) {
      case "wildcard_pattern":
        return;
      case "literal_pattern": {
        this.emit({ op: "GET_LOCAL", slot }, pattern.span);
        this.compileExpr(pattern.literal);
        this.emit({ op: "EQ" }, pattern.span);
        failJumps.push(this.emit({ op: "JUMP_IF_FALSE", target: 0 }, pattern.span));
        this.emit({ op: "POP" }, pattern.span);
        return;
      }
      case "ident_pattern": {
        if (pattern.name.name === "_") return;
        this.emit({ op: "GET_LOCAL", slot }, pattern.span);
        this.emit({ op: "TEST_VARIANT", name: pattern.name.name }, pattern.span);
        const variantJump = this.emit({ op: "JUMP_IF_FALSE", target: 0 }, pattern.span);
        this.emit({ op: "POP" }, pattern.span);
        const doneJump = this.emit({ op: "JUMP", target: 0 }, pattern.span);
        this.patch(variantJump);
        this.emit({ op: "POP" }, pattern.span);
        const bindingSlot = this.declareLocal(pattern.name.name, false);
        this.emit({ op: "GET_LOCAL", slot }, pattern.span);
        this.emit({ op: "DEFINE_LOCAL", slot: bindingSlot }, pattern.span);
        this.patch(doneJump);
        return;
      }
      case "variant_pattern": {
        this.emit({ op: "GET_LOCAL", slot }, pattern.span);
        this.emit({ op: "TEST_VARIANT", name: pattern.name.name }, pattern.span);
        failJumps.push(this.emit({ op: "JUMP_IF_FALSE", target: 0 }, pattern.span));
        this.emit({ op: "POP" }, pattern.span);
        pattern.args.forEach((arg, i) => {
          const fieldSlot = this.declareLocal(`$field${i}`, false);
          this.emit({ op: "GET_LOCAL", slot }, pattern.span);
          this.emit({ op: "GET_VARIANT_FIELD", index: i }, pattern.span);
          this.emit({ op: "DEFINE_LOCAL", slot: fieldSlot }, pattern.span);
          this.compilePattern(arg, fieldSlot, failJumps);
        });
        return;
      }
    }
  }

  // -- expressions --------------------------------------------------------

  private compileExpr(expr: Expr): void {
    switch (expr.kind) {
      case "int_lit":
        this.emitConstant(intVal(expr.value), expr.span);
        return;
      case "float_lit":
        this.emitConstant(floatVal(expr.value), expr.span);
        return;
      case "string_lit":
        this.emitConstant(stringVal(expr.value), expr.span);
        return;
      case "bool_lit":
        this.emitConstant(boolVal(expr.value), expr.span);
        return;
      case "nil_lit":
        this.emitConstant({ kind: "nil" }, expr.span);
        return;
      case "ident_expr":
        this.compileName(expr.name, expr.span);
        return;
      case "paren":
        this.compileExpr(expr.expression);
        return;
      case "unary":
        this.compileExpr(expr.operand);
        this.emit({ op: expr.op === "neg" ? "NEG" : "NOT" }, expr.span);
        return;
      case "binary":
        this.compileBinary(expr);
        return;
      case "call":
        this.compileExpr(expr.callee);
        for (const arg of expr.args) this.compileExpr(arg);
        this.emit({ op: "CALL", argc: expr.args.length }, expr.span);
        return;
      case "index":
        this.compileExpr(expr.object);
        this.compileExpr(expr.index);
        this.emit({ op: "GET_INDEX" }, expr.span);
        return;
      case "field":
        this.compileExpr(expr.object);
        this.emit({ op: "GET_FIELD", name: expr.field.name }, expr.span);
        return;
      case "array_lit":
        for (const element of expr.elements) this.compileExpr(element);
        this.emit({ op: "BUILD_ARRAY", count: expr.elements.length }, expr.span);
        return;
      case "tuple_expr":
        for (const element of expr.elements) this.compileExpr(element);
        this.emit({ op: "BUILD_ARRAY", count: expr.elements.length }, expr.span);
        return;
      case "struct_lit":
        for (const field of expr.fields) this.compileExpr(field.value);
        this.emit(
          { op: "BUILD_STRUCT", name: expr.typeName.name, fields: expr.fields.map((field) => field.name.name) },
          expr.span,
        );
        return;
      case "assign":
        this.compileAssign(expr);
        return;
      case "match_expr":
        this.compileMatch(expr);
        return;
      case "fn_expr":
        this.compileFunctionPrototype("<lambda>", expr.params, expr.body, expr.span);
        return;
      case "error_expr":
        this.emit({ op: "UNIT" }, expr.span);
        return;
    }
  }

  private compileBinary(expr: Extract<Expr, { kind: "binary" }>): void {
    const op = expr.op;
    if (op === "and" || op === "or") {
      this.compileExpr(expr.left);
      const jump = this.emit(
        op === "and" ? { op: "JUMP_IF_FALSE", target: 0 } : { op: "JUMP_IF_TRUE", target: 0 },
        expr.span,
      );
      this.emit({ op: "POP" }, expr.left.span);
      this.compileExpr(expr.right);
      this.patch(jump);
      return;
    }
    this.compileExpr(expr.left);
    this.compileExpr(expr.right);
    this.emit({ op: BINARY_OPCODE[op] }, expr.span);
  }

  private compileAssign(expr: Extract<Expr, { kind: "assign" }>): void {
    const target = expr.target;
    if (target.kind === "ident_expr") {
      this.compileExpr(expr.value);
      const local = this.resolveLocal(target.name);
      if (local !== undefined) {
        this.emit({ op: "SET_LOCAL", slot: local.slot }, target.span);
        return;
      }
      const upvalue = this.resolveUpvalue(this.current(), target.name);
      if (upvalue !== -1) {
        this.emit({ op: "SET_UPVALUE", index: upvalue }, target.span);
        return;
      }
      this.emit({ op: "SET_GLOBAL", name: target.name }, target.span);
      return;
    }
    if (target.kind === "index") {
      this.compileExpr(target.object);
      this.compileExpr(target.index);
      this.compileExpr(expr.value);
      this.emit({ op: "SET_INDEX" }, expr.span);
      return;
    }
    if (target.kind === "field") {
      this.compileExpr(target.object);
      this.compileExpr(expr.value);
      this.emit({ op: "SET_FIELD", name: target.field.name }, expr.span);
      return;
    }
    // The checker has already reported this; compile the value so the stack stays balanced.
    this.compileExpr(expr.value);
    this.emit({ op: "POP" }, expr.span);
  }

  private compileName(name: string, span: Span): void {
    const local = this.resolveLocal(name);
    if (local !== undefined) {
      this.emit({ op: "GET_LOCAL", slot: local.slot }, span);
      return;
    }
    const upvalue = this.resolveUpvalue(this.current(), name);
    if (upvalue !== -1) {
      this.emit({ op: "GET_UPVALUE", index: upvalue }, span);
      return;
    }
    this.emit({ op: "GET_GLOBAL", name }, span);
  }

  private emitConstant(value: Value, span: Span): void {
    const index = this.current().builder.addConstant({ kind: "value", value });
    this.emit({ op: "CONST", index }, span);
  }

  // -- scopes --------------------------------------------------------------

  private beginScope(): void {
    this.current().scopes.push(new Map<string, LocalBinding>());
  }

  private endScope(): void {
    const context = this.current();
    const scope = context.scopes.pop();
    if (scope === undefined) return;
    for (const binding of scope.values()) {
      // Captured cells must outlive the slot so the closure keeps its value.
      if (binding.captured) this.emit({ op: "CLOSE_LOCAL", slot: binding.slot }, { start: 0, end: 0 });
    }
    context.nextSlot -= scope.size;
  }

  private declareLocal(name: string, mutable: boolean): number {
    const context = this.current();
    const slot = context.nextSlot;
    context.nextSlot += 1;
    context.maxSlot = Math.max(context.maxSlot, context.nextSlot);
    context.scopes[context.scopes.length - 1]?.set(name, { slot, mutable, captured: false });
    return slot;
  }

  private resolveLocal(name: string): LocalBinding | undefined {
    return this.resolveLocalIn(this.current(), name);
  }

  private resolveLocalIn(context: Context, name: string): LocalBinding | undefined {
    for (let i = context.scopes.length - 1; i >= 0; i--) {
      const binding = context.scopes[i]?.get(name);
      if (binding !== undefined) return binding;
    }
    return undefined;
  }

  /** Returns the upvalue index in `context` for `name`, or -1 if unresolved. */
  private resolveUpvalue(context: Context, name: string): number {
    const enclosing = context.enclosing;
    if (enclosing === null) return -1;
    const local = this.resolveLocalIn(enclosing, name);
    if (local !== undefined) {
      local.captured = true;
      return this.addUpvalue(context, { kind: "local", slot: local.slot });
    }
    const outer = this.resolveUpvalue(enclosing, name);
    if (outer !== -1) return this.addUpvalue(context, { kind: "upvalue", index: outer });
    return -1;
  }

  private addUpvalue(context: Context, capture: UpvalueCapture): number {
    const existing = context.upvalues.findIndex((candidate) => {
      if (candidate.kind === "local" && capture.kind === "local") return candidate.slot === capture.slot;
      if (candidate.kind === "upvalue" && capture.kind === "upvalue") return candidate.index === capture.index;
      return false;
    });
    if (existing !== -1) return existing;
    context.upvalues.push(capture);
    return context.upvalues.length - 1;
  }

  private current(): Context {
    return this.contexts[this.contexts.length - 1]!;
  }

  private emit(instruction: Instruction, span: Span): number {
    return this.current().builder.emit(instruction, span);
  }

  private currentLoop(): LoopContext | null {
    const loops = this.current().loops;
    return loops.length === 0 ? null : loops[loops.length - 1]!;
  }

  private patch(at: number): void {
    this.current().builder.patchJump(at);
  }

  private patchTo(at: number, target: number): void {
    this.current().builder.patchJumpTo(at, target);
  }

  /** Pops exception handlers opened between the loop start and here. */
  private emitHandlerCleanup(targetDepth: number): void {
    for (let depth = this.current().handlerDepth; depth > targetDepth; depth--) {
      this.emit({ op: "POP_HANDLER" }, { start: 0, end: 0 });
    }
  }
}
