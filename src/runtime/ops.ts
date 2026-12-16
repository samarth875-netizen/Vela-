import type { BinaryOp, UnaryOp } from "../ast/ast.ts";
import type { Span } from "../span.ts";
import {
  boolVal,
  floatVal,
  intVal,
  isNumeric,
  stringVal,
  typeNameOf,
  valuesEqual,
  type Value,
} from "../interp/value.ts";
import { VelaRuntimeError } from "./errors.ts";

/** Caps that keep runaway Vela programs from exhausting host memory. */
export const MAX_STRING_LENGTH = 1_000_000;
export const MAX_ARRAY_LENGTH = 100_000;

/** Shared operator semantics for the interpreter and the VM. */
export function applyUnary(op: UnaryOp, operand: Value, span: Span): Value {
  switch (op) {
    case "neg":
      if (operand.kind === "int") return intVal(-operand.value);
      if (operand.kind === "float") return floatVal(-operand.value);
      throw new VelaRuntimeError(`cannot negate ${typeNameOf(operand)}`, span);
    case "not":
      if (operand.kind === "bool") return boolVal(!operand.value);
      throw new VelaRuntimeError(`cannot apply '!' to ${typeNameOf(operand)}`, span);
  }
}

export function applyBinary(op: BinaryOp, left: Value, right: Value, span: Span): Value {
  switch (op) {
    case "add":
      if (left.kind === "int" && right.kind === "int") return intVal(left.value + right.value);
      if (isNumeric(left) && isNumeric(right)) return floatVal(left.value + right.value);
      if (left.kind === "string" && right.kind === "string") {
        if (left.value.length + right.value.length > MAX_STRING_LENGTH) {
          throw new VelaRuntimeError("string too large", span);
        }
        return stringVal(left.value + right.value);
      }
      throw binaryTypeError(op, left, right, span);
    case "sub":
    case "mul":
      if (left.kind === "int" && right.kind === "int") {
        return intVal(op === "sub" ? left.value - right.value : left.value * right.value);
      }
      if (isNumeric(left) && isNumeric(right)) {
        return floatVal(op === "sub" ? left.value - right.value : left.value * right.value);
      }
      throw binaryTypeError(op, left, right, span);
    case "div":
      if (isNumeric(left) && isNumeric(right)) {
        if (right.value === 0) throw new VelaRuntimeError("division by zero", span);
        if (left.kind === "int" && right.kind === "int") return intVal(Math.trunc(left.value / right.value));
        return floatVal(left.value / right.value);
      }
      throw binaryTypeError(op, left, right, span);
    case "mod":
      if (left.kind === "int" && right.kind === "int") {
        if (right.value === 0) throw new VelaRuntimeError("modulo by zero", span);
        return intVal(left.value % right.value);
      }
      throw binaryTypeError(op, left, right, span);
    case "eq":
      return boolVal(valuesEqual(left, right));
    case "neq":
      return boolVal(!valuesEqual(left, right));
    case "lt":
    case "le":
    case "gt":
    case "ge":
      if (isNumeric(left) && isNumeric(right)) return boolVal(compare(op, left.value, right.value));
      if (left.kind === "string" && right.kind === "string") {
        return boolVal(compare(op, left.value < right.value ? -1 : left.value > right.value ? 1 : 0, 0));
      }
      throw binaryTypeError(op, left, right, span);
    case "and":
    case "or":
      throw new VelaRuntimeError("internal error: short-circuit operator reached applyBinary", span);
  }
}

function compare(op: BinaryOp, a: number, b: number): boolean {
  switch (op) {
    case "lt": return a < b;
    case "le": return a <= b;
    case "gt": return a > b;
    case "ge": return a >= b;
    default: return false;
  }
}

export function opSymbol(op: BinaryOp): string {
  const symbols: Record<BinaryOp, string> = {
    add: "+",
    sub: "-",
    mul: "*",
    div: "/",
    mod: "%",
    eq: "==",
    neq: "!=",
    lt: "<",
    le: "<=",
    gt: ">",
    ge: ">=",
    and: "&&",
    or: "||",
  };
  return symbols[op];
}

function binaryTypeError(op: BinaryOp, left: Value, right: Value, span: Span): VelaRuntimeError {
  return new VelaRuntimeError(
    `cannot apply '${opSymbol(op)}' to ${typeNameOf(left)} and ${typeNameOf(right)}`,
    span,
  );
}
