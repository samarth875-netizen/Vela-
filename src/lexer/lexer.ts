import type { Span } from "../span.ts";
import { error, type Diagnostic } from "../diagnostics.ts";
import { KEYWORDS, type Token, type TokenKind } from "./token.ts";

export interface LexResult {
  readonly tokens: readonly Token[];
  readonly diagnostics: readonly Diagnostic[];
}

export function lex(source: string): LexResult {
  return new Lexer(source).run();
}

class Lexer {
  private readonly source: string;
  private pos = 0;
  private readonly tokens: Token[] = [];
  private readonly diagnostics: Diagnostic[] = [];

  constructor(source: string) {
    this.source = source;
  }

  run(): LexResult {
    while (!this.atEnd()) {
      this.skipTrivia();
      if (this.atEnd()) break;
      this.scanToken();
    }
    this.tokens.push({ kind: "eof", lexeme: "", span: { start: this.pos, end: this.pos } });
    return { tokens: this.tokens, diagnostics: this.diagnostics };
  }

  // -- trivia -----------------------------------------------------------

  private skipTrivia(): void {
    for (;;) {
      const c = this.peek();
      if (c === " " || c === "\t" || c === "\r" || c === "\n") {
        this.pos += 1;
      } else if (c === "/" && this.peek(1) === "/") {
        this.pos += 2;
        while (!this.atEnd() && this.peek() !== "\n") this.pos += 1;
      } else if (c === "/" && this.peek(1) === "*") {
        this.skipBlockComment();
      } else {
        return;
      }
    }
  }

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

  // -- token dispatch -----------------------------------------------------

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
    let value = "";

    while (!this.atEnd()) {
      const c = this.peek();
      if (c === '"') {
        this.pos += 1;
        this.push("string_lit", start, value);
        return;
      }
      if (c === "\n") break;
      this.pos += 1;
      if (c === "\\") {
        if (this.atEnd()) break;
        const escaped = this.peek();
        this.pos += 1;
        switch (escaped) {
          case "n": value += "\n"; break;
          case "t": value += "\t"; break;
          case "r": value += "\r"; break;
          case "0": value += "\0"; break;
          case "\\": value += "\\"; break;
          case '"': value += '"'; break;
          default:
            this.diagnostics.push(
              error("E0004", `Unknown escape sequence \\${escaped}`, { start: this.pos - 2, end: this.pos }),
            );
            value += escaped;
        }
      } else {
        value += c;
      }
    }

    this.diagnostics.push(error("E0003", "Unterminated string literal", { start, end: this.pos }));
    this.push("string_lit", start, value);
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
      case "(": this.push("lparen", start); return;
      case ")": this.push("rparen", start); return;
      case "{": this.push("lbrace", start); return;
      case "}": this.push("rbrace", start); return;
      case "[": this.push("lbracket", start); return;
      case "]": this.push("rbracket", start); return;
      case ",": this.push("comma", start); return;
      case ".": this.push("dot", start); return;
      case ":": this.push("colon", start); return;
      case ";": this.push("semicolon", start); return;
      default:
        this.diagnostics.push(error("E0001", `Unexpected character '${c}'`, { start, end: this.pos }));
    }
  }

  // -- helpers ------------------------------------------------------------

  private push(kind: TokenKind, start: number, value?: number | string): void {
    const at: Span = { start, end: this.pos };
    const lexeme = this.source.slice(start, this.pos);
    this.tokens.push(value === undefined ? { kind, lexeme, span: at } : { kind, lexeme, span: at, value });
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
