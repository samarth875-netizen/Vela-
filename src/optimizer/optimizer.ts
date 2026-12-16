import type { BinaryOp, Block, Decl, Expr, Program, Stmt, UnaryOp } from "../ast/ast.ts";
import type { Span } from "../span.ts";
import { applyBinary, applyUnary } from "../runtime/ops.ts";
import { VelaRuntimeError } from "../runtime/errors.ts";
import { boolVal, floatVal, intVal, stringVal, type Value } from "../interp/value.ts";

/**
 * AST-level optimization: constant folding, short-circuit simplification,
 * parenthesis removal and dead code elimination after `return`.
 * Semantics are preserved for well-typed programs.
 */
export function optimize(program: Program): Program {
  return { ...program, declarations: program.declarations.map(optimizeDecl) };
}

function optimizeDecl(decl: Decl): Decl {
  switch (decl.kind) {
    case "struct_decl":
      return decl;
    case "enum_decl":
      return decl;
    case "trait_decl":
      return decl;
    case "type_alias":
      return decl;
    case "test_decl":
      return { ...decl, body: optimizeBlock(decl.body) };
    case "impl_block":
      return { ...decl, methods: decl.methods.map((method) => ({ ...method, body: optimizeBlock(method.body) })) };
    case "fn_decl":
      return { ...decl, body: optimizeBlock(decl.body) };
    case "let_decl":
      return { ...decl, initializer: optimizeExpr(decl.initializer) };
  }
}

function optimizeBlock(block: Block): Block {
  const statements: Stmt[] = [];
  for (const stmt of block.statements) {
    const optimized = optimizeStmt(stmt);
    statements.push(optimized);
    if (optimized.kind === "return_stmt") break; // the rest is unreachable
  }
  return { ...block, statements };
}

function optimizeStmt(stmt: Stmt): Stmt {
  switch (stmt.kind) {
    case "let_decl":
      return { ...stmt, initializer: optimizeExpr(stmt.initializer) };
    case "fn_decl":
      return { ...stmt, body: optimizeBlock(stmt.body) };
    case "for_stmt":
      return {
        ...stmt,
        iterable: optimizeExpr(stmt.iterable),
        rangeEnd: stmt.rangeEnd === null ? null : optimizeExpr(stmt.rangeEnd),
        body: optimizeBlock(stmt.body),
      };
    case "break_stmt":
    case "continue_stmt":
      return stmt;
    case "throw_stmt":
      return { ...stmt, value: optimizeExpr(stmt.value) };
    case "try_stmt":
      return { ...stmt, body: optimizeBlock(stmt.body), handler: optimizeBlock(stmt.handler) };
    case "block":
      return optimizeBlock(stmt);
    case "if_stmt":
      return {
        ...stmt,
        condition: optimizeExpr(stmt.condition),
        thenBranch: optimizeBlock(stmt.thenBranch),
        elseBranch:
          stmt.elseBranch === null
            ? null
            : stmt.elseBranch.kind === "if_stmt"
              ? (optimizeStmt(stmt.elseBranch) as typeof stmt.elseBranch)
              : optimizeBlock(stmt.elseBranch),
      };
    case "while_stmt":
      return { ...stmt, condition: optimizeExpr(stmt.condition), body: optimizeBlock(stmt.body) };
    case "return_stmt":
      return { ...stmt, value: stmt.value === null ? null : optimizeExpr(stmt.value) };
    case "expr_stmt":
      return { ...stmt, expression: optimizeExpr(stmt.expression) };
  }
}

function optimizeExpr(expr: Expr): Expr {
  switch (expr.kind) {
    case "int_lit":
    case "float_lit":
    case "string_lit":
    case "bool_lit":
    case "nil_lit":
    case "ident_expr":
    case "error_expr":
      return expr;
    case "paren":
      return optimizeExpr(expr.expression);
    case "unary": {
      const operand = optimizeExpr(expr.operand);
      return foldUnary(expr.op, operand, expr.span) ?? { ...expr, operand };
    }
    case "binary": {
      const left = optimizeExpr(expr.left);
      const right = optimizeExpr(expr.right);
      return foldBinary(expr.op, left, right, expr.span) ?? { ...expr, left, right };
    }
    case "call":
      return { ...expr, callee: optimizeExpr(expr.callee), args: expr.args.map(optimizeExpr) };
    case "index":
      return { ...expr, object: optimizeExpr(expr.object), index: optimizeExpr(expr.index) };
    case "field":
      return { ...expr, object: optimizeExpr(expr.object) };
    case "array_lit":
      return { ...expr, elements: expr.elements.map(optimizeExpr) };
    case "tuple_expr":
      return { ...expr, elements: expr.elements.map(optimizeExpr) };
    case "struct_lit":
      return { ...expr, fields: expr.fields.map((field) => ({ ...field, value: optimizeExpr(field.value) })) };
    case "assign":
      return { ...expr, target: optimizeExpr(expr.target), value: optimizeExpr(expr.value) };
    case "fn_expr":
      return { ...expr, body: optimizeBlock(expr.body) };
    case "match_expr":
      return {
        ...expr,
        scrutinee: optimizeExpr(expr.scrutinee),
        arms: expr.arms.map((arm) => ({ ...arm, body: optimizeExpr(arm.body) })),
      };
  }
}

function foldUnary(op: UnaryOp, operand: Expr, span: Span): Expr | null {
  const value = literalValue(operand);
  if (value === null) return null;
  try {
    return literalExpr(applyUnary(op, value, span), span);
  } catch (error) {
    if (error instanceof VelaRuntimeError) return null; // let it fail at runtime
    throw error;
  }
}

function foldBinary(op: BinaryOp, left: Expr, right: Expr, span: Span): Expr | null {
  if (op === "and" || op === "or") {
    const leftValue = literalValue(left);
    if (leftValue === null || leftValue.kind !== "bool") return null;
    if (op === "and") return leftValue.value ? right : left;
    return leftValue.value ? left : right;
  }
  const leftValue = literalValue(left);
  const rightValue = literalValue(right);
  if (leftValue === null || rightValue === null) return null;
  try {
    return literalExpr(applyBinary(op, leftValue, rightValue, span), span);
  } catch (error) {
    if (error instanceof VelaRuntimeError) return null; // e.g. division by zero: keep it
    throw error;
  }
}

function literalValue(expr: Expr): Value | null {
  switch (expr.kind) {
    case "int_lit": return intVal(expr.value);
    case "float_lit": return floatVal(expr.value);
    case "string_lit": return stringVal(expr.value);
    case "bool_lit": return boolVal(expr.value);
    default: return null;
  }
}

function literalExpr(value: Value, span: Span): Expr | null {
  switch (value.kind) {
    case "int": return { kind: "int_lit", value: value.value, span };
    case "float": return { kind: "float_lit", value: value.value, span };
    case "string": return { kind: "string_lit", value: value.value, span };
    case "bool": return { kind: "bool_lit", value: value.value, span };
    default: return null;
  }
}
