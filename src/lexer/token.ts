import type { Span } from "../span.ts";

export type TokenKind =
  // literals and identifiers
  | "int_lit"
  | "float_lit"
  | "string_lit"
  | "interp_string"
  | "ident"
  // structure
  | "newline"
  | "indent"
  | "dedent"
  // keywords
  | "kw_let"
  | "kw_const"
  | "kw_fn"
  | "kw_if"
  | "kw_else"
  | "kw_elif"
  | "kw_while"
  | "kw_return"
  | "kw_struct"
  | "kw_enum"
  | "kw_type"
  | "kw_impl"
  | "kw_trait"
  | "kw_match"
  | "kw_true"
  | "kw_false"
  | "kw_nil"
  | "kw_for"
  | "kw_in"
  | "kw_break"
  | "kw_continue"
  | "kw_throw"
  | "kw_try"
  | "kw_catch"
  | "kw_test"
  // operators
  | "plus"
  | "minus"
  | "star"
  | "slash"
  | "percent"
  | "assign"
  | "fat_arrow"
  | "eq"
  | "neq"
  | "lt"
  | "le"
  | "gt"
  | "ge"
  | "and"
  | "or"
  | "bang"
  | "arrow"
  | "dot"
  | "dotdot"
  // punctuation
  | "lparen"
  | "rparen"
  | "lbrace"
  | "rbrace"
  | "lbracket"
  | "rbracket"
  | "comma"
  | "colon"
  | "semicolon"
  | "question"
  | "eof";

export interface Token {
  readonly kind: TokenKind;
  readonly lexeme: string;
  readonly span: Span;
  /** Decoded value for literals: the number, or the unescaped string. */
  readonly value?: number | string;
}

export const KEYWORDS: ReadonlyMap<string, TokenKind> = new Map<string, TokenKind>([
  ["let", "kw_let"],
  ["const", "kw_const"],
  ["fn", "kw_fn"],
  ["def", "kw_fn"],
  ["if", "kw_if"],
  ["else", "kw_else"],
  ["elif", "kw_elif"],
  ["while", "kw_while"],
  ["return", "kw_return"],
  ["struct", "kw_struct"],
  ["enum", "kw_enum"],
  ["type", "kw_type"],
  ["impl", "kw_impl"],
  ["trait", "kw_trait"],
  ["match", "kw_match"],
  ["true", "kw_true"],
  ["false", "kw_false"],
  ["nil", "kw_nil"],
  ["for", "kw_for"],
  ["in", "kw_in"],
  ["break", "kw_break"],
  ["continue", "kw_continue"],
  ["throw", "kw_throw"],
  ["try", "kw_try"],
  ["catch", "kw_catch"],
  ["except", "kw_catch"],
  ["test", "kw_test"],
]);

/** Human readable name for a token kind, used in parser error messages. */
export function describeToken(kind: TokenKind): string {
  for (const [text, keyword] of KEYWORDS) {
    if (keyword === kind) return `'${text}'`;
  }
  switch (kind) {
    case "ident": return "identifier";
    case "int_lit": return "integer literal";
    case "float_lit": return "float literal";
    case "string_lit": return "string literal";
    case "eof": return "end of file";
    case "plus": return "'+'";
    case "minus": return "'-'";
    case "star": return "'*'";
    case "slash": return "'/'";
    case "percent": return "'%'";
    case "assign": return "'='";
    case "fat_arrow": return "'=>'";
    case "eq": return "'=='";
    case "neq": return "'!='";
    case "lt": return "'<'";
    case "le": return "'<='";
    case "gt": return "'>'";
    case "ge": return "'>='";
    case "and": return "'&&'";
    case "or": return "'||'";
    case "bang": return "'!'";
    case "arrow": return "'->'";
    case "dot": return "'.'";
    case "dotdot": return "'..'";
    case "lparen": return "'('";
    case "rparen": return "')'";
    case "lbrace": return "'{'";
    case "rbrace": return "'}'";
    case "lbracket": return "'['";
    case "rbracket": return "']'";
    case "comma": return "','";
    case "colon": return "':'";
    case "semicolon": return "';'";
    case "question": return "'?'";
    case "newline": return "newline";
    case "indent": return "indentation";
    case "dedent": return "end of block";
  }
  return kind;
}
