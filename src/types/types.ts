/** Types of the Vela type checker. */
export type Type =
  | PrimitiveType
  | ArrayType
  | StructType
  | EnumType
  | TraitType
  | OptionalType
  | TupleType
  | FnType
  | BuiltinType
  | GenericType
  | VarType
  | ErrorType;

export type PrimitiveKind = "int" | "float" | "bool" | "string" | "unit";

export interface PrimitiveType {
  readonly kind: PrimitiveKind;
}

export interface ArrayType {
  readonly kind: "array";
  readonly element: Type;
}

export interface StructType {
  readonly kind: "struct";
  readonly name: string;
  readonly args: readonly Type[];
}

export interface EnumType {
  readonly kind: "enum";
  readonly name: string;
}

export interface TraitType {
  readonly kind: "trait";
  readonly name: string;
}

/** `T?`: a value that may be `nil`. */
export interface OptionalType {
  readonly kind: "optional";
  readonly inner: Type;
}

/** Heterogeneous tuple type: `(int, string)`. */
export interface TupleType {
  readonly kind: "tuple";
  readonly elements: readonly Type[];
}

export interface FnType {
  readonly kind: "fn";
  readonly params: readonly Type[];
  readonly result: Type;
}

export interface BuiltinType {
  readonly kind: "builtin";
  readonly name: string;
}

/** A rigid type parameter inside a generic function, e.g. `T`. */
export interface GenericType {
  readonly kind: "generic";
  readonly id: number;
  readonly name: string;
}

export interface VarType {
  readonly kind: "var";
  readonly id: number;
}

export interface ErrorType {
  readonly kind: "error";
}

export const INT: PrimitiveType = { kind: "int" };
export const FLOAT: PrimitiveType = { kind: "float" };
export const BOOL: PrimitiveType = { kind: "bool" };
export const STRING: PrimitiveType = { kind: "string" };
export const UNIT_TYPE: PrimitiveType = { kind: "unit" };
export const ERROR: ErrorType = { kind: "error" };

export function isNumericType(type: Type): boolean {
  return type.kind === "int" || type.kind === "float";
}

/** Unification with a substitution map, used for local type inference. */
export class Unifier {
  private nextVar = 0;
  private readonly substitutions = new Map<number, Type>();

  fresh(): VarType {
    return { kind: "var", id: this.nextVar++ };
  }

  resolve(type: Type): Type {
    let current = type;
    while (current.kind === "var") {
      const bound = this.substitutions.get(current.id);
      if (bound === undefined) return current;
      current = bound;
    }
    if (current.kind === "optional") {
      return { kind: "optional", inner: this.resolve(current.inner) };
    }
    if (current.kind === "array") {
      return { kind: "array", element: this.resolve(current.element) };
    }
    if (current.kind === "tuple") {
      return { kind: "tuple", elements: current.elements.map((element) => this.resolve(element)) };
    }
    if (current.kind === "fn") {
      return {
        kind: "fn",
        params: current.params.map((param) => this.resolve(param)),
        result: this.resolve(current.result),
      };
    }
    return current;
  }

  unify(a: Type, b: Type): boolean {
    const left = this.resolve(a);
    const right = this.resolve(b);
    if (left.kind === "error" || right.kind === "error") return true;
    if (left.kind === "var") {
      if (right.kind === "var" && right.id === left.id) return true;
      if (this.occurs(left.id, right)) return false;
      this.substitutions.set(left.id, right);
      return true;
    }
    if (right.kind === "var") return this.unify(right, left);
    if (left.kind === "generic" || right.kind === "generic") {
      return left.kind === "generic" && right.kind === "generic" && left.id === right.id;
    }
    if (left.kind === "optional" && right.kind === "optional") return this.unify(left.inner, right.inner);
    if (left.kind === "optional" || right.kind === "optional") return false;
    if (left.kind !== right.kind) return false;
    switch (left.kind) {
      case "int":
      case "float":
      case "bool":
      case "string":
      case "unit":
        return true;
      case "array":
        return this.unify(left.element, (right as ArrayType).element);
      case "tuple": {
        const other = right as TupleType;
        if (left.elements.length !== other.elements.length) return false;
        return left.elements.every((element, i) => this.unify(element, other.elements[i]!));
      }
      case "struct": {
        const other = right as StructType;
        if (left.name !== other.name || left.args.length !== other.args.length) return false;
        return left.args.every((arg, i) => this.unify(arg, other.args[i]!));
      }
      case "enum":
        return left.name === (right as EnumType).name;
      case "trait":
        return left.name === (right as TraitType).name;
      case "fn": {
        const other = right as FnType;
        if (left.params.length !== other.params.length) return false;
        const paramsMatch = left.params.every((param, i) => this.unify(param, other.params[i]!));
        return paramsMatch && this.unify(left.result, other.result);
      }
      case "builtin":
        return left.name === (right as BuiltinType).name;
    }
  }

  private occurs(id: number, type: Type): boolean {
    const resolved = this.resolve(type);
    if (resolved.kind === "var") return resolved.id === id;
    if (resolved.kind === "array") return this.occurs(id, resolved.element);
    if (resolved.kind === "tuple") return resolved.elements.some((element) => this.occurs(id, element));
    if (resolved.kind === "optional") return this.occurs(id, resolved.inner);
    if (resolved.kind === "fn") {
      return resolved.params.some((param) => this.occurs(id, param)) || this.occurs(id, resolved.result);
    }
    return false;
  }
}

export function showType(type: Type): string {
  switch (type.kind) {
    case "int":
    case "float":
    case "bool":
    case "string":
    case "unit":
      return type.kind;
    case "array":
      return `[${showType(type.element)}]`;
    case "tuple":
      return `(${type.elements.map(showType).join(", ")})`;
    case "struct":
      return type.args.length === 0 ? type.name : `${type.name}<${type.args.map(showType).join(", ")}>`;
    case "enum":
      return type.name;
    case "trait":
      return type.name;
    case "optional":
      return `${showType(type.inner)}?`;
    case "fn":
      return `fn(${type.params.map(showType).join(", ")}) -> ${showType(type.result)}`;
    case "builtin":
      return `builtin ${type.name}`;
    case "generic":
      return type.name;
    case "var":
      return "?";
    case "error":
      return "<error>";
  }
}
