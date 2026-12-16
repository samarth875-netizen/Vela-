import type { Span } from "../span.ts";
import type { Value } from "../interp/value.ts";

/** Instruction set of the Vela stack VM. */
export type Instruction =
  | { op: "CONST"; index: number }
  | { op: "UNIT" }
  | { op: "POP" }
  | { op: "GET_LOCAL"; slot: number }
  | { op: "SET_LOCAL"; slot: number }
  | { op: "DEFINE_LOCAL"; slot: number }
  | { op: "GET_UPVALUE"; index: number }
  | { op: "SET_UPVALUE"; index: number }
  | { op: "CLOSE_LOCAL"; slot: number }
  | { op: "GET_GLOBAL"; name: string }
  | { op: "SET_GLOBAL"; name: string }
  | { op: "DEFINE_GLOBAL"; name: string }
  | { op: "GET_FIELD"; name: string }
  | { op: "SET_FIELD"; name: string }
  | { op: "GET_INDEX" }
  | { op: "SET_INDEX" }
  | { op: "LEN" }
  | { op: "ADD" }
  | { op: "SUB" }
  | { op: "MUL" }
  | { op: "DIV" }
  | { op: "MOD" }
  | { op: "EQ" }
  | { op: "NEQ" }
  | { op: "LT" }
  | { op: "LE" }
  | { op: "GT" }
  | { op: "GE" }
  | { op: "NEG" }
  | { op: "NOT" }
  | { op: "JUMP"; target: number }
  | { op: "JUMP_IF_FALSE"; target: number }
  | { op: "JUMP_IF_TRUE"; target: number }
  | { op: "LOOP"; target: number }
  | { op: "TRY"; target: number }
  | { op: "END_TRY" }
  | { op: "POP_HANDLER" }
  | { op: "THROW" }
  | { op: "CALL"; argc: number }
  | { op: "RETURN" }
  | { op: "BUILD_ARRAY"; count: number }
  | { op: "DEFINE_STRUCT"; name: string; fields: readonly string[] }
  | { op: "BUILD_STRUCT"; name: string; fields: readonly string[] }
  | { op: "DEFINE_VARIANT"; enumName: string; variant: string; arity: number }
  | { op: "REGISTER_METHOD"; typeName: string; methodName: string; globalName: string }
  | { op: "REGISTER_TEST"; globalName: string; displayName: string }
  | { op: "TEST_VARIANT"; name: string }
  | { op: "GET_VARIANT_FIELD"; index: number }
  | { op: "MATCH_FAIL" }
  | { op: "CLOSURE"; protoIndex: number; upvalues: readonly UpvalueCapture[] };

/** How a closure's upvalue is captured: from a local slot or an outer upvalue. */
export type UpvalueCapture =
  | { readonly kind: "local"; readonly slot: number }
  | { readonly kind: "upvalue"; readonly index: number };

export type Constant =
  | { readonly kind: "value"; readonly value: Value }
  | { readonly kind: "proto"; readonly proto: FunctionPrototype };

export interface Chunk {
  readonly name: string;
  readonly code: readonly Instruction[];
  /** Source span of each instruction, parallel to `code`. */
  readonly spans: readonly Span[];
  readonly constants: readonly Constant[];
}

export interface FunctionPrototype {
  readonly name: string;
  readonly arity: number;
  readonly localCount: number;
  readonly upvalueCount: number;
  readonly chunk: Chunk;
}

/** Human readable dump of a prototype and its nested functions. */
export function disassemble(prototype: FunctionPrototype): string {
  const lines: string[] = [];
  writePrototype(prototype, lines, 0);
  return lines.join("\n");
}

function writePrototype(prototype: FunctionPrototype, lines: string[], depth: number): void {
  const indent = "  ".repeat(depth);
  lines.push(`${indent}== ${prototype.name} | arity ${prototype.arity} | locals ${prototype.localCount} ==`);
  prototype.chunk.code.forEach((instruction, offset) => {
    lines.push(`${indent}${String(offset).padStart(4, "0")}  ${formatInstruction(instruction)}`);
  });
  for (const constant of prototype.chunk.constants) {
    if (constant.kind === "proto") writePrototype(constant.proto, lines, depth + 1);
  }
}

function formatInstruction(instruction: Instruction): string {
  switch (instruction.op) {
    case "CONST": return `CONST ${instruction.index}`;
    case "GET_LOCAL": return `GET_LOCAL ${instruction.slot}`;
    case "SET_LOCAL": return `SET_LOCAL ${instruction.slot}`;
    case "DEFINE_LOCAL": return `DEFINE_LOCAL ${instruction.slot}`;
    case "GET_UPVALUE": return `GET_UPVALUE ${instruction.index}`;
    case "SET_UPVALUE": return `SET_UPVALUE ${instruction.index}`;
    case "CLOSE_LOCAL": return `CLOSE_LOCAL ${instruction.slot}`;
    case "GET_GLOBAL": return `GET_GLOBAL ${instruction.name}`;
    case "SET_GLOBAL": return `SET_GLOBAL ${instruction.name}`;
    case "DEFINE_GLOBAL": return `DEFINE_GLOBAL ${instruction.name}`;
    case "GET_FIELD": return `GET_FIELD ${instruction.name}`;
    case "SET_FIELD": return `SET_FIELD ${instruction.name}`;
    case "JUMP": return `JUMP -> ${instruction.target}`;
    case "JUMP_IF_FALSE": return `JUMP_IF_FALSE -> ${instruction.target}`;
    case "JUMP_IF_TRUE": return `JUMP_IF_TRUE -> ${instruction.target}`;
    case "LOOP": return `LOOP -> ${instruction.target}`;
    case "TRY": return `TRY -> ${instruction.target}`;
    case "CALL": return `CALL ${instruction.argc}`;
    case "BUILD_ARRAY": return `BUILD_ARRAY ${instruction.count}`;
    case "DEFINE_STRUCT": return `DEFINE_STRUCT ${instruction.name} { ${instruction.fields.join(", ")} }`;
    case "BUILD_STRUCT": return `BUILD_STRUCT ${instruction.name} { ${instruction.fields.join(", ")} }`;
    case "DEFINE_VARIANT": return `DEFINE_VARIANT ${instruction.variant} (${instruction.arity})`;
    case "REGISTER_METHOD": return `REGISTER_METHOD ${instruction.typeName}.${instruction.methodName} = ${instruction.globalName}`;
    case "REGISTER_TEST": return `REGISTER_TEST "${instruction.displayName}" = ${instruction.globalName}`;
    case "TEST_VARIANT": return `TEST_VARIANT ${instruction.name}`;
    case "GET_VARIANT_FIELD": return `GET_VARIANT_FIELD ${instruction.index}`;
    case "CLOSURE": {
      const captures = instruction.upvalues
        .map((capture) => (capture.kind === "local" ? `local ${capture.slot}` : `upvalue ${capture.index}`))
        .join(", ");
      return `CLOSURE ${instruction.protoIndex}${captures.length > 0 ? ` (${captures})` : ""}`;
    }
    default: return instruction.op;
  }
}
