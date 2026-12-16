import type { Block, Param } from "../ast/ast.ts";
import type { FunctionPrototype } from "../compiler/chunk.ts";
import type { Env } from "./env.ts";

/** Runtime values of the reference interpreter and the VM. */
export type Value =
  | IntValue
  | FloatValue
  | BoolValue
  | StringValue
  | UnitValue
  | ArrayValue
  | StructValue
  | FunctionValue
  | VmFunctionValue
  | BuiltinValue;

export interface IntValue {
  readonly kind: "int";
  readonly value: number;
}

export interface FloatValue {
  readonly kind: "float";
  readonly value: number;
}

export interface BoolValue {
  readonly kind: "bool";
  readonly value: boolean;
}

export interface StringValue {
  readonly kind: "string";
  readonly value: string;
}

export interface UnitValue {
  readonly kind: "unit";
}

export interface ArrayValue {
  readonly kind: "array";
  readonly elements: Value[];
}

export interface StructValue {
  readonly kind: "struct";
  readonly typeName: string;
  readonly fields: Map<string, Value>;
}

/** Function value of the tree-walking interpreter (closure over an Env). */
export interface FunctionValue {
  readonly kind: "fn";
  readonly name: string;
  readonly params: readonly Param[];
  readonly body: Block;
  readonly closure: Env;
}

/** Mutable heap cell shared by a local variable and any closures capturing it. */
export interface UpvalueCell {
  value: Value;
}

/** Function value of the VM (a compiled prototype plus captured upvalues). */
export interface VmFunctionValue {
  readonly kind: "vm_fn";
  readonly name: string;
  readonly prototype: FunctionPrototype;
  readonly upvalues: readonly UpvalueCell[];
}

export interface BuiltinValue {
  readonly kind: "builtin";
  readonly name: string;
}

export const UNIT: UnitValue = { kind: "unit" };

export function intVal(value: number): IntValue {
  return { kind: "int", value };
}

export function floatVal(value: number): FloatValue {
  return { kind: "float", value };
}

export function boolVal(value: boolean): BoolValue {
  return { kind: "bool", value };
}

export function stringVal(value: string): StringValue {
  return { kind: "string", value };
}

export function arrayVal(elements: Value[]): ArrayValue {
  return { kind: "array", elements };
}

export function structVal(typeName: string, fields: Map<string, Value>): StructValue {
  return { kind: "struct", typeName, fields };
}

export function isNumeric(value: Value): value is IntValue | FloatValue {
  return value.kind === "int" || value.kind === "float";
}

export function typeNameOf(value: Value): string {
  switch (value.kind) {
    case "int": return "int";
    case "float": return "float";
    case "bool": return "bool";
    case "string": return "string";
    case "unit": return "unit";
    case "array": return "array";
    case "struct": return `struct ${value.typeName}`;
    case "fn":
    case "vm_fn": return "function";
    case "builtin": return "builtin function";
  }
}

/** Human readable rendering used by `print` and error messages. */
export function showValue(value: Value): string {
  switch (value.kind) {
    case "int":
    case "float":
      return String(value.value);
    case "bool":
      return value.value ? "true" : "false";
    case "string":
      return value.value;
    case "unit":
      return "unit";
    case "array":
      return `[${value.elements.map(showValue).join(", ")}]`;
    case "struct": {
      const fields = [...value.fields].map(([name, v]) => `${name}: ${showValue(v)}`).join(", ");
      return fields.length === 0 ? `${value.typeName} {}` : `${value.typeName} { ${fields} }`;
    }
    case "fn":
    case "vm_fn":
      return `<fn ${value.name}>`;
    case "builtin":
      return `<builtin ${value.name}>`;
  }
}

export function valuesEqual(a: Value, b: Value): boolean {
  if (isNumeric(a) && isNumeric(b)) return a.value === b.value;
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "int":
    case "float":
    case "bool":
    case "string":
      return a.value === (b as IntValue | FloatValue | BoolValue | StringValue).value;
    case "unit":
      return true;
    case "array": {
      const other = b as ArrayValue;
      if (a.elements.length !== other.elements.length) return false;
      return a.elements.every((element, i) => valuesEqual(element, other.elements[i]!));
    }
    case "struct": {
      const other = b as StructValue;
      if (a.typeName !== other.typeName || a.fields.size !== other.fields.size) return false;
      for (const [name, value] of a.fields) {
        const otherValue = other.fields.get(name);
        if (otherValue === undefined || !valuesEqual(value, otherValue)) return false;
      }
      return true;
    }
    case "fn":
    case "vm_fn":
    case "builtin":
      return a === b;
  }
}
