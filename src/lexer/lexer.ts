import type { Span } from "../span.ts";
import { error, type Diagnostic } from "../diagnostics.ts";
import { KEYWORDS, type Token, type TokenKind } from "./token.ts";

export interface Comment {
  readonly text: string;
  readonly span: Span;
  readonly block: boolean;
}

export interface LexResult {
  readonly tokens: readonly Token[];
  readonly diagnostics: readonly Diagnostic[];
  readonly comments: readonly Comment[];
}

export interface LexOptions {
  /** Emit NEWLINE tokens inside brackets too (used by the formatter). */
  readonly preserveNewlines?: boolean;
}

export function lex(source: string, options: LexOptions = {}): LexResult {
  return new Lexer(source, options).run();
}

/**
 * Lexer with Python-style significant indentation. INDENT/DEDENT/NEWLINE
 * tokens are only produced outside brackets, so brace-style code keeps the
 * flat token stream it always had.
 */
class Lexer {
  private readonly source: string;
  private readonly preserveNewlines: boolean;
  private pos = 0;
  private readonly tokens: Token[] = [];
  private readonly diagnostics: Diagnostic[] = [];
  private readonly comments: Comment[] = [];
  private readonly indentStack: number[] = [0];
  private bracketDepth = 0;
  private atLineStart = true;
  private lineHasToken = false;
  private indentExpected = false;
  private lastTokenKind: TokenKind | null = null;

  constructor(source: string, options: LexOptions = {}) {
    this.source = source;
    this.preserveNewlines = options.preserveNewlines ?? false;
  }

  run(): LexResult {
    while (!this.atEnd()) {
      if (this.atLineStart && this.bracketDepth === 0 && (this.indentStack.length > 1 || this.indentExpected)) {
        this.handleIndentation();
        if (this.atEnd()) break;
      }
      const c = this.peek();
      if (c === " " || c === "\t" || c === "\r") {
        this.pos += 1;
        continue;
      }
      if (c === "\n") {
        this.pos += 1;
        if ((this.preserveNewlines || this.bracketDepth === 0) && this.lineHasToken) {
          this.indentExpected = this.lastTokenKind === "colon";
          this.pushAt("newline", this.pos - 1, this.pos);
          this.lineHasToken = false;
        }
        this.atLineStart = true;
        continue;
      }
      if (c === "#" || (c === "/" && this.peek(1) === "/")) {
        const start = this.pos;
        while (!this.atEnd() && this.peek() !== "\n") this.pos += 1;
        this.comments.push({ text: this.source.slice(start, this.pos), span: { start, end: this.pos }, block: false });
        continue;
      }
      if (c === "/" && this.peek(1) === "*") {
        const start = this.pos;
        this.skipBlockComment();
        this.comments.push({ text: this.source.slice(start, this.pos), span: { start, end: this.pos }, block: true });
        continue;
      }
      this.scanToken();
      this.lineHasToken = true;
      this.atLineStart = false;
    }

    if (this.lineHasToken) {
      this.indentExpected = this.lastTokenKind === "colon";
      this.pushAt("newline", this.pos, this.pos);
    }
    while (this.indentStack.length > 1) {
      this.indentStack.pop();
      this.pushAt("dedent", this.pos, this.pos);
    }
    this.tokens.push({ kind: "eof", lexeme: "", span: { start: this.pos, end: this.pos } });
    return { tokens: this.tokens, diagnostics: this.diagnostics, comments: this.comments };
  }

  // -- indentation ----------------------------------------------------------

  /** Emits INDENT/DEDENT for the next code line, skipping blank and comment lines. */
  private handleIndentation(): void {
    for (;;) {
      const lineStart = this.pos;
      let indent = 0;
      while (this.peek() === " " || this.peek() === "\t") {
        indent += this.peek() === "\t" ? 8 : 1;
        this.pos += 1;
      }
      const c = this.peek();
      if (c === "\n" || c === "\r") {
        if (c === "\r") this.pos += 1;
        if (this.peek() === "\n") this.pos += 1;
        continue;
      }
      if (c === "#" || (c === "/" && this.peek(1) === "/")) {
        const start = this.pos;
        while (!this.atEnd() && this.peek() !== "\n") this.pos += 1;
        this.comments.push({ text: this.source.slice(start, this.pos), span: { start, end: this.pos }, block: false });
        if (!this.atEnd()) this.pos += 1;
        continue;
      }
      if (this.atEnd()) return;

      const current = this.indentStack[this.indentStack.length - 1]!;
      if (indent > current) {
        this.indentStack.push(indent);
        this.pushAt("indent", lineStart, lineStart);
      } else if (indent < current) {
        while (this.indentStack.length > 1 && this.indentStack[this.indentStack.length - 1]! > indent) {
          this.indentStack.pop();
          this.pushAt("dedent", lineStart, lineStart);
        }
        if (this.indentStack[this.indentStack.length - 1] !== indent) {
          this.diagnostics.push(error("E0006", "Inconsistent indentation", { start: lineStart, end: this.pos }));
        }
      }
      this.atLineStart = false;
      this.indentExpected = false;
      return;
    }
  }

  // -- trivia ---------------------------------------------------------------

  private skipBlockComment(): void {
    const start = this.pos;
    this.pos += 2;
    let depth = 1;
    while (depth > 0) {
      if (this.atEnd()) {
        this.diagnostics.push(error("E0002", "Unterminated block comment", { start, end: this.pos }));
        return;
      }
      if (this.peek() === "/" && this.peek(1) === "*") {
        depth += 1;
        this.pos += 2;
      } else if (this.peek() === "*" && this.peek(1) === "/") {
        depth -= 1;
        this.pos += 2;
      } else {
        this.pos += 1;
      }
    }
  }

  // -- token dispatch ---------------------------------------------------------

  private scanToken(): void {
    const c = this.peek();
    if (isDigit(c)) {
      this.number();
    } else if (isIdentStart(c)) {
      this.identifier();
    } else if (c === '"') {
      this.string();
    } else {
      this.operator();
    }
  }

  private number(): void {
    const start = this.pos;
    while (isDigit(this.peek())) this.pos += 1;

    let isFloat = false;

    if (this.peek() === "." && isDigit(this.peek(1))) {
      isFloat = true;
      this.pos += 1;
      while (isDigit(this.peek())) this.pos += 1;
    }

    if (this.peek() === "e" || this.peek() === "E") {
      const signed = this.peek(1) === "+" || this.peek(1) === "-";
      if (isDigit(this.peek(signed ? 2 : 1))) {
        isFloat = true;
        this.pos += signed ? 2 : 1;
        while (isDigit(this.peek())) this.pos += 1;
      }
    }

    this.push(isFloat ? "float_lit" : "int_lit", start, Number(this.source.slice(start, this.pos)));
  }

  private identifier(): void {
    const start = this.pos;
    while (isIdentContinue(this.peek())) this.pos += 1;
    const lexeme = this.source.slice(start, this.pos);
    const keyword = KEYWORDS.get(lexeme);
    this.tokens.push({
      kind: keyword ?? "ident",
      lexeme,
      span: { start, end: this.pos },
    });
  }

  private string(): void {
    const start = this.pos;
    this.pos += 1; // opening quote
    let interpDepth = 0;
    let hasInterpolation = false;

    while (!this.atEnd()) {
      const c = this.peek();
      if (c === "\n") break;
      if (c === "\\") {
        this.pos += 2;
        continue;
      }
      if (interpDepth > 0) {
        if (c === '"') {
          this.skipNestedString();
        } else if (c === "$" && this.peek(1) === "{") {
          interpDepth += 1;
          this.pos += 2;
        } else if (c === "{") {
          interpDepth += 1;
          this.pos += 1;
        } else if (c === "}") {
          interpDepth -= 1;
          this.pos += 1;
        } else {
          this.pos += 1;
        }
        continue;
      }
      if (c === '"') {
        this.pos += 1;
        this.finishString(start, this.pos - 1, hasInterpolation);
        return;
      }
      if (c === "$" && this.peek(1) === "{") {
        hasInterpolation = true;
        interpDepth = 1;
        this.pos += 2;
        continue;
      }
      this.pos += 1;
    }

    this.diagnostics.push(error("E0003", "Unterminated string literal", { start, end: this.pos }));
    this.finishString(start, this.pos, hasInterpolation);
  }

  /** Skips a string nested inside an interpolation, e.g. `${f("a")}`. */
  private skipNestedString(): void {
    this.pos += 1; // opening quote
    while (!this.atEnd() && this.peek() !== '"' && this.peek() !== "\n") {
      if (this.peek() === "\\") this.pos += 1;
      this.pos += 1;
    }
    if (this.peek() === '"') this.pos += 1;
  }

  private finishString(start: number, contentEnd: number, hasInterpolation: boolean): void {
    const raw = this.source.slice(start + 1, contentEnd);
    const span: Span = { start, end: this.pos };
    const lexeme = this.source.slice(start, this.pos);
    if (hasInterpolation) {
      this.tokens.push({ kind: "interp_string", lexeme, span, value: raw });
      this.lastTokenKind = "interp_string";
      return;
    }
    this.push("string_lit", start, decodeEscapes(raw, start + 1, this.diagnostics));
  }

  private operator(): void {
    const start = this.pos;
    const c = this.advance();
    switch (c) {
      case "+": this.push("plus", start); return;
      case "-":
        if (this.peek() === ">") {
          this.pos += 1;
          this.push("arrow", start);
        } else {
          this.push("minus", start);
        }
        return;
      case "*": this.push("star", start); return;
      case "/": this.push("slash", start); return;
      case "%": this.push("percent", start); return;
      case "=":
        if (this.peek() === "=") {
          this.pos += 1;
          this.push("eq", start);
        } else if (this.peek() === ">") {
          this.pos += 1;
          this.push("fat_arrow", start);
        } else {
          this.push("assign", start);
        }
        return;
      case "!":
        if (this.peek() === "=") {
          this.pos += 1;
          this.push("neq", start);
        } else {
          this.push("bang", start);
        }
        return;
      case "<":
        if (this.peek() === "=") {
          this.pos += 1;
          this.push("le", start);
        } else {
          this.push("lt", start);
        }
        return;
      case ">":
        if (this.peek() === "=") {
          this.pos += 1;
          this.push("ge", start);
        } else {
          this.push("gt", start);
        }
        return;
      case "&":
        if (this.peek() === "&") {
          this.pos += 1;
          this.push("and", start);
        } else {
          this.diagnostics.push(error("E0005", "Expected '&&'", { start, end: this.pos }));
        }
        return;
      case "|":
        if (this.peek() === "|") {
          this.pos += 1;
          this.push("or", start);
        } else {
          this.diagnostics.push(error("E0005", "Expected '||'", { start, end: this.pos }));
        }
        return;
      case "(": this.bracketDepth += 1; this.push("lparen", start); return;
      case ")": this.bracketDepth = Math.max(0, this.bracketDepth - 1); this.push("rparen", start); return;
      case "{": this.bracketDepth += 1; this.push("lbrace", start); return;
      case "}": this.bracketDepth = Math.max(0, this.bracketDepth - 1); this.push("rbrace", start); return;
      case "[": this.bracketDepth += 1; this.push("lbracket", start); return;
      case "]": this.bracketDepth = Math.max(0, this.bracketDepth - 1); this.push("rbracket", start); return;
      case ",": this.push("comma", start); return;
      case ".":
        if (this.peek() === ".") {
          this.pos += 1;
          this.push("dotdot", start);
        } else {
          this.push("dot", start);
        }
        return;
      case ":": this.push("colon", start); return;
      case "?": this.push("question", start); return;
      case ";": this.push("semicolon", start); return;
      default:
        this.diagnostics.push(error("E0001", `Unexpected character '${c}'`, { start, end: this.pos }));
    }
  }

  // -- helpers -----------------------------------------------------------------

  private push(kind: TokenKind, start: number, value?: number | string): void {
    const at: Span = { start, end: this.pos };
    const lexeme = this.source.slice(start, this.pos);
    this.tokens.push(value === undefined ? { kind, lexeme, span: at } : { kind, lexeme, span: at, value });
    this.lastTokenKind = kind;
  }

  private pushAt(kind: TokenKind, start: number, end: number): void {
    this.tokens.push({ kind, lexeme: "", span: { start, end } });
    this.lastTokenKind = kind;
  }

  private atEnd(): boolean {
    return this.pos >= this.source.length;
  }

  private peek(ahead = 0): string {
    const index = this.pos + ahead;
    return index < this.source.length ? this.source[index]! : "\0";
  }

  private advance(): string {
    const c = this.peek();
    this.pos += 1;
    return c;
  }
}

function isDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}

function isIdentStart(c: string): boolean {
  return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_";
}

function isIdentContinue(c: string): boolean {
  return isIdentStart(c) || isDigit(c);
}

/** Decodes string escapes, reporting unknown ones as diagnostics. */
function decodeEscapes(raw: string, base: number, diagnostics: Diagnostic[]): string {
  let value = "";
  let i = 0;
  while (i < raw.length) {
    const c = raw[i]!;
    i += 1;
    if (c !== "\\") {
      value += c;
      continue;
    }
    const escaped = raw[i] ?? "";
    i += 1;
    switch (escaped) {
      case "n": value += "\n"; break;
      case "t": value += "\t"; break;
      case "r": value += "\r"; break;
      case "0": value += "\0"; break;
      case "\\": value += "\\"; break;
      case '"': value += '"'; break;
      case "$": value += "$"; break;
      default:
        diagnostics.push(
          error("E0004", `Unknown escape sequence \\${escaped}`, { start: base + i - 2, end: base + i }),
        );
        value += escaped;
    }
  }
  return value;
}
