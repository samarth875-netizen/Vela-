import { positionAt } from "../span.ts";
import { parse } from "../parser/parser.ts";
import { lex, type Comment } from "../lexer/lexer.ts";
import type { Decl, EnumDecl, FnDecl, Ident, StructDecl, TraitDecl, TypeAliasDecl, TypeExpr } from "../ast/ast.ts";

export interface DocOptions {
  readonly title?: string;
}

/**
 * Generates Markdown documentation from a Vela source file. A declaration is
 * documented by the comment lines immediately above it (no blank line in
 * between); `///`, `//`, `#` and block comments are all understood.
 */
export function generateDocs(source: string, options: DocOptions = {}): string {
  const title = options.title ?? "Vela API";
  const { comments } = lex(source);
  const { program } = parse(source);
  const lines = source.split("\n");

  const docLines = new Map<number, string>();
  for (const comment of comments) {
    if (!isStandalone(source, comment, lines)) continue;
    const endLine = positionAt(source, comment.span.end).line - 1;
    const cleaned = cleanComment(comment.text);
    const existing = docLines.get(endLine);
    docLines.set(endLine, existing === undefined ? cleaned : `${existing}\n${cleaned}`);
  }

  const docFor = (decl: Decl): string => {
    const collected: string[] = [];
    let line = positionAt(source, decl.span.start).line - 2;
    for (;;) {
      const text = docLines.get(line);
      if (text === undefined) break;
      collected.unshift(text);
      line -= 1;
    }
    return collected.join("\n");
  };

  const functions: FnDecl[] = [];
  const types: (StructDecl | EnumDecl | TraitDecl | TypeAliasDecl)[] = [];
  for (const decl of program.declarations) {
    if (decl.kind === "fn_decl") functions.push(decl);
    else if (
      decl.kind === "struct_decl" ||
      decl.kind === "enum_decl" ||
      decl.kind === "trait_decl" ||
      decl.kind === "type_alias"
    ) {
      types.push(decl);
    }
  }

  const output: string[] = [`# ${title}`, ""];
  if (types.length > 0) {
    output.push("## Types", "");
    for (const decl of types) {
      output.push(`### ${typeHeader(decl)}`);
      const doc = docFor(decl);
      if (doc.length > 0) output.push(doc);
      output.push("");
    }
  }
  if (functions.length > 0) {
    output.push("## Functions", "");
    for (const decl of functions) {
      output.push(`### ${functionHeader(decl)}`);
      const doc = docFor(decl);
      if (doc.length > 0) output.push(doc);
      output.push("");
    }
  }
  return `${output.join("\n").replace(/\n+$/, "")}\n`;
}

function isStandalone(source: string, comment: Comment, lines: readonly string[]): boolean {
  const position = positionAt(source, comment.span.start);
  const line = lines[position.line - 1] ?? "";
  return line.slice(0, position.column - 1).trim().length === 0;
}

function cleanComment(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("///")) return trimmed.slice(3).trim();
  if (trimmed.startsWith("//")) return trimmed.slice(2).trim();
  if (trimmed.startsWith("#")) return trimmed.slice(1).trim();
  if (trimmed.startsWith("/*")) {
    return trimmed
      .replace(/^\/\*\*?/, "")
      .replace(/\*\/$/, "")
      .split("\n")
      .map((line) => line.replace(/^\s*\*?\s?/, ""))
      .join("\n")
      .trim();
  }
  return trimmed;
}

function typeParams(params: readonly Ident[]): string {
  return params.length === 0 ? "" : `<${params.map((param) => param.name).join(", ")}>`;
}

function typeHeader(decl: StructDecl | EnumDecl | TraitDecl | TypeAliasDecl): string {
  switch (decl.kind) {
    case "struct_decl": return `struct ${decl.name.name}${typeParams(decl.typeParams)}`;
    case "enum_decl": return `enum ${decl.name.name}`;
    case "trait_decl": return `trait ${decl.name.name}`;
    case "type_alias": return `type ${decl.name.name} = ${printType(decl.aliased)}`;
  }
}

function functionHeader(decl: FnDecl): string {
  const params = decl.params.map((param) => `${param.name.name}: ${printType(param.type)}`).join(", ");
  const result = decl.returnType === null ? "" : ` -> ${printType(decl.returnType)}`;
  return `fn ${decl.name.name}${typeParams(decl.typeParams)}(${params})${result}`;
}

export function printType(type: TypeExpr): string {
  switch (type.kind) {
    case "named_type":
      return type.typeArgs.length === 0
        ? type.name
        : `${type.name}<${type.typeArgs.map(printType).join(", ")}>`;
    case "array_type":
      return `[${printType(type.element)}]`;
    case "fn_type":
      return `fn(${type.params.map(printType).join(", ")}) -> ${printType(type.result)}`;
    case "optional_type":
      return `${printType(type.inner)}?`;
    case "tuple_type":
      return `(${type.elements.map(printType).join(", ")})`;
  }
}
