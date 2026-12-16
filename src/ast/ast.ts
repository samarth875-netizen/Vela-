import type { Span } from "../span.ts";

interface Node {
  readonly span: Span;
}

export interface Program extends Node {
  readonly kind: "program";
  readonly declarations: readonly Decl[];
}

// -- declarations ---------------------------------------------------------

export type Decl =
  | FnDecl
  | StructDecl
  | LetDecl
  | EnumDecl
  | ImplBlock
  | TraitDecl
  | TypeAliasDecl
  | TestDecl;

export interface TypeAliasDecl extends Node {
  readonly kind: "type_alias";
  readonly name: Ident;
  readonly aliased: TypeExpr;
}

/** Top-level `test "name" { ... }` block, executed by `vela test`. */
export interface TestDecl extends Node {
  readonly kind: "test_decl";
  readonly name: string;
  readonly body: Block;
}

export interface ImplBlock extends Node {
  readonly kind: "impl_block";
  readonly traitName: Ident | null;
  readonly typeName: Ident;
  readonly methods: readonly FnDecl[];
}

export interface MethodSig extends Node {
  readonly kind: "method_sig";
  readonly name: Ident;
  readonly params: readonly Param[];
  readonly returnType: TypeExpr | null;
}

export interface TraitDecl extends Node {
  readonly kind: "trait_decl";
  readonly name: Ident;
  readonly methods: readonly MethodSig[];
}

export interface VariantDecl extends Node {
  readonly kind: "variant_decl";
  readonly name: Ident;
  readonly fields: readonly TypeExpr[];
}

export interface EnumDecl extends Node {
  readonly kind: "enum_decl";
  readonly name: Ident;
  readonly variants: readonly VariantDecl[];
}

export interface Ident extends Node {
  readonly kind: "ident";
  readonly name: string;
}

export interface Param extends Node {
  readonly kind: "param";
  readonly name: Ident;
  readonly type: TypeExpr;
}

export interface FnDecl extends Node {
  readonly kind: "fn_decl";
  readonly name: Ident;
  readonly typeParams: readonly Ident[];
  readonly params: readonly Param[];
  readonly returnType: TypeExpr | null;
  readonly body: Block;
}

/** Anonymous function expression: `fn (x: int) -> int { ... }`. */
export interface FnExpr extends Node {
  readonly kind: "fn_expr";
  readonly params: readonly Param[];
  readonly returnType: TypeExpr | null;
  readonly body: Block;
}

export interface StructFieldDecl extends Node {
  readonly kind: "field_decl";
  readonly name: Ident;
  readonly type: TypeExpr;
}

export interface StructDecl extends Node {
  readonly kind: "struct_decl";
  readonly name: Ident;
  readonly typeParams: readonly Ident[];
  readonly fields: readonly StructFieldDecl[];
}

export interface LetDecl extends Node {
  readonly kind: "let_decl";
  readonly isConst: boolean;
  readonly name: Ident;
  readonly typeAnnotation: TypeExpr | null;
  readonly initializer: Expr;
}

// -- statements -----------------------------------------------------------

export type Stmt =
  | LetDecl
  | IfStmt
  | WhileStmt
  | ForStmt
  | BreakStmt
  | ContinueStmt
  | ThrowStmt
  | TryStmt
  | ReturnStmt
  | ExprStmt
  | Block
  | FnDecl;

export interface Block extends Node {
  readonly kind: "block";
  readonly statements: readonly Stmt[];
}

export interface IfStmt extends Node {
  readonly kind: "if_stmt";
  readonly condition: Expr;
  readonly thenBranch: Block;
  readonly elseBranch: Block | IfStmt | null;
}

export interface WhileStmt extends Node {
  readonly kind: "while_stmt";
  readonly condition: Expr;
  readonly body: Block;
}

export interface ForStmt extends Node {
  readonly kind: "for_stmt";
  readonly name: Ident;
  /** The array expression, or the start of a range. */
  readonly iterable: Expr;
  /** Non-null for a range loop: `for i in start..end`. */
  readonly rangeEnd: Expr | null;
  readonly body: Block;
}

export interface BreakStmt extends Node {
  readonly kind: "break_stmt";
}

export interface ContinueStmt extends Node {
  readonly kind: "continue_stmt";
}

export interface ThrowStmt extends Node {
  readonly kind: "throw_stmt";
  readonly value: Expr;
}

export interface TryStmt extends Node {
  readonly kind: "try_stmt";
  readonly body: Block;
  readonly errorName: Ident;
  readonly handler: Block;
}

export interface ReturnStmt extends Node {
  readonly kind: "return_stmt";
  readonly value: Expr | null;
}

export interface ExprStmt extends Node {
  readonly kind: "expr_stmt";
  readonly expression: Expr;
}

// -- types ----------------------------------------------------------------

export type TypeExpr = NamedType | ArrayType | FnType | OptionalTypeExpr | TupleTypeExpr;

export interface TupleTypeExpr extends Node {
  readonly kind: "tuple_type";
  readonly elements: readonly TypeExpr[];
}

export interface OptionalTypeExpr extends Node {
  readonly kind: "optional_type";
  readonly inner: TypeExpr;
}

export interface NamedType extends Node {
  readonly kind: "named_type";
  readonly name: string;
  readonly typeArgs: readonly TypeExpr[];
}

export interface ArrayType extends Node {
  readonly kind: "array_type";
  readonly element: TypeExpr;
}

export interface FnType extends Node {
  readonly kind: "fn_type";
  readonly params: readonly TypeExpr[];
  readonly result: TypeExpr;
}

// -- expressions ----------------------------------------------------------

export type Expr =
  | IntLit
  | FloatLit
  | StringLit
  | BoolLit
  | NilLit
  | IdentExpr
  | UnaryExpr
  | BinaryExpr
  | CallExpr
  | IndexExpr
  | FieldExpr
  | ParenExpr
  | ArrayLit
  | TupleExpr
  | StructLit
  | AssignExpr
  | FnExpr
  | MatchExpr
  | ErrorExpr;

// -- patterns ---------------------------------------------------------------

export type Pattern = WildcardPattern | IdentPattern | LiteralPattern | VariantPattern;

/** `_` */
export interface WildcardPattern extends Node {
  readonly kind: "wildcard_pattern";
}

/** A lowercase name binds the value; an enum variant name matches the variant. */
export interface IdentPattern extends Node {
  readonly kind: "ident_pattern";
  readonly name: Ident;
}

export interface LiteralPattern extends Node {
  readonly kind: "literal_pattern";
  readonly literal: Expr;
}

/** `Circle(r)` or `Rect(w, h)`: variant with destructured fields. */
export interface VariantPattern extends Node {
  readonly kind: "variant_pattern";
  readonly name: Ident;
  readonly args: readonly Pattern[];
}

export interface MatchArm extends Node {
  readonly pattern: Pattern;
  readonly body: Expr;
}

export interface MatchExpr extends Node {
  readonly kind: "match_expr";
  readonly scrutinee: Expr;
  readonly arms: readonly MatchArm[];
}

export interface IntLit extends Node {
  readonly kind: "int_lit";
  readonly value: number;
}

export interface FloatLit extends Node {
  readonly kind: "float_lit";
  readonly value: number;
}

export interface StringLit extends Node {
  readonly kind: "string_lit";
  readonly value: string;
}

export interface BoolLit extends Node {
  readonly kind: "bool_lit";
  readonly value: boolean;
}

export interface NilLit extends Node {
  readonly kind: "nil_lit";
}

export interface IdentExpr extends Node {
  readonly kind: "ident_expr";
  readonly name: string;
}

export type UnaryOp = "neg" | "not";

export interface UnaryExpr extends Node {
  readonly kind: "unary";
  readonly op: UnaryOp;
  readonly operand: Expr;
}

export type BinaryOp =
  | "add"
  | "sub"
  | "mul"
  | "div"
  | "mod"
  | "eq"
  | "neq"
  | "lt"
  | "le"
  | "gt"
  | "ge"
  | "and"
  | "or";

export interface BinaryExpr extends Node {
  readonly kind: "binary";
  readonly op: BinaryOp;
  readonly left: Expr;
  readonly right: Expr;
}

export interface CallExpr extends Node {
  readonly kind: "call";
  readonly callee: Expr;
  readonly args: readonly Expr[];
}

export interface IndexExpr extends Node {
  readonly kind: "index";
  readonly object: Expr;
  readonly index: Expr;
}

export interface FieldExpr extends Node {
  readonly kind: "field";
  readonly object: Expr;
  readonly field: Ident;
}

export interface ParenExpr extends Node {
  readonly kind: "paren";
  readonly expression: Expr;
}

export interface ArrayLit extends Node {
  readonly kind: "array_lit";
  readonly elements: readonly Expr[];
}

/** Heterogeneous tuple literal: `(1, "a")`. */
export interface TupleExpr extends Node {
  readonly kind: "tuple_expr";
  readonly elements: readonly Expr[];
}

export interface StructFieldInit extends Node {
  readonly kind: "field_init";
  readonly name: Ident;
  readonly value: Expr;
}

export interface StructLit extends Node {
  readonly kind: "struct_lit";
  readonly typeName: Ident;
  readonly fields: readonly StructFieldInit[];
}

export interface AssignExpr extends Node {
  readonly kind: "assign";
  readonly target: Expr;
  readonly value: Expr;
}

/** Placeholder produced by error recovery; never evaluated. */
export interface ErrorExpr extends Node {
  readonly kind: "error_expr";
}
