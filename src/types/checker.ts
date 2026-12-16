import type {
  AssignExpr,
  BinaryExpr,
  Block,
  CallExpr,
  Expr,
  FnDecl,
  LetDecl,
  MatchExpr,
  Param,
  Pattern,
  Program,
  Stmt,
  TypeExpr,
} from "../ast/ast.ts";
import type { Span } from "../span.ts";
import { error as diagnostic, type Diagnostic } from "../diagnostics.ts";
import { BUILTIN_NAMES } from "../runtime/builtins.ts";
import {
  BOOL,
  ERROR,
  FLOAT,
  INT,
  STRING,
  UNIT_TYPE,
  Unifier,
  isNumericType,
  showType,
  type FnType,
  type GenericType,
  type StructType,
  type Type,
} from "./types.ts";

export interface CheckResult {
  readonly diagnostics: readonly Diagnostic[];
}

export function check(program: Program): CheckResult {
  return new Checker().check(program);
}

export interface CheckerSession {
  check(program: Program): CheckResult;
  /** Drops global bindings so the REPL can rebind them. */
  forget(names: readonly string[]): void;
}

/** A checker that keeps its declarations across calls (used by the REPL). */
export function createCheckerSession(): CheckerSession {
  const checker = new Checker();
  return {
    check: (program) => checker.check(program),
    forget: (names) => {
      for (const name of names) checker.forget(name);
    },
  };
}

interface TypeScheme {
  readonly ids: readonly number[];
  readonly type: Type;
}

interface TypeBinding {
  readonly type: Type;
  readonly mutable: boolean;
  readonly scheme?: TypeScheme;
}

interface StructInfo {
  readonly params: readonly GenericType[];
  readonly fields: Map<string, Type>;
}

interface MethodInfo {
  readonly type: FnType;
  readonly scheme?: TypeScheme;
}

class TypeEnv {
  private readonly bindings = new Map<string, TypeBinding>();
  private readonly parent: TypeEnv | null;

  constructor(parent: TypeEnv | null = null) {
    this.parent = parent;
  }

  define(name: string, type: Type, mutable: boolean, scheme?: TypeScheme): boolean {
    if (this.bindings.has(name)) return false;
    this.bindings.set(name, scheme === undefined ? { type, mutable } : { type, mutable, scheme });
    return true;
  }

  lookup(name: string): TypeBinding | undefined {
    let env: TypeEnv | null = this;
    while (env !== null) {
      const binding = env.bindings.get(name);
      if (binding !== undefined) return binding;
      env = env.parent;
    }
    return undefined;
  }

  /** Removes a name from this scope (used by REPL sessions to allow rebinding). */
  remove(name: string): void {
    this.bindings.delete(name);
  }

  /** Overrides a name in this scope for the rest of the block (flow narrowing). */
  refine(name: string, type: Type): void {
    const existing = this.lookup(name);
    this.bindings.set(name, { type, mutable: existing?.mutable ?? true });
  }
}

class Checker {
  private readonly unifier = new Unifier();
  private readonly diagnostics: Diagnostic[] = [];
  private readonly structs = new Map<string, StructInfo>();
  private readonly enums = new Map<string, Map<string, readonly Type[]>>();
  private readonly methods = new Map<string, Map<string, MethodInfo>>();
  private readonly traits = new Map<string, Map<string, FnType>>();
  private readonly implementations = new Map<string, Set<string>>();
  private readonly aliases = new Map<string, TypeExpr>();
  private readonly resolvingAliases = new Set<string>();
  private readonly globals = new TypeEnv();
  private readonly genericScopes: Map<string, Type>[] = [];
  private nextGenericId = 0;
  private loopDepth = 0;
  private currentReturn: Type | null = null;

  check(program: Program): CheckResult {
    this.registerAliases(program);
    this.registerTraitNames(program);
    this.registerEnumNames(program);
    this.declareStructs(program);
    this.declareEnumVariants(program);
    this.declareTraitMethods(program);
    this.declareVariantConstructors(program);
    for (const name of BUILTIN_NAMES) {
      if (this.globals.lookup(name) === undefined) this.globals.define(name, { kind: "builtin", name }, false);
    }
    this.declareFunctions(program);
    this.declareImpls(program);
    this.declareTopLevelLets(program);
    for (const decl of program.declarations) {
      if (decl.kind === "let_decl") this.checkTopLevelLet(decl);
    }
    for (const decl of program.declarations) {
      if (decl.kind === "fn_decl") this.checkFn(decl);
    }
    this.checkImpls(program);
    for (const decl of program.declarations) {
      if (decl.kind === "test_decl") this.checkBlock(decl.body, this.globals);
    }
    return { diagnostics: this.diagnostics };
  }

  /** Drops a global binding so a REPL entry can rebind it. */
  forget(name: string): void {
    this.globals.remove(name);
  }

  // -- declarations -------------------------------------------------------

  private declareStructs(program: Program): void {
    // First pass: names and type parameters, so fields can reference their
    // own struct (recursive types) and each other.
    const pending = new Set<string>();
    for (const decl of program.declarations) {
      if (decl.kind !== "struct_decl") continue;
      if (this.structs.has(decl.name.name)) {
        this.error("T0012", `struct '${decl.name.name}' is already declared`, decl.name.span);
        continue;
      }
      const params: GenericType[] = decl.typeParams.map((param) => ({
        kind: "generic",
        id: this.nextGenericId++,
        name: param.name,
      }));
      this.structs.set(decl.name.name, { params, fields: new Map() });
      pending.add(decl.name.name);
    }

    // Second pass: field types.
    for (const decl of program.declarations) {
      if (decl.kind !== "struct_decl" || !pending.has(decl.name.name)) continue;
      pending.delete(decl.name.name);
      const info = this.structs.get(decl.name.name);
      if (info === undefined) continue;
      if (info.params.length > 0) {
        this.genericScopes.push(new Map(info.params.map((param) => [param.name, param])));
      }
      for (const field of decl.fields) {
        if (info.fields.has(field.name.name)) {
          this.error("T0012", `duplicate field '${field.name.name}'`, field.name.span);
        }
        info.fields.set(field.name.name, this.resolveTypeExpr(field.type));
      }
      if (info.params.length > 0) this.popGenericScope();
    }
  }

  private registerAliases(program: Program): void {
    for (const decl of program.declarations) {
      if (decl.kind !== "type_alias") continue;
      if (this.aliases.has(decl.name.name)) {
        this.error("T0012", `type alias '${decl.name.name}' is already declared`, decl.name.span);
      }
      this.aliases.set(decl.name.name, decl.aliased);
    }
  }

  private registerTraitNames(program: Program): void {
    for (const decl of program.declarations) {
      if (decl.kind !== "trait_decl") continue;
      if (this.traits.has(decl.name.name)) {
        this.error("T0012", `trait '${decl.name.name}' is already declared`, decl.name.span);
      }
      this.traits.set(decl.name.name, new Map());
    }
  }

  private declareTraitMethods(program: Program): void {
    for (const decl of program.declarations) {
      if (decl.kind !== "trait_decl") continue;
      const methods = this.traits.get(decl.name.name);
      if (methods === undefined) continue;
      for (const method of decl.methods) {
        if (methods.has(method.name.name)) {
          this.error(
            "T0012",
            `method '${method.name.name}' is already declared in trait '${decl.name.name}'`,
            method.name.span,
          );
        }
        const params = method.params.map((param) => this.resolveTypeExpr(param.type));
        const result = method.returnType === null ? this.unifier.fresh() : this.resolveTypeExpr(method.returnType);
        methods.set(method.name.name, { kind: "fn", params, result });
      }
    }
  }

  private registerEnumNames(program: Program): void {
    for (const decl of program.declarations) {
      if (decl.kind !== "enum_decl") continue;
      if (this.enums.has(decl.name.name)) {
        this.error("T0012", `enum '${decl.name.name}' is already declared`, decl.name.span);
      }
      this.enums.set(decl.name.name, new Map());
    }
  }

  private declareEnumVariants(program: Program): void {
    for (const decl of program.declarations) {
      if (decl.kind !== "enum_decl") continue;
      const variants = this.enums.get(decl.name.name);
      if (variants === undefined) continue;
      for (const variant of decl.variants) {
        if (variants.has(variant.name.name)) {
          this.error("T0012", `variant '${variant.name.name}' is already declared`, variant.name.span);
        }
        variants.set(variant.name.name, variant.fields.map((field) => this.resolveTypeExpr(field)));
      }
    }
  }

  private declareVariantConstructors(program: Program): void {
    for (const decl of program.declarations) {
      if (decl.kind !== "enum_decl") continue;
      const enumType: Type = { kind: "enum", name: decl.name.name };
      for (const variant of decl.variants) {
        const fieldTypes = this.enums.get(decl.name.name)?.get(variant.name.name) ?? [];
        const type: Type =
          fieldTypes.length === 0 ? enumType : { kind: "fn", params: fieldTypes, result: enumType };
        if (!this.globals.define(variant.name.name, type, false)) {
          this.error("T0012", `'${variant.name.name}' is already defined`, variant.name.span);
        }
      }
    }
  }

  private declareFunctions(program: Program): void {
    for (const decl of program.declarations) {
      if (decl.kind !== "fn_decl") continue;
      const scope = this.pushGenericScope(decl);
      const params = decl.params.map((param) => this.resolveTypeExpr(param.type));
      const result = decl.returnType === null ? this.unifier.fresh() : this.resolveTypeExpr(decl.returnType);
      this.popGenericScope();
      const type: Type = { kind: "fn", params, result };
      const scheme: TypeScheme | undefined =
        scope === null ? undefined : { ids: [...scope.values()].map((generic) => generic.id), type };
      if (!this.globals.define(decl.name.name, type, false, scheme)) {
        this.error("T0012", `'${decl.name.name}' is already defined`, decl.name.span);
      }
    }
  }

  /** Pushes a generic scope for `decl`'s type parameters, or returns null. */
  private pushGenericScope(decl: FnDecl): Map<string, GenericType> | null {
    if (decl.typeParams.length === 0) return null;
    const scope = new Map<string, GenericType>();
    for (const param of decl.typeParams) {
      scope.set(param.name, { kind: "generic", id: this.nextGenericId++, name: param.name });
    }
    this.genericScopes.push(scope);
    return scope;
  }

  private popGenericScope(): void {
    this.genericScopes.pop();
  }

  /** Replaces a scheme's quantified generics with fresh inference variables. */
  private instantiate(scheme: TypeScheme): Type {
    const substitution = new Map<number, Type>();
    for (const id of scheme.ids) substitution.set(id, this.unifier.fresh());
    return substituteGenerics(scheme.type, substitution);
  }

  /** Pre-declares top-level lets so functions and later lets can reference them. */
  private declareTopLevelLets(program: Program): void {
    for (const decl of program.declarations) {
      if (decl.kind !== "let_decl") continue;
      const type = decl.typeAnnotation !== null ? this.resolveTypeExpr(decl.typeAnnotation) : this.unifier.fresh();
      if (!this.globals.define(decl.name.name, type, !decl.isConst)) {
        this.error("T0012", `'${decl.name.name}' is already defined`, decl.name.span);
      }
    }
  }

  private checkTopLevelLet(decl: LetDecl): void {
    const binding = this.globals.lookup(decl.name.name);
    if (binding === undefined) return;
    const valueType = this.inferExpr(decl.initializer, this.globals);
    if (!this.unifier.unify(binding.type, valueType)) {
      this.mismatch(binding.type, valueType, decl.initializer.span);
    }
  }

  private checkFn(decl: FnDecl): void {
    const binding = this.globals.lookup(decl.name.name);
    if (binding === undefined) return;
    this.checkDeclaredFn(decl, binding.type, binding.scheme);
  }

  private checkDeclaredFn(decl: FnDecl, signature: Type, scheme: TypeScheme | undefined): void {
    if (signature.kind !== "fn") return;
    if (scheme === undefined) {
      this.checkFunctionBody(decl, signature, this.globals);
      return;
    }
    const scope = new Map<string, Type>();
    decl.typeParams.forEach((param, i) => {
      const id = scheme.ids[i];
      if (id !== undefined) scope.set(param.name, { kind: "generic", id, name: param.name });
    });
    this.genericScopes.push(scope);
    this.checkFunctionBody(decl, signature, this.globals);
    this.popGenericScope();
  }

  private declareImpls(program: Program): void {
    for (const decl of program.declarations) {
      if (decl.kind !== "impl_block") continue;
      if (!this.structs.has(decl.typeName.name) && !this.enums.has(decl.typeName.name)) {
        this.error("T0003", `unknown type '${decl.typeName.name}'`, decl.typeName.span);
        continue;
      }
      if (decl.traitName !== null) {
        const trait = this.traits.get(decl.traitName.name);
        if (trait === undefined) {
          this.error("T0003", `unknown trait '${decl.traitName.name}'`, decl.traitName.span);
        } else {
          const implType: Type = this.structs.has(decl.typeName.name)
            ? { kind: "struct", name: decl.typeName.name, args: [] }
            : { kind: "enum", name: decl.typeName.name };
          for (const [methodName, traitSignature] of trait) {
            const implemented = decl.methods.find((method) => method.name.name === methodName);
            if (implemented === undefined) {
              this.error(
                "T0019",
                `missing method '${methodName}' from trait '${decl.traitName.name}'`,
                decl.typeName.span,
              );
              continue;
            }
            if (implemented.params.length !== traitSignature.params.length) {
              this.error(
                "T0019",
                `method '${methodName}' must take ${traitSignature.params.length} parameter(s)`,
                implemented.name.span,
              );
              continue;
            }
            const selfType = this.resolveTypeExpr(implemented.params[0]!.type);
            if (!this.unifier.unify(selfType, implType)) {
              this.error(
                "T0019",
                `first parameter of '${methodName}' must be '${decl.typeName.name}'`,
                implemented.params[0]!.span,
              );
            }
            for (let i = 1; i < traitSignature.params.length; i++) {
              const traitParam = this.unifier.resolve(traitSignature.params[i]!);
              if (traitParam.kind === "trait") continue;
              const implParam = this.resolveTypeExpr(implemented.params[i]!.type);
              if (!this.unifier.unify(traitParam, implParam)) {
                this.error(
                  "T0019",
                  `parameter ${i + 1} of '${methodName}' does not match trait '${decl.traitName.name}'`,
                  implemented.params[i]!.span,
                );
              }
            }
            if (implemented.returnType !== null) {
              const traitResult = this.unifier.resolve(traitSignature.result);
              if (traitResult.kind !== "trait") {
                const implResult = this.resolveTypeExpr(implemented.returnType);
                if (!this.unifier.unify(traitResult, implResult)) {
                  this.error(
                    "T0019",
                    `return type of '${methodName}' does not match trait '${decl.traitName.name}'`,
                    implemented.returnType.span,
                  );
                }
              }
            }
          }
          const implementedTraits = this.implementations.get(decl.typeName.name) ?? new Set<string>();
          this.implementations.set(decl.typeName.name, implementedTraits);
          implementedTraits.add(decl.traitName.name);
        }
      }
      const methods = this.methods.get(decl.typeName.name) ?? new Map<string, MethodInfo>();
      this.methods.set(decl.typeName.name, methods);
      for (const method of decl.methods) {
        if (methods.has(method.name.name)) {
          this.error(
            "T0012",
            `method '${method.name.name}' is already defined for '${decl.typeName.name}'`,
            method.name.span,
          );
          continue;
        }
        const scope = this.pushGenericScope(method);
        const params = method.params.map((param) => this.resolveTypeExpr(param.type));
        const result = method.returnType === null ? this.unifier.fresh() : this.resolveTypeExpr(method.returnType);
        this.popGenericScope();
        const signature: FnType = { kind: "fn", params, result };
        const scheme: TypeScheme | undefined =
          scope === null ? undefined : { ids: [...scope.values()].map((generic) => generic.id), type: signature };
        methods.set(method.name.name, scheme === undefined ? { type: signature } : { type: signature, scheme });
        if (!this.globals.define(mangledName(decl.typeName.name, method.name.name), signature, false, scheme)) {
          this.error("T0012", `'${method.name.name}' is already defined`, method.name.span);
        }
      }
    }
  }

  private checkImpls(program: Program): void {
    for (const decl of program.declarations) {
      if (decl.kind !== "impl_block") continue;
      for (const method of decl.methods) {
        const binding = this.globals.lookup(mangledName(decl.typeName.name, method.name.name));
        if (binding === undefined) continue;
        this.checkDeclaredFn(method, binding.type, binding.scheme);
      }
    }
  }

  /** Function declared inside a block: a local (closure-producing) binding. */
  private checkNestedFn(decl: FnDecl, env: TypeEnv): void {
    const scope = this.pushGenericScope(decl);
    const params = decl.params.map((param) => this.resolveTypeExpr(param.type));
    const result = decl.returnType === null ? this.unifier.fresh() : this.resolveTypeExpr(decl.returnType);
    const type: Type = { kind: "fn", params, result };
    const scheme: TypeScheme | undefined =
      scope === null ? undefined : { ids: [...scope.values()].map((generic) => generic.id), type };
    if (!env.define(decl.name.name, type, false, scheme)) {
      this.error("T0012", `'${decl.name.name}' is already defined in this scope`, decl.name.span);
    }
    this.checkFunctionBody(decl, type, env);
    this.popGenericScope();
  }

  private checkFunctionBody(decl: FnDecl, signature: FnType, parent: TypeEnv): void {
    this.checkCallableBody(decl.params, decl.returnType, decl.body, signature, parent);
  }

  private checkCallableBody(
    params: readonly Param[],
    returnType: TypeExpr | null,
    body: Block,
    signature: FnType,
    parent: TypeEnv,
  ): void {
    const env = new TypeEnv(parent);
    params.forEach((param, i) => {
      env.define(param.name.name, signature.params[i] ?? ERROR, false);
    });
    const previousReturn = this.currentReturn;
    const previousLoopDepth = this.loopDepth;
    this.currentReturn = signature.result;
    this.loopDepth = 0;
    this.checkBlock(body, env);
    this.loopDepth = previousLoopDepth;
    this.currentReturn = previousReturn;
    if (returnType === null && this.unifier.resolve(signature.result).kind === "var") {
      this.unifier.unify(signature.result, UNIT_TYPE);
    }
  }

  private checkLet(decl: LetDecl, env: TypeEnv): void {
    const valueType = this.inferExpr(decl.initializer, env);
    let bindingType = valueType;
    if (decl.typeAnnotation !== null) {
      const declared = this.resolveTypeExpr(decl.typeAnnotation);
      if (!this.isAssignable(declared, valueType)) {
        this.mismatch(declared, valueType, decl.initializer.span);
      }
      bindingType = declared;
    }
    if (!env.define(decl.name.name, bindingType, !decl.isConst)) {
      this.error("T0012", `'${decl.name.name}' is already defined in this scope`, decl.name.span);
    }
  }

  // -- statements ---------------------------------------------------------

  private checkBlock(block: Block, parent: TypeEnv): void {
    const env = new TypeEnv(parent);
    for (const stmt of block.statements) this.checkStmt(stmt, env);
  }

  private checkStmt(stmt: Stmt, env: TypeEnv): void {
    switch (stmt.kind) {
      case "let_decl":
        this.checkLet(stmt, env);
        return;
      case "fn_decl":
        this.checkNestedFn(stmt, env);
        return;
      case "block":
        this.checkBlock(stmt, env);
        return;
      case "if_stmt": {
        const condition = this.inferExpr(stmt.condition, env);
        this.expectBool(condition, stmt.condition.span);
        this.checkBlock(stmt.thenBranch, this.narrowedEnv(stmt.condition, env, "then"));
        if (stmt.elseBranch !== null) {
          const elseEnv = this.narrowedEnv(stmt.condition, env, "else");
          if (stmt.elseBranch.kind === "if_stmt") this.checkStmt(stmt.elseBranch, elseEnv);
          else this.checkBlock(stmt.elseBranch, elseEnv);
        }
        // `if x == nil { return; }` means x is non-nil afterwards.
        if (this.blockExits(stmt.thenBranch)) this.refineAfterCondition(stmt.condition, env);
        return;
      }
      case "while_stmt": {
        const condition = this.inferExpr(stmt.condition, env);
        this.expectBool(condition, stmt.condition.span);
        this.loopDepth += 1;
        this.checkBlock(stmt.body, env);
        this.loopDepth -= 1;
        return;
      }
      case "for_stmt": {
        const iterable = this.unifier.resolve(this.inferExpr(stmt.iterable, env));
        let element: Type;
        if (stmt.rangeEnd !== null) {
          if (!this.unifier.unify(iterable, INT)) this.mismatch(INT, iterable, stmt.iterable.span);
          const end = this.inferExpr(stmt.rangeEnd, env);
          if (!this.unifier.unify(end, INT)) this.mismatch(INT, end, stmt.rangeEnd.span);
          element = INT;
        } else if (iterable.kind === "array") {
          element = iterable.element;
        } else if (iterable.kind === "var") {
          element = this.unifier.fresh();
          this.unifier.unify(iterable, { kind: "array", element });
        } else {
          this.error("T0010", `cannot iterate over ${showType(iterable)}`, stmt.iterable.span);
          element = ERROR;
        }
        const loopEnv = new TypeEnv(env);
        loopEnv.define(stmt.name.name, element, true);
        this.loopDepth += 1;
        this.checkBlock(stmt.body, loopEnv);
        this.loopDepth -= 1;
        return;
      }
      case "break_stmt":
      case "continue_stmt":
        if (this.loopDepth === 0) {
          this.error("T0014", `'${stmt.kind === "break_stmt" ? "break" : "continue"}' outside of a loop`, stmt.span);
        }
        return;
      case "throw_stmt":
        this.inferExpr(stmt.value, env);
        return;
      case "try_stmt": {
        this.checkBlock(stmt.body, env);
        const catchEnv = new TypeEnv(env);
        catchEnv.define(stmt.errorName.name, this.unifier.fresh(), false);
        this.checkBlock(stmt.handler, catchEnv);
        return;
      }
      case "return_stmt": {
        if (this.currentReturn === null) {
          this.error("T0011", "'return' outside of a function", stmt.span);
          return;
        }
        const valueType = stmt.value === null ? UNIT_TYPE : this.inferExpr(stmt.value, env);
        if (!this.isAssignable(this.currentReturn, valueType)) {
          this.mismatch(this.currentReturn, valueType, stmt.value?.span ?? stmt.span);
        }
        return;
      }
      case "expr_stmt":
        this.inferExpr(stmt.expression, env);
        return;
    }
  }

  // -- expressions --------------------------------------------------------

  private inferExpr(expr: Expr, env: TypeEnv): Type {
    switch (expr.kind) {
      case "int_lit":
        return INT;
      case "float_lit":
        return FLOAT;
      case "string_lit":
        return STRING;
      case "bool_lit":
        return BOOL;
      case "nil_lit":
        return { kind: "optional", inner: this.unifier.fresh() };
      case "ident_expr": {
        const binding = env.lookup(expr.name);
        if (binding === undefined) {
          this.error("T0002", `undefined variable '${expr.name}'`, expr.span);
          return ERROR;
        }
        return binding.scheme === undefined ? binding.type : this.instantiate(binding.scheme);
      }
      case "paren":
        return this.inferExpr(expr.expression, env);
      case "unary": {
        const operand = this.unifier.resolve(this.inferExpr(expr.operand, env));
        if (expr.op === "not") {
          if (!this.unifier.unify(operand, BOOL)) this.mismatch(BOOL, operand, expr.operand.span);
          return BOOL;
        }
        if (operand.kind === "int") return INT;
        if (operand.kind === "float") return FLOAT;
        if (operand.kind === "var") {
          this.unifier.unify(operand, INT);
          return INT;
        }
        this.error("T0009", `cannot negate ${showType(operand)}`, expr.span);
        return ERROR;
      }
      case "binary":
        return this.inferBinary(expr, env);
      case "call":
        return this.inferCall(expr, env);
      case "index": {
        const object = this.unifier.resolve(this.inferExpr(expr.object, env));
        const indexType = this.inferExpr(expr.index, env);
        if (!this.unifier.unify(indexType, INT)) this.mismatch(INT, indexType, expr.index.span);
        if (object.kind === "tuple") {
          if (expr.index.kind !== "int_lit") {
            this.error("T0010", "tuple index must be an integer literal", expr.index.span);
            return ERROR;
          }
          const element = object.elements[expr.index.value];
          if (element === undefined) {
            this.error(
              "T0010",
              `tuple index ${expr.index.value} out of bounds for tuple of length ${object.elements.length}`,
              expr.index.span,
            );
            return ERROR;
          }
          return element;
        }
        if (object.kind === "array") return object.element;
        if (object.kind === "optional") {
          this.error("T0018", `cannot index ${showType(object)}: value may be nil`, expr.object.span);
          return ERROR;
        }
        if (object.kind === "var") {
          const element = this.unifier.fresh();
          this.unifier.unify(object, { kind: "array", element });
          return element;
        }
        this.error("T0010", `cannot index ${showType(object)}`, expr.object.span);
        return ERROR;
      }
      case "field": {
        const object = this.unifier.resolve(this.inferExpr(expr.object, env));
        if (object.kind === "trait") {
          const method = this.traits.get(object.name)?.get(expr.field.name);
          if (method === undefined) {
            this.error("T0007", `trait '${object.name}' has no method '${expr.field.name}'`, expr.field.span);
            return ERROR;
          }
          return { kind: "fn", params: method.params.slice(1), result: method.result };
        }
        if (object.kind === "struct") {
          const fieldType = this.structField(object, expr.field.name);
          if (fieldType !== undefined) return fieldType;
        }
        if (object.kind === "struct" || object.kind === "enum") {
          const method = this.methods.get(object.name)?.get(expr.field.name);
          if (method !== undefined) {
            const full = method.scheme === undefined ? method.type : this.instantiate(method.scheme);
            if (full.kind === "fn" && full.params.length > 0) {
              return { kind: "fn", params: full.params.slice(1), result: full.result };
            }
          }
          this.error(
            "T0007",
            `${object.kind === "struct" ? "struct" : "enum"} '${object.name}' has no field or method '${expr.field.name}'`,
            expr.field.span,
          );
          return ERROR;
        }
        if (object.kind === "optional") {
          this.error("T0018", `cannot access field on ${showType(object)}: value may be nil`, expr.object.span);
          return ERROR;
        }
        this.error("T0007", `cannot access field on ${showType(object)}`, expr.object.span);
        return ERROR;
      }
      case "array_lit": {
        const element = this.unifier.fresh();
        for (const item of expr.elements) {
          const itemType = this.inferExpr(item, env);
          if (!this.unifier.unify(element, itemType)) this.mismatch(element, itemType, item.span);
        }
        return { kind: "array", element: this.unifier.resolve(element) };
      }
      case "tuple_expr":
        return { kind: "tuple", elements: expr.elements.map((element) => this.inferExpr(element, env)) };
      case "struct_lit": {
        const info = this.structs.get(expr.typeName.name);
        if (info === undefined) {
          this.error("T0003", `unknown struct '${expr.typeName.name}'`, expr.typeName.span);
          for (const init of expr.fields) this.inferExpr(init.value, env);
          return ERROR;
        }
        const substitution = new Map<number, Type>();
        for (const param of info.params) substitution.set(param.id, this.unifier.fresh());
        for (const init of expr.fields) {
          const fieldType = info.fields.get(init.name.name);
          if (fieldType === undefined) {
            this.error("T0007", `struct '${expr.typeName.name}' has no field '${init.name.name}'`, init.name.span);
            this.inferExpr(init.value, env);
            continue;
          }
          const instantiated = substituteGenerics(fieldType, substitution);
          const valueType = this.inferExpr(init.value, env);
          if (!this.isAssignable(instantiated, valueType)) this.mismatch(instantiated, valueType, init.value.span);
        }
        for (const name of info.fields.keys()) {
          if (!expr.fields.some((init) => init.name.name === name)) {
            this.error("T0007", `missing field '${name}' in '${expr.typeName.name}' literal`, expr.span);
          }
        }
        return {
          kind: "struct",
          name: expr.typeName.name,
          args: info.params.map((param) => this.unifier.resolve(substitution.get(param.id)!)),
        };
      }
      case "assign":
        return this.inferAssign(expr, env);
      case "fn_expr": {
        const params = expr.params.map((param) => this.resolveTypeExpr(param.type));
        const result = expr.returnType === null ? this.unifier.fresh() : this.resolveTypeExpr(expr.returnType);
        const signature: FnType = { kind: "fn", params, result };
        this.checkCallableBody(expr.params, expr.returnType, expr.body, signature, env);
        return signature;
      }
      case "match_expr":
        return this.inferMatch(expr, env);
      case "error_expr":
        return ERROR;
    }
  }

  private inferBinary(expr: BinaryExpr, env: TypeEnv): Type {
    const op = expr.op;
    if (op === "and" || op === "or") {
      const left = this.inferExpr(expr.left, env);
      this.expectBool(left, expr.left.span);
      const right = this.inferExpr(expr.right, env);
      this.expectBool(right, expr.right.span);
      return BOOL;
    }

    const left = this.unifier.resolve(this.inferExpr(expr.left, env));
    const right = this.unifier.resolve(this.inferExpr(expr.right, env));
    if (left.kind === "error" || right.kind === "error") return ERROR;

    switch (op) {
      case "add":
        if (left.kind === "string" && right.kind === "string") return STRING;
        if (left.kind === "string" && right.kind === "var") {
          this.unifier.unify(right, STRING);
          return STRING;
        }
        if (right.kind === "string" && left.kind === "var") {
          this.unifier.unify(left, STRING);
          return STRING;
        }
        return this.numericResult(op, left, right, expr.span);
      case "sub":
      case "mul":
      case "div":
        return this.numericResult(op, left, right, expr.span);
      case "mod":
        if (left.kind === "int" && right.kind === "int") return INT;
        if (left.kind === "var" && right.kind === "var") return INT;
        if (left.kind === "var" && right.kind === "int") {
          this.unifier.unify(left, INT);
          return INT;
        }
        if (right.kind === "var" && left.kind === "int") {
          this.unifier.unify(right, INT);
          return INT;
        }
        this.error("T0009", `cannot apply '%' to ${showType(left)} and ${showType(right)}`, expr.span);
        return ERROR;
      case "eq":
      case "neq":
        if (!(isNumericType(left) && isNumericType(right))) {
          if (!this.unifier.unify(left, right)) {
            this.error("T0009", `cannot compare ${showType(left)} and ${showType(right)}`, expr.span);
          }
        }
        return BOOL;
      case "lt":
      case "le":
      case "gt":
      case "ge": {
        if (isNumericType(left) && isNumericType(right)) return BOOL;
        if (left.kind === "string" && right.kind === "string") return BOOL;
        if (left.kind === "var" && right.kind === "var") {
          this.unifier.unify(left, right);
          return BOOL;
        }
        if (left.kind === "var") {
          this.unifier.unify(left, right);
          return BOOL;
        }
        if (right.kind === "var") {
          this.unifier.unify(right, left);
          return BOOL;
        }
        this.error("T0009", `cannot compare ${showType(left)} and ${showType(right)}`, expr.span);
        return BOOL;
      }
    }
  }

  private numericResult(op: string, left: Type, right: Type, span: Span): Type {
    if (left.kind === "int" && right.kind === "int") return INT;
    if (isNumericType(left) && isNumericType(right)) return FLOAT;
    if (left.kind === "var" && right.kind === "var") return this.unifier.fresh();
    if (left.kind === "var" && isNumericType(right)) {
      this.unifier.unify(left, right);
      return right;
    }
    if (right.kind === "var" && isNumericType(left)) {
      this.unifier.unify(right, left);
      return left;
    }
    this.error("T0009", `cannot apply '${op}' to ${showType(left)} and ${showType(right)}`, span);
    return ERROR;
  }

  private inferCall(expr: CallExpr, env: TypeEnv): Type {
    const callee = this.unifier.resolve(this.inferExpr(expr.callee, env));
    if (callee.kind === "error") {
      for (const arg of expr.args) this.inferExpr(arg, env);
      return ERROR;
    }
    if (callee.kind === "builtin") return this.inferBuiltinCall(callee.name, expr, env);
    if (callee.kind === "fn") {
      if (callee.params.length !== expr.args.length) {
        this.error("T0004", `expected ${callee.params.length} argument(s), got ${expr.args.length}`, expr.span);
      }
      const count = Math.min(callee.params.length, expr.args.length);
      for (let i = 0; i < count; i++) {
        const argType = this.inferExpr(expr.args[i]!, env);
        const paramType = callee.params[i]!;
        if (!this.isAssignable(paramType, argType)) this.mismatch(paramType, argType, expr.args[i]!.span);
      }
      for (let i = count; i < expr.args.length; i++) this.inferExpr(expr.args[i]!, env);
      return callee.result;
    }
    if (callee.kind === "var") {
      const params = expr.args.map(() => this.unifier.fresh());
      const result = this.unifier.fresh();
      if (this.unifier.unify(callee, { kind: "fn", params, result })) {
        expr.args.forEach((arg, i) => {
          const argType = this.inferExpr(arg, env);
          this.unifier.unify(params[i]!, argType);
        });
        return result;
      }
    }
    this.error("T0005", `cannot call a value of type ${showType(callee)}`, expr.span);
    for (const arg of expr.args) this.inferExpr(arg, env);
    return ERROR;
  }

  private inferBuiltinCall(name: string, expr: CallExpr, env: TypeEnv): Type {
    const argTypes = expr.args.map((arg) => this.inferExpr(arg, env));
    if (name === "print") return UNIT_TYPE;
    if (name === "len") {
      if (argTypes.length !== 1) {
        this.error("T0004", `len expects 1 argument, got ${argTypes.length}`, expr.span);
        return INT;
      }
      const arg = this.unifier.resolve(argTypes[0]!);
      if (arg.kind === "array" || arg.kind === "string" || arg.kind === "var") return INT;
      this.error("T0009", `len expects an array or string, got ${showType(arg)}`, expr.span);
      return INT;
    }
    if (name === "str") {
      if (argTypes.length !== 1) {
        this.error("T0004", `str expects 1 argument, got ${argTypes.length}`, expr.span);
      }
      return STRING;
    }
    if (name === "abs") {
      if (argTypes.length !== 1) {
        this.error("T0004", `abs expects 1 argument, got ${argTypes.length}`, expr.span);
        return INT;
      }
      const arg = this.unifier.resolve(argTypes[0]!);
      if (arg.kind === "int" || arg.kind === "float") return arg;
      if (arg.kind === "var") {
        this.unifier.unify(arg, INT);
        return INT;
      }
      this.error("T0009", `abs expects a number, got ${showType(arg)}`, expr.span);
      return INT;
    }

    switch (name) {
      case "assert": {
        if (expr.args.length < 1 || expr.args.length > 2) {
          this.error("T0004", `expected 1 or 2 argument(s), got ${expr.args.length}`, expr.span);
        }
        this.expectType(argTypes[0], BOOL, expr.args[0]?.span ?? expr.span);
        return UNIT_TYPE;
      }
      case "upper":
      case "lower":
      case "trim":
        this.requireArgs(1, expr);
        this.expectType(argTypes[0], STRING, expr.args[0]?.span ?? expr.span);
        return STRING;
      case "find":
        this.requireArgs(2, expr);
        return INT;
      case "split":
        this.requireArgs(2, expr);
        return { kind: "array", element: STRING };
      case "join":
        this.requireArgs(2, expr);
        return STRING;
      case "substring":
        this.requireArgs(3, expr);
        return STRING;
      case "push": {
        this.requireArgs(2, expr);
        const element = this.unifier.fresh();
        this.expectType(argTypes[0], { kind: "array", element }, expr.args[0]?.span ?? expr.span);
        this.expectType(argTypes[1], element, expr.args[1]?.span ?? expr.span);
        return UNIT_TYPE;
      }
      case "pop": {
        this.requireArgs(1, expr);
        const element = this.unifier.fresh();
        this.expectType(argTypes[0], { kind: "array", element }, expr.args[0]?.span ?? expr.span);
        return { kind: "optional", inner: element };
      }
      case "slice":
      case "sort": {
        this.requireArgs(name === "slice" ? 3 : 1, expr);
        const element = this.unifier.fresh();
        this.expectType(argTypes[0], { kind: "array", element }, expr.args[0]?.span ?? expr.span);
        return { kind: "array", element };
      }
      case "sqrt":
        this.requireArgs(1, expr);
        return FLOAT;
      case "floor":
        this.requireArgs(1, expr);
        return INT;
      case "min":
      case "max": {
        this.requireArgs(2, expr);
        const a = this.unifier.resolve(argTypes[0] ?? ERROR);
        const b = this.unifier.resolve(argTypes[1] ?? ERROR);
        return this.numericResult(name, a, b, expr.span);
      }
      case "random":
        this.requireArgs(0, expr);
        return FLOAT;
      case "seedRandom":
        this.requireArgs(1, expr);
        return UNIT_TYPE;
      case "readLine":
        this.requireArgs(0, expr);
        return { kind: "optional", inner: STRING };
      case "readInt":
        this.requireArgs(0, expr);
        return { kind: "optional", inner: INT };
      case "readLine":
        this.requireArgs(0, expr);
        return { kind: "optional", inner: STRING };
      case "readInt":
        this.requireArgs(0, expr);
        return { kind: "optional", inner: INT };
      default:
        return UNIT_TYPE;
    }
  }

  private requireArgs(count: number, expr: CallExpr): void {
    if (expr.args.length === count) return;
    this.error("T0004", `expected ${count} argument(s), got ${expr.args.length}`, expr.span);
  }

  private expectType(actual: Type | undefined, expected: Type, span: Span): void {
    if (actual === undefined) return;
    if (!this.isAssignable(expected, actual)) this.mismatch(expected, actual, span);
  }

  private inferAssign(expr: AssignExpr, env: TypeEnv): Type {
    const valueType = this.inferExpr(expr.value, env);
    const target = expr.target;
    if (target.kind === "ident_expr") {
      const binding = env.lookup(target.name);
      if (binding === undefined) {
        this.error("T0002", `undefined variable '${target.name}'`, target.span);
        return valueType;
      }
      if (!binding.mutable) {
        this.error("T0006", `cannot assign to immutable binding '${target.name}'`, target.span);
      }
      if (!this.isAssignable(binding.type, valueType)) this.mismatch(binding.type, valueType, expr.value.span);
      return valueType;
    }
    if (target.kind === "index") {
      const object = this.unifier.resolve(this.inferExpr(target.object, env));
      const indexType = this.inferExpr(target.index, env);
      if (!this.unifier.unify(indexType, INT)) this.mismatch(INT, indexType, target.index.span);
      if (object.kind === "tuple") {
        if (target.index.kind !== "int_lit") {
          this.error("T0010", "tuple index must be an integer literal", target.index.span);
          return valueType;
        }
        const element = object.elements[target.index.value];
        if (element === undefined) {
          this.error("T0010", `tuple index ${target.index.value} out of bounds`, target.index.span);
          return valueType;
        }
        if (!this.isAssignable(element, valueType)) this.mismatch(element, valueType, expr.value.span);
        return valueType;
      }
      if (object.kind === "array") {
        if (!this.isAssignable(object.element, valueType)) this.mismatch(object.element, valueType, expr.value.span);
        return valueType;
      }
      this.error("T0010", `cannot index ${showType(object)}`, target.object.span);
      return valueType;
    }
    if (target.kind === "field") {
      const object = this.unifier.resolve(this.inferExpr(target.object, env));
      if (object.kind === "struct") {
        const fieldType = this.structField(object, target.field.name);
        if (fieldType === undefined) {
          this.error("T0007", `struct '${object.name}' has no field '${target.field.name}'`, target.field.span);
          return valueType;
        }
        if (!this.isAssignable(fieldType, valueType)) this.mismatch(fieldType, valueType, expr.value.span);
        return valueType;
      }
      this.error("T0007", `cannot access field on ${showType(object)}`, target.object.span);
      return valueType;
    }
    this.error("T0013", "invalid assignment target", target.span);
    return valueType;
  }

  // -- match ---------------------------------------------------------------

  private inferMatch(expr: MatchExpr, env: TypeEnv): Type {
    const scrutinee = this.inferExpr(expr.scrutinee, env);
    const result = this.unifier.fresh();
    const covered = new Set<string>();
    let irrefutable = false;

    for (const arm of expr.arms) {
      const bindings = new Map<string, Type>();
      this.checkPatternInto(arm.pattern, scrutinee, env, covered, bindings);

      const armEnv = new TypeEnv(env);
      for (const [name, type] of bindings) armEnv.define(name, type, false);
      const bodyType = this.inferExpr(arm.body, armEnv);
      if (!this.unifier.unify(result, bodyType)) this.mismatch(result, bodyType, arm.body.span);

      if (arm.pattern.kind === "wildcard_pattern") irrefutable = true;
      if (arm.pattern.kind === "ident_pattern") {
        const fields = this.enumVariant(scrutinee, arm.pattern.name.name);
        if (fields === undefined || arm.pattern.name.name === "_") irrefutable = true;
      }
    }

    if (!irrefutable) {
      const resolved = this.unifier.resolve(scrutinee);
      if (resolved.kind === "enum") {
        const variants = this.enums.get(resolved.name);
        const missing = [...(variants?.keys() ?? [])].filter((variant) => !covered.has(variant));
        if (missing.length > 0) {
          this.error("T0015", `non-exhaustive match: missing ${missing.join(", ")}`, expr.span);
        }
      } else {
        this.error("T0015", "match on this type requires a wildcard '_' arm", expr.span);
      }
    }

    return result;
  }

  private checkPatternInto(
    pattern: Pattern,
    expected: Type,
    env: TypeEnv,
    covered: Set<string>,
    bindings: Map<string, Type>,
  ): void {
    switch (pattern.kind) {
      case "wildcard_pattern":
        return;
      case "literal_pattern": {
        const literalType = this.inferExpr(pattern.literal, env);
        if (!this.unifier.unify(expected, literalType)) this.mismatch(expected, literalType, pattern.span);
        return;
      }
      case "ident_pattern": {
        const fields = this.enumVariant(expected, pattern.name.name);
        if (fields !== undefined) {
          covered.add(pattern.name.name);
          if (fields.length > 0) {
            this.error("T0016", `variant '${pattern.name.name}' requires ${fields.length} field(s)`, pattern.span);
          }
          return;
        }
        if (pattern.name.name === "_") return;
        this.bind(bindings, pattern.name.name, expected, pattern.span);
        return;
      }
      case "variant_pattern": {
        const fields = this.enumVariant(expected, pattern.name.name);
        if (fields === undefined) {
          this.error("T0016", `'${pattern.name.name}' is not a variant of ${showType(this.unifier.resolve(expected))}`, pattern.span);
          return;
        }
        covered.add(pattern.name.name);
        if (fields.length !== pattern.args.length) {
          this.error(
            "T0016",
            `variant '${pattern.name.name}' expects ${fields.length} field(s), got ${pattern.args.length}`,
            pattern.span,
          );
        }
        const count = Math.min(fields.length, pattern.args.length);
        for (let i = 0; i < count; i++) {
          this.checkPatternInto(pattern.args[i]!, fields[i]!, env, covered, bindings);
        }
        return;
      }
    }
  }

  private bind(bindings: Map<string, Type>, name: string, type: Type, span: Span): void {
    if (bindings.has(name)) this.error("T0017", `'${name}' is bound more than once in this pattern`, span);
    else bindings.set(name, type);
  }

  /** Field type of a struct instance, with its type arguments substituted. */
  private structField(type: StructType, field: string): Type | undefined {
    const info = this.structs.get(type.name);
    const fieldType = info?.fields.get(field);
    if (fieldType === undefined || info === undefined) return fieldType;
    const substitution = new Map<number, Type>();
    info.params.forEach((param, i) => substitution.set(param.id, type.args[i] ?? this.unifier.fresh()));
    return substituteGenerics(fieldType, substitution);
  }

  /** Field types of `name` if it is a variant of the enum type, else undefined. */
  private enumVariant(type: Type, name: string): readonly Type[] | undefined {
    const resolved = this.unifier.resolve(type);
    if (resolved.kind !== "enum") return undefined;
    return this.enums.get(resolved.name)?.get(name);
  }

  /**
   * Refines `x` from `T?` to `T` in the branch where `x != nil` holds
   * (or where `x == nil` is false).
   */
  private narrowedEnv(condition: Expr, env: TypeEnv, branch: "then" | "else"): TypeEnv {
    if (condition.kind !== "binary") return env;
    const { op, left, right } = condition;
    if (op !== "eq" && op !== "neq") return env;
    const nonNilBranch = op === "neq" ? "then" : "else";
    if (branch !== nonNilBranch) return env;

    let ident: Extract<Expr, { kind: "ident_expr" }> | null = null;
    if (left.kind === "ident_expr" && right.kind === "nil_lit") ident = left;
    else if (right.kind === "ident_expr" && left.kind === "nil_lit") ident = right;
    if (ident === null) return env;

    const binding = env.lookup(ident.name);
    if (binding === undefined) return env;
    const resolved = this.unifier.resolve(binding.type);
    if (resolved.kind !== "optional") return env;

    const refined = new TypeEnv(env);
    refined.define(ident.name, resolved.inner, true);
    return refined;
  }

  /** True when a block always exits (return/throw) on its last statement. */
  private blockExits(block: Block): boolean {
    const last = block.statements[block.statements.length - 1];
    return last !== undefined && this.stmtExits(last);
  }

  private stmtExits(stmt: Stmt): boolean {
    switch (stmt.kind) {
      case "return_stmt":
      case "throw_stmt":
      case "break_stmt":
      case "continue_stmt":
        return true;
      case "block":
        return this.blockExits(stmt);
      case "if_stmt":
        return stmt.elseBranch !== null && this.blockExits(stmt.thenBranch) && this.stmtExits(stmt.elseBranch);
      default:
        return false;
    }
  }

  /** After `if x == nil { ... }` exits, narrows x below the if. */
  private refineAfterCondition(condition: Expr, env: TypeEnv): void {
    if (condition.kind !== "binary") return;
    const { op, left, right } = condition;
    if (op !== "eq" && op !== "neq") return;
    let ident: Extract<Expr, { kind: "ident_expr" }> | null = null;
    if (left.kind === "ident_expr" && right.kind === "nil_lit") ident = left;
    else if (right.kind === "ident_expr" && left.kind === "nil_lit") ident = right;
    if (ident === null) return;
    const binding = env.lookup(ident.name);
    if (binding === undefined) return;
    const resolved = this.unifier.resolve(binding.type);
    if (resolved.kind !== "optional") return;
    // Reaching this point means the condition was false; only `x == nil`
    // being false tells us something useful (`x != nil` being false does not).
    if (op === "eq") env.refine(ident.name, resolved.inner);
  }

  // -- helpers --------------------------------------------------------------

  private resolveTypeExpr(type: TypeExpr): Type {
    switch (type.kind) {
      case "named_type": {
        for (let i = this.genericScopes.length - 1; i >= 0; i--) {
          const generic = this.genericScopes[i]?.get(type.name);
          if (generic !== undefined) return generic;
        }
        const alias = this.aliases.get(type.name);
        if (alias !== undefined) {
          if (this.resolvingAliases.has(type.name)) {
            this.error("T0020", `recursive type alias '${type.name}'`, type.span);
            return ERROR;
          }
          this.resolvingAliases.add(type.name);
          const resolved = this.resolveTypeExpr(alias);
          this.resolvingAliases.delete(type.name);
          return resolved;
        }
        switch (type.name) {
          case "int": return INT;
          case "float": return FLOAT;
          case "bool": return BOOL;
          case "string": return STRING;
          case "unit": return UNIT_TYPE;
          default:
            if (this.structs.has(type.name)) {
              const info = this.structs.get(type.name)!;
              const args = type.typeArgs.map((arg) => this.resolveTypeExpr(arg));
              if (args.length !== info.params.length) {
                this.error(
                  "T0003",
                  `struct '${type.name}' expects ${info.params.length} type argument(s), got ${args.length}`,
                  type.span,
                );
                return ERROR;
              }
              return { kind: "struct", name: type.name, args };
            }
            if (this.enums.has(type.name)) return { kind: "enum", name: type.name };
            if (this.traits.has(type.name)) return { kind: "trait", name: type.name };
            this.error("T0003", `unknown type '${type.name}'`, type.span);
            return ERROR;
        }
      }
      case "array_type":
        return { kind: "array", element: this.resolveTypeExpr(type.element) };
      case "fn_type":
        return {
          kind: "fn",
          params: type.params.map((param) => this.resolveTypeExpr(param)),
          result: this.resolveTypeExpr(type.result),
        };
      case "optional_type":
        return { kind: "optional", inner: this.resolveTypeExpr(type.inner) };
      case "tuple_type":
        return { kind: "tuple", elements: type.elements.map((element) => this.resolveTypeExpr(element)) };
    }
  }

  /**
   * True when a value of `source` can be used where `target` is expected:
   * unification, plus the one-way widening `T` -> `T?`.
   */
  private isAssignable(target: Type, source: Type): boolean {
    if (this.unifier.unify(target, source)) return true;
    const resolved = this.unifier.resolve(target);
    if (resolved.kind === "trait") {
      const sourceType = this.unifier.resolve(source);
      if (sourceType.kind === "struct" || sourceType.kind === "enum") {
        return this.implementations.get(sourceType.name)?.has(resolved.name) === true;
      }
      return false;
    }
    if (resolved.kind === "optional") return this.isAssignable(resolved.inner, source);
    return false;
  }

  private expectBool(type: Type, span: Span): void {
    if (!this.unifier.unify(type, BOOL)) {
      this.error("T0008", `expected bool, found ${showType(this.unifier.resolve(type))}`, span);
    }
  }

  private mismatch(expected: Type, actual: Type, span: Span): void {
    this.error(
      "T0001",
      `type mismatch: expected ${showType(this.unifier.resolve(expected))}, found ${showType(this.unifier.resolve(actual))}`,
      span,
    );
  }

  private error(code: string, message: string, span: Span): void {
    this.diagnostics.push(diagnostic(code, message, span));
  }
}

function substituteGenerics(type: Type, substitution: ReadonlyMap<number, Type>): Type {
  switch (type.kind) {
    case "generic":
      return substitution.get(type.id) ?? type;
    case "array":
      return { kind: "array", element: substituteGenerics(type.element, substitution) };
    case "fn":
      return {
        kind: "fn",
        params: type.params.map((param) => substituteGenerics(param, substitution)),
        result: substituteGenerics(type.result, substitution),
      };
    case "struct":
      return { kind: "struct", name: type.name, args: type.args.map((arg) => substituteGenerics(arg, substitution)) };
    case "optional":
      return { kind: "optional", inner: substituteGenerics(type.inner, substitution) };
    default:
      return type;
  }
}

/** Internal global name of a method; '$' cannot appear in source identifiers. */
function mangledName(typeName: string, methodName: string): string {
  return `${typeName}$${methodName}`;
}
