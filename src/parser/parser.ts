import { mergeSpans, type Span } from "../span.ts";
import { error, type Diagnostic } from "../diagnostics.ts";
import { describeToken, type Token, type TokenKind } from "../lexer/token.ts";
import { lex } from "../lexer/lexer.ts";
import type {
  ArrayLit,
  BinaryOp,
  Block,
  BreakStmt,
  ContinueStmt,
  Decl,
  EnumDecl,
  Expr,
  FnDecl,
  ForStmt,
  Ident,
  IfStmt,
  ImplBlock,
  LetDecl,
  MatchArm,
  MatchExpr,
  MethodSig,
  Param,
  Pattern,
  Program,
  ReturnStmt,
  Stmt,
  StructDecl,
  StructFieldDecl,
  StructFieldInit,
  StructLit,
  ThrowStmt,
  TryStmt,
  TypeExpr,
  TraitDecl,
  TestDecl,
  TypeAliasDecl,
  VariantDecl,
  WhileStmt,
} from "../ast/ast.ts";

export interface ParseResult {
  readonly program: Program;
  readonly diagnostics: readonly Diagnostic[];
}

export function parse(source: string): ParseResult {
  const { tokens, diagnostics } = lex(source);
  const parser = new Parser(tokens, [...diagnostics]);
  const program = parser.parseProgram();
  return { program, diagnostics: parser.diagnostics };
}

const OR_OPS: ReadonlyMap<TokenKind, BinaryOp> = new Map<TokenKind, BinaryOp>([["or", "or"]]);
const AND_OPS: ReadonlyMap<TokenKind, BinaryOp> = new Map<TokenKind, BinaryOp>([["and", "and"]]);
const EQUALITY_OPS: ReadonlyMap<TokenKind, BinaryOp> = new Map<TokenKind, BinaryOp>([
  ["eq", "eq"],
  ["neq", "neq"],
]);
const COMPARISON_OPS: ReadonlyMap<TokenKind, BinaryOp> = new Map<TokenKind, BinaryOp>([
  ["lt", "lt"],
  ["le", "le"],
  ["gt", "gt"],
  ["ge", "ge"],
]);
const TERM_OPS: ReadonlyMap<TokenKind, BinaryOp> = new Map<TokenKind, BinaryOp>([
  ["plus", "add"],
  ["minus", "sub"],
]);
const FACTOR_OPS: ReadonlyMap<TokenKind, BinaryOp> = new Map<TokenKind, BinaryOp>([
  ["star", "mul"],
  ["slash", "div"],
  ["percent", "mod"],
]);

class Parser {
  private readonly tokens: readonly Token[];
  private index = 0;
  readonly diagnostics: Diagnostic[];

  constructor(tokens: readonly Token[], diagnostics: Diagnostic[]) {
    this.tokens = tokens;
    this.diagnostics = diagnostics;
  }

  // -- program and declarations -------------------------------------------

  parseProgram(): Program {
    const declarations: Decl[] = [];
    while (!this.check("eof")) {
      if (this.check("newline")) {
        this.advance();
        continue;
      }
      const decl = this.parseDecl();
      if (decl) declarations.push(decl);
    }
    const eof = this.peek();
    return { kind: "program", declarations, span: { start: 0, end: eof.span.end } };
  }

  private parseDecl(): Decl | null {
    const token = this.peek();
    switch (token.kind) {
      case "kw_fn": return this.parseFnDecl();
      case "kw_struct": return this.parseStructDecl();
      case "kw_enum": return this.parseEnumDecl();
      case "kw_type": return this.parseTypeAliasDecl();
      case "kw_test": return this.parseTestDecl();
      case "kw_impl": return this.parseImplBlock();
      case "kw_trait": return this.parseTraitDecl();
      case "kw_let":
      case "kw_const": return this.parseLetDecl();
      case "eof": return null;
      default:
        this.error(token, `Expected a declaration, found ${describeToken(token.kind)}`);
        this.synchronizeDecl();
        return null;
    }
  }

  private parseFnDecl(): FnDecl {
    const start = this.advance(); // 'fn'
    const name = this.parseIdent("Expected a function name");
    const typeParams: Ident[] = [];
    if (this.match("lt")) {
      do {
        typeParams.push(this.parseIdent("Expected a type parameter name"));
      } while (this.match("comma"));
      this.expect("gt", "Expected '>' after type parameters");
    }
    this.expect("lparen", "Expected '(' after function name");
    const params = this.parseParams();
    this.expect("rparen", "Expected ')' after parameters");
    let returnType: TypeExpr | null = null;
    if (this.match("arrow")) returnType = this.parseType();
    const body = this.parseBlock();
    return {
      kind: "fn_decl",
      name,
      typeParams,
      params,
      returnType,
      body,
      span: mergeSpans(start.span, body.span),
    };
  }

  private parseStructDecl(): StructDecl {
    const start = this.advance(); // 'struct'
    const name = this.parseIdent("Expected a struct name");
    const typeParams: Ident[] = [];
    if (this.match("lt")) {
      do {
        typeParams.push(this.parseIdent("Expected a type parameter name"));
      } while (this.match("comma"));
      this.expect("gt", "Expected '>' after type parameters");
    }
    const fields: StructFieldDecl[] = [];
    let end: Span;

    if (this.check("colon")) {
      this.advance();
      this.expect("newline", "Expected a newline after ':'");
      this.skipNewlines();
      this.expect("indent", "Expected an indented field list");
      for (;;) {
        this.skipNewlines();
        if (this.check("dedent") || this.check("eof")) break;
        const before = this.index;
        const fieldName = this.parseIdent("Expected a field name");
        this.expect("colon", "Expected ':' after field name");
        const type = this.parseType();
        this.endStatement();
        fields.push({
          kind: "field_decl",
          name: fieldName,
          type,
          span: mergeSpans(fieldName.span, type.span),
        });
        if (this.index === before) this.advance(); // guarantee progress
      }
      end = this.expect("dedent", "Expected the end of the field list").span;
    } else {
      this.expect("lbrace", "Expected '{' or ':' after struct name");
      while (!this.check("rbrace") && !this.check("eof")) {
        const before = this.index;
        const fieldName = this.parseIdent("Expected a field name");
        this.expect("colon", "Expected ':' after field name");
        const type = this.parseType();
        this.expect("semicolon", "Expected ';' after field declaration");
        fields.push({
          kind: "field_decl",
          name: fieldName,
          type,
          span: mergeSpans(fieldName.span, type.span),
        });
        if (this.index === before) this.advance(); // guarantee progress
      }
      end = this.expect("rbrace", "Expected '}' after struct fields").span;
    }

    return { kind: "struct_decl", name, typeParams, fields, span: mergeSpans(start.span, end) };
  }

  private parseTypeAliasDecl(): TypeAliasDecl {
    const start = this.advance(); // 'type'
    const name = this.parseIdent("Expected a type alias name");
    this.expect("assign", "Expected '=' in type alias");
    const aliased = this.parseType();
    const end = this.endStatement();
    return { kind: "type_alias", name, aliased, span: mergeSpans(start.span, end) };
  }

  private parseTestDecl(): TestDecl {
    const start = this.advance(); // 'test'
    let name = "<test>";
    if (this.check("string_lit")) {
      const token = this.advance();
      name = String(token.value ?? name);
    } else {
      this.error(this.peek(), "Expected a test name string");
    }
    const body = this.parseBlock();
    return { kind: "test_decl", name, body, span: mergeSpans(start.span, body.span) };
  }

  private parseEnumDecl(): EnumDecl {
    const start = this.advance(); // 'enum'
    const name = this.parseIdent("Expected an enum name");
    const variants: VariantDecl[] = [];
    let end: Span;

    if (this.check("colon")) {
      this.advance();
      this.expect("newline", "Expected a newline after ':'");
      this.skipNewlines();
      this.expect("indent", "Expected an indented variant list");
      for (;;) {
        this.skipNewlines();
        if (this.check("dedent") || this.check("eof")) break;
        const before = this.index;
        variants.push(this.parseVariantDecl());
        if (this.index === before) this.advance(); // guarantee progress
      }
      end = this.expect("dedent", "Expected the end of the variant list").span;
    } else {
      this.expect("lbrace", "Expected '{' or ':' after enum name");
      while (!this.check("rbrace") && !this.check("eof")) {
        const before = this.index;
        variants.push(this.parseVariantDecl());
        if (this.index === before) this.advance(); // guarantee progress
      }
      end = this.expect("rbrace", "Expected '}' after enum variants").span;
    }

    return { kind: "enum_decl", name, variants, span: mergeSpans(start.span, end) };
  }

  private parseVariantDecl(): VariantDecl {
    const name = this.parseIdent("Expected a variant name");
    const fields: TypeExpr[] = [];
    if (this.match("lparen")) {
      if (!this.check("rparen")) {
        do {
          fields.push(this.parseType());
        } while (this.match("comma"));
      }
      this.expect("rparen", "Expected ')' after variant fields");
    }
    const end = this.endStatement();
    return { kind: "variant_decl", name, fields, span: mergeSpans(name.span, end) };
  }

  private parseImplBlock(): ImplBlock {
    const start = this.advance(); // 'impl'
    let typeName = this.parseIdent("Expected a type name after 'impl'");
    let traitName: Ident | null = null;
    if (this.match("kw_for")) {
      traitName = typeName;
      typeName = this.parseIdent("Expected a type name after 'for'");
    }
    const methods: FnDecl[] = [];
    let end: Span;

    if (this.check("colon")) {
      this.advance();
      this.expect("newline", "Expected a newline after ':'");
      this.skipNewlines();
      this.expect("indent", "Expected an indented method list");
      for (;;) {
        this.skipNewlines();
        if (this.check("dedent") || this.check("eof")) break;
        if (!this.check("kw_fn")) {
          this.error(this.peek(), "Expected a method declaration");
          this.advance();
          continue;
        }
        methods.push(this.parseFnDecl());
      }
      end = this.expect("dedent", "Expected the end of the method list").span;
    } else {
      this.expect("lbrace", "Expected '{' or ':' after impl type");
      while (!this.check("rbrace") && !this.check("eof")) {
        if (!this.check("kw_fn")) {
          this.error(this.peek(), "Expected a method declaration");
          this.advance();
          continue;
        }
        methods.push(this.parseFnDecl());
      }
      end = this.expect("rbrace", "Expected '}' after methods").span;
    }

    return { kind: "impl_block", traitName, typeName, methods, span: mergeSpans(start.span, end) };
  }

  private parseTraitDecl(): TraitDecl {
    const start = this.advance(); // 'trait'
    const name = this.parseIdent("Expected a trait name");
    const methods: MethodSig[] = [];
    let end: Span;

    if (this.check("colon")) {
      this.advance();
      this.expect("newline", "Expected a newline after ':'");
      this.skipNewlines();
      this.expect("indent", "Expected an indented method list");
      for (;;) {
        this.skipNewlines();
        if (this.check("dedent") || this.check("eof")) break;
        const before = this.index;
        methods.push(this.parseMethodSig());
        if (this.index === before) this.advance(); // guarantee progress
      }
      end = this.expect("dedent", "Expected the end of the method list").span;
    } else {
      this.expect("lbrace", "Expected '{' or ':' after trait name");
      while (!this.check("rbrace") && !this.check("eof")) {
        const before = this.index;
        methods.push(this.parseMethodSig());
        if (this.index === before) this.advance(); // guarantee progress
      }
      end = this.expect("rbrace", "Expected '}' after method signatures").span;
    }

    return { kind: "trait_decl", name, methods, span: mergeSpans(start.span, end) };
  }

  private parseMethodSig(): MethodSig {
    const start = this.expect("kw_fn", "Expected a method signature");
    const name = this.parseIdent("Expected a method name");
    this.expect("lparen", "Expected '(' after method name");
    const params = this.parseParams();
    this.expect("rparen", "Expected ')' after parameters");
    const returnType = this.match("arrow") ? this.parseType() : null;
    this.endStatement();
    return {
      kind: "method_sig",
      name,
      params,
      returnType,
      span: mergeSpans(start.span, this.previous().span),
    };
  }

  private parseLetDecl(): LetDecl {
    const start = this.advance(); // 'let' or 'const'
    const name = this.parseIdent("Expected a name after 'let'");
    let typeAnnotation: TypeExpr | null = null;
    if (this.match("colon")) typeAnnotation = this.parseType();
    this.expect("assign", "Expected '=' in let declaration");
    const initializer = this.parseExpression();
    const end = this.endStatement();
    return {
      kind: "let_decl",
      isConst: start.kind === "kw_const",
      name,
      typeAnnotation,
      initializer,
      span: mergeSpans(start.span, end),
    };
  }

  // -- statements ---------------------------------------------------------

  private parseBlock(): Block {
    if (this.check("colon")) return this.parseIndentedBlock();
    return this.parseBraceBlock();
  }

  private parseBraceBlock(): Block {
    const open = this.expect("lbrace", "Expected '{'");
    const statements: Stmt[] = [];
    while (!this.check("rbrace") && !this.check("eof")) {
      const before = this.index;
      const stmt = this.parseStatement();
      statements.push(stmt);
      if (this.index === before) this.advance(); // guarantee progress
    }
    const close = this.expect("rbrace", "Expected '}'");
    return { kind: "block", statements, span: mergeSpans(open.span, close.span) };
  }

  private parseIndentedBlock(): Block {
    const colon = this.advance(); // ':'
    this.expect("newline", "Expected a newline after ':'");
    this.skipNewlines();
    this.expect("indent", "Expected an indented block");
    const statements: Stmt[] = [];
    for (;;) {
      this.skipNewlines();
      if (this.check("dedent") || this.check("eof")) break;
      const before = this.index;
      statements.push(this.parseStatement());
      if (this.index === before) this.advance(); // guarantee progress
    }
    const dedent = this.expect("dedent", "Expected the end of the indented block");
    return { kind: "block", statements, span: mergeSpans(colon.span, dedent.span) };
  }

  private parseStatement(): Stmt {
    if (this.check("kw_let") || this.check("kw_const")) return this.parseLetDecl();
    if (this.check("kw_fn")) return this.parseFnDecl();
    if (this.check("kw_if")) return this.parseIfStmt();
    if (this.check("kw_while")) return this.parseWhileStmt();
    if (this.check("kw_for")) return this.parseForStmt();
    if (this.check("kw_break")) return this.parseBreakStmt();
    if (this.check("kw_continue")) return this.parseContinueStmt();
    if (this.check("kw_try")) return this.parseTryStmt();
    if (this.check("kw_throw")) return this.parseThrowStmt();
    if (this.check("kw_return")) return this.parseReturnStmt();
    if (this.check("lbrace")) return this.parseBlock();

    const expression = this.parseExpression();
    const end = this.endStatement();
    return { kind: "expr_stmt", expression, span: mergeSpans(expression.span, end) };
  }

  private parseParams(): Param[] {
    const params: Param[] = [];
    if (!this.check("rparen")) {
      do {
        const paramName = this.parseIdent("Expected a parameter name");
        this.expect("colon", "Expected ':' after parameter name");
        const type = this.parseType();
        params.push({ kind: "param", name: paramName, type, span: mergeSpans(paramName.span, type.span) });
      } while (this.match("comma"));
    }
    return params;
  }

  private parseIfStmt(start = this.advance()): IfStmt {
    const condition = this.parseExpression();
    const thenBranch = this.parseBlock();
    let elseBranch: Block | IfStmt | null = null;
    if (this.check("kw_elif")) {
      const elifToken = this.advance();
      elseBranch = this.parseIfStmt(elifToken);
    } else if (this.match("kw_else")) {
      elseBranch = this.check("kw_if") ? this.parseIfStmt() : this.parseBlock();
    }
    return {
      kind: "if_stmt",
      condition,
      thenBranch,
      elseBranch,
      span: mergeSpans(start.span, (elseBranch ?? thenBranch).span),
    };
  }

  private parseWhileStmt(): WhileStmt {
    const start = this.advance(); // 'while'
    const condition = this.parseExpression();
    const body = this.parseBlock();
    return { kind: "while_stmt", condition, body, span: mergeSpans(start.span, body.span) };
  }

  private parseForStmt(): ForStmt {
    const start = this.advance(); // 'for'
    const name = this.parseIdent("Expected a loop variable name");
    this.expect("kw_in", "Expected 'in' after the loop variable");
    const iterable = this.parseExpression();
    const rangeEnd = this.match("dotdot") ? this.parseExpression() : null;
    const body = this.parseBlock();
    return { kind: "for_stmt", name, iterable, rangeEnd, body, span: mergeSpans(start.span, body.span) };
  }

  private parseBreakStmt(): BreakStmt {
    const start = this.advance(); // 'break'
    this.endStatement();
    return { kind: "break_stmt", span: start.span };
  }

  private parseContinueStmt(): ContinueStmt {
    const start = this.advance(); // 'continue'
    this.endStatement();
    return { kind: "continue_stmt", span: start.span };
  }

  private parseThrowStmt(): ThrowStmt {
    const start = this.advance(); // 'throw'
    const value = this.parseExpression();
    const end = this.endStatement();
    return { kind: "throw_stmt", value, span: mergeSpans(start.span, end) };
  }

  private parseTryStmt(): TryStmt {
    const start = this.advance(); // 'try'
    const body = this.parseBlock();
    this.expect("kw_catch", "Expected 'catch' or 'except' after the try block");
    const errorName = this.parseIdent("Expected a name for the caught error");
    const handler = this.parseBlock();
    return { kind: "try_stmt", body, errorName, handler, span: mergeSpans(start.span, handler.span) };
  }

  private parseReturnStmt(): ReturnStmt {
    const start = this.advance(); // 'return'
    const value = this.check("semicolon") || this.check("newline") || this.check("dedent") || this.check("rbrace")
      ? null
      : this.parseExpression();
    const end = this.endStatement();
    return { kind: "return_stmt", value, span: mergeSpans(start.span, end) };
  }

  // -- expressions ---------------------------------------------------------

  private parseExpression(): Expr {
    return this.parseAssignment();
  }

  private parseAssignment(): Expr {
    const target = this.parseOr();
    if (this.match("assign")) {
      this.skipNewlines();
      const value = this.parseAssignment();
      return { kind: "assign", target, value, span: mergeSpans(target.span, value.span) };
    }
    return target;
  }

  private parseOr(): Expr {
    return this.parseBinary(() => this.parseAnd(), OR_OPS);
  }

  private parseAnd(): Expr {
    return this.parseBinary(() => this.parseEquality(), AND_OPS);
  }

  private parseEquality(): Expr {
    return this.parseBinary(() => this.parseComparison(), EQUALITY_OPS);
  }

  private parseComparison(): Expr {
    return this.parseBinary(() => this.parseTerm(), COMPARISON_OPS);
  }

  private parseTerm(): Expr {
    return this.parseBinary(() => this.parseFactor(), TERM_OPS);
  }

  private parseFactor(): Expr {
    return this.parseBinary(() => this.parseUnary(), FACTOR_OPS);
  }

  private parseBinary(next: () => Expr, operators: ReadonlyMap<TokenKind, BinaryOp>): Expr {
    let left = next();
    for (;;) {
      const op = operators.get(this.peek().kind);
      if (!op) return left;
      this.advance();
      this.skipNewlines();
      const right = next();
      left = { kind: "binary", op, left, right, span: mergeSpans(left.span, right.span) };
    }
  }

  private parseUnary(): Expr {
    if (this.match("bang")) {
      const op = this.previous();
      const operand = this.parseUnary();
      return { kind: "unary", op: "not", operand, span: mergeSpans(op.span, operand.span) };
    }
    if (this.match("minus")) {
      const op = this.previous();
      const operand = this.parseUnary();
      return { kind: "unary", op: "neg", operand, span: mergeSpans(op.span, operand.span) };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Expr {
    let expr = this.parsePrimary();
    for (;;) {
      if (this.match("lparen")) {
        const args = this.parseExprList("rparen", "Expected ')' after arguments");
        expr = { kind: "call", callee: expr, args, span: mergeSpans(expr.span, this.previous().span) };
      } else if (this.match("lbracket")) {
        const index = this.parseExpression();
        this.expect("rbracket", "Expected ']' after index expression");
        expr = { kind: "index", object: expr, index, span: mergeSpans(expr.span, this.previous().span) };
      } else if (this.match("dot")) {
        const field = this.parseIdent("Expected a field name after '.'");
        expr = { kind: "field", object: expr, field, span: mergeSpans(expr.span, field.span) };
      } else {
        return expr;
      }
    }
  }

  private parsePrimary(): Expr {
    const token = this.peek();
    switch (token.kind) {
      case "int_lit":
        this.advance();
        return { kind: "int_lit", value: Number(token.value ?? 0), span: token.span };
      case "float_lit":
        this.advance();
        return { kind: "float_lit", value: Number(token.value ?? 0), span: token.span };
      case "string_lit":
        this.advance();
        return { kind: "string_lit", value: String(token.value ?? ""), span: token.span };
      case "kw_true":
      case "kw_false":
        this.advance();
        return { kind: "bool_lit", value: token.kind === "kw_true", span: token.span };
      case "kw_nil":
        this.advance();
        return { kind: "nil_lit", span: token.span };
      case "ident":
        if (this.looksLikeStructLiteral()) return this.parseStructLiteral();
        this.advance();
        return { kind: "ident_expr", name: token.lexeme, span: token.span };
      case "lparen": {
        const open = this.advance();
        const first = this.parseExpression();
        if (this.match("comma")) {
          const elements: Expr[] = [first];
          do {
            elements.push(this.parseExpression());
          } while (this.match("comma"));
          const close = this.expect("rparen", "Expected ')' after tuple elements");
          return { kind: "tuple_expr", elements, span: mergeSpans(open.span, close.span) };
        }
        const close = this.expect("rparen", "Expected ')' after expression");
        return { kind: "paren", expression: first, span: mergeSpans(open.span, close.span) };
      }
      case "lbracket":
        return this.parseArrayLiteral();
      case "interp_string":
        return this.parseInterpolatedString(token);
      case "kw_match":
        return this.parseMatchExpr();
      case "kw_fn": {
        const start = this.advance();
        this.expect("lparen", "Expected '(' after 'fn'");
        const params = this.parseParams();
        this.expect("rparen", "Expected ')' after parameters");
        const returnType = this.match("arrow") ? this.parseType() : null;
        const body = this.parseBlock();
        return { kind: "fn_expr", params, returnType, body, span: mergeSpans(start.span, body.span) };
      }
      default:
        this.error(token, `Expected an expression, found ${describeToken(token.kind)}`);
        return { kind: "error_expr", span: token.span };
    }
  }

  private parseExprList(close: TokenKind, message: string): Expr[] {
    const items: Expr[] = [];
    if (!this.check(close)) {
      do {
        items.push(this.parseExpression());
      } while (this.match("comma") && !this.check(close));
    }
    this.expect(close, message);
    return items;
  }

  private parseArrayLiteral(): ArrayLit {
    const open = this.advance(); // '['
    const elements = this.parseExprList("rbracket", "Expected ']' after array literal");
    return { kind: "array_lit", elements, span: mergeSpans(open.span, this.previous().span) };
  }

  /**
   * Distinguishes `Name { field: value }` from a block following an
   * identifier, e.g. in `if cond { ... }`.
   */
  private looksLikeStructLiteral(): boolean {
    return (
      this.check("ident") &&
      this.peek(1).kind === "lbrace" &&
      this.peek(2).kind === "ident" &&
      this.peek(3).kind === "colon"
    );
  }

  private parseStructLiteral(): StructLit {
    const typeName = this.parseIdent("Expected a struct name");
    this.expect("lbrace", "Expected '{' after struct name");
    const fields: StructFieldInit[] = [];
    if (!this.check("rbrace")) {
      do {
        const name = this.parseIdent("Expected a field name");
        this.expect("colon", "Expected ':' after field name");
        const value = this.parseExpression();
        fields.push({ kind: "field_init", name, value, span: mergeSpans(name.span, value.span) });
      } while (this.match("comma") && !this.check("rbrace"));
    }
    const close = this.expect("rbrace", "Expected '}' after struct literal");
    return { kind: "struct_lit", typeName, fields, span: mergeSpans(typeName.span, close.span) };
  }

  // -- interpolated strings ---------------------------------------------------

  /** Desugars `"a ${x} b"` into `"a" + str(x) + " b"`. */
  private parseInterpolatedString(token: Token): Expr {
    this.advance(); // consume the string token
    const raw = String(token.value ?? "");
    const base = token.span.start + 1;
    const pieces: Expr[] = [];
    let literal = "";

    const flushLiteral = (): void => {
      if (literal.length === 0) return;
      pieces.push({ kind: "string_lit", value: literal, span: token.span });
      literal = "";
    };

    let i = 0;
    while (i < raw.length) {
      const c = raw[i]!;
      if (c === "\\") {
        literal += this.decodeEscape(raw[i + 1] ?? "");
        i += 2;
        continue;
      }
      if (c === "$" && raw[i + 1] === "{") {
        flushLiteral();
        let depth = 1;
        let j = i + 2;
        while (j < raw.length && depth > 0) {
          const d = raw[j]!;
          if (d === "\\") {
            j += 2;
            continue;
          }
          if (d === '"') {
            j += 1;
            while (j < raw.length && raw[j] !== '"') {
              if (raw[j] === "\\") j += 1;
              j += 1;
            }
            j += 1;
            continue;
          }
          if (d === "{") depth += 1;
          else if (d === "}") depth -= 1;
          j += 1;
        }
        const expression = this.parseEmbeddedExpression(raw.slice(i + 2, j - 1), base + i + 2);
        pieces.push({
          kind: "call",
          callee: { kind: "ident_expr", name: "str", span: token.span },
          args: [expression],
          span: expression.span,
        });
        i = j;
        continue;
      }
      literal += c;
      i += 1;
    }
    flushLiteral();

    if (pieces.length === 0) return { kind: "string_lit", value: "", span: token.span };
    let result = pieces[0]!;
    for (let k = 1; k < pieces.length; k++) {
      result = { kind: "binary", op: "add", left: result, right: pieces[k]!, span: token.span };
    }
    return result;
  }

  /** Lexes and parses the expression inside `${...}`, keeping original spans. */
  private parseEmbeddedExpression(source: string, base: number): Expr {
    const { tokens, diagnostics } = lex(source);
    for (const diagnostic of diagnostics) {
      this.diagnostics.push({
        ...diagnostic,
        span: { start: diagnostic.span.start + base, end: diagnostic.span.end + base },
      });
    }
    const shifted: Token[] = tokens
      .filter((token) => token.kind !== "eof")
      .map((token) => ({ ...token, span: { start: token.span.start + base, end: token.span.end + base } }));
    shifted.push({ kind: "eof", lexeme: "", span: { start: base + source.length, end: base + source.length } });
    const sub = new Parser(shifted, this.diagnostics);
    const expression = sub.parseExpression();
    sub.skipNewlines();
    if (!sub.check("eof")) sub.error(sub.peek(), "Unexpected tokens in interpolation");
    return expression;
  }

  private decodeEscape(c: string): string {
    switch (c) {
      case "n": return "\n";
      case "t": return "\t";
      case "r": return "\r";
      case "0": return "\0";
      case "\\": return "\\";
      case '"': return '"';
      case "$": return "$";
      default: return c;
    }
  }

  // -- match expressions ------------------------------------------------------

  private parseMatchExpr(): MatchExpr {
    const start = this.advance(); // 'match'
    const scrutinee = this.parseExpression();
    const arms: MatchArm[] = [];
    let end: Span;

    if (this.check("colon")) {
      this.advance();
      this.expect("newline", "Expected a newline after ':'");
      this.skipNewlines();
      this.expect("indent", "Expected an indented arm list");
      for (;;) {
        this.skipNewlines();
        if (this.check("dedent") || this.check("eof")) break;
        const before = this.index;
        arms.push(this.parseMatchArm());
        if (this.index === before) this.advance(); // guarantee progress
      }
      end = this.expect("dedent", "Expected the end of the arm list").span;
    } else {
      this.expect("lbrace", "Expected '{' or ':' after match value");
      this.skipNewlines();
      while (!this.check("rbrace") && !this.check("eof")) {
        const before = this.index;
        arms.push(this.parseMatchArm());
        this.skipNewlines();
        if (this.index === before) this.advance(); // guarantee progress
      }
      end = this.expect("rbrace", "Expected '}' after match arms").span;
    }

    return { kind: "match_expr", scrutinee, arms, span: mergeSpans(start.span, end) };
  }

  private parseMatchArm(): MatchArm {
    const pattern = this.parsePattern();
    this.expect("fat_arrow", "Expected '=>' after pattern");
    const body = this.parseExpression();
    if (this.check("comma")) this.advance();
    return { pattern, body, span: mergeSpans(pattern.span, body.span) };
  }

  private parsePattern(): Pattern {
    const token = this.peek();
    if (token.kind === "ident") {
      this.advance();
      const name: Ident = { kind: "ident", name: token.lexeme, span: token.span };
      if (this.match("lparen")) {
        const args: Pattern[] = [];
        if (!this.check("rparen")) {
          do {
            args.push(this.parsePattern());
          } while (this.match("comma"));
        }
        const close = this.expect("rparen", "Expected ')' after pattern arguments");
        return { kind: "variant_pattern", name, args, span: mergeSpans(name.span, close.span) };
      }
      return { kind: "ident_pattern", name, span: token.span };
    }
    if (
      token.kind === "int_lit" ||
      token.kind === "float_lit" ||
      token.kind === "string_lit" ||
      token.kind === "kw_true" ||
      token.kind === "kw_false" ||
      token.kind === "minus"
    ) {
      const literal = this.parseUnary();
      return { kind: "literal_pattern", literal, span: literal.span };
    }
    this.error(token, "Expected a pattern");
    return { kind: "wildcard_pattern", span: token.span };
  }

  // -- types ---------------------------------------------------------------

  private parseType(): TypeExpr {
    let type = this.parseBaseType();
    while (this.match("question")) {
      type = { kind: "optional_type", inner: type, span: mergeSpans(type.span, this.previous().span) };
    }
    return type;
  }

  private parseBaseType(): TypeExpr {
    const token = this.peek();
    if (token.kind === "ident") {
      this.advance();
      const typeArgs: TypeExpr[] = [];
      let end = token.span.end;
      if (this.match("lt")) {
        do {
          typeArgs.push(this.parseType());
        } while (this.match("comma"));
        const close = this.expect("gt", "Expected '>' after type arguments");
        end = close.span.end;
      }
      return { kind: "named_type", name: token.lexeme, typeArgs, span: { start: token.span.start, end } };
    }
    if (this.match("lbracket")) {
      const open = this.previous();
      const element = this.parseType();
      const close = this.expect("rbracket", "Expected ']' after array type");
      return { kind: "array_type", element, span: mergeSpans(open.span, close.span) };
    }
    if (this.match("kw_fn")) {
      const start = this.previous();
      this.expect("lparen", "Expected '(' in function type");
      const params: TypeExpr[] = [];
      if (!this.check("rparen")) {
        do {
          params.push(this.parseType());
        } while (this.match("comma"));
      }
      this.expect("rparen", "Expected ')' in function type");
      this.expect("arrow", "Expected '->' in function type");
      const result = this.parseType();
      return { kind: "fn_type", params, result, span: mergeSpans(start.span, result.span) };
    }
    if (this.match("lparen")) {
      const open = this.previous();
      const first = this.parseType();
      if (this.match("comma")) {
        const elements: TypeExpr[] = [first];
        do {
          elements.push(this.parseType());
        } while (this.match("comma"));
        const close = this.expect("rparen", "Expected ')' after tuple type");
        return { kind: "tuple_type", elements, span: mergeSpans(open.span, close.span) };
      }
      this.expect("rparen", "Expected ')' after type");
      return first;
    }
    this.error(token, "Expected a type");
    return { kind: "named_type", name: "<error>", typeArgs: [], span: token.span };
  }

  // -- token helpers ---------------------------------------------------------

  private peek(ahead = 0): Token {
    const index = Math.min(this.index + ahead, this.tokens.length - 1);
    return this.tokens[index]!;
  }

  private previous(): Token {
    return this.tokens[Math.max(0, this.index - 1)]!;
  }

  private check(kind: TokenKind): boolean {
    return this.peek().kind === kind;
  }

  private advance(): Token {
    const token = this.peek();
    if (!this.check("eof")) this.index += 1;
    return token;
  }

  private match(...kinds: readonly TokenKind[]): boolean {
    if (kinds.includes(this.peek().kind)) {
      this.advance();
      return true;
    }
    return false;
  }

  private skipNewlines(): void {
    while (this.check("newline")) this.advance();
  }

  /** Consumes a statement terminator: ';', a newline, or a block boundary. */
  private endStatement(): Span {
    if (this.match("semicolon")) {
      const semi = this.previous();
      this.skipNewlines();
      return semi.span;
    }
    if (this.check("newline")) {
      this.skipNewlines();
      return this.previous().span;
    }
    if (this.check("rbrace") || this.check("dedent") || this.check("eof")) {
      return this.peek().span;
    }
    this.error(this.peek(), "Expected ';' or a newline after statement");
    return this.peek().span;
  }

  private expect(kind: TokenKind, message: string): Token {
    if (this.check(kind)) return this.advance();
    const token = this.peek();
    this.error(token, message);
    return { kind, lexeme: "", span: { start: token.span.start, end: token.span.start } };
  }

  private parseIdent(message: string): Ident {
    if (this.check("ident")) {
      const token = this.advance();
      return { kind: "ident", name: token.lexeme, span: token.span };
    }
    this.error(this.peek(), message);
    return { kind: "ident", name: "<error>", span: this.peek().span };
  }

  private error(token: Token, message: string): void {
    this.diagnostics.push(error("P0001", message, token.span));
  }

  private synchronizeDecl(): void {
    while (!this.check("eof")) {
      switch (this.peek().kind) {
        case "kw_fn":
        case "kw_struct":
        case "kw_let":
        case "kw_const":
          return;
        default:
          this.advance();
      }
    }
  }
}
