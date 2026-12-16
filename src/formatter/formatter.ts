import { lex, type Comment } from "../lexer/lexer.ts";
import type { Token, TokenKind } from "../lexer/token.ts";

export interface FormatResult {
  readonly text: string;
  readonly changed: boolean;
}

/**
 * Formats Vela source: canonical spacing, two-space indentation following
 * brace/indent structure, comments preserved, one blank line between blocks.
 * Invalid source (lexer errors) is returned unchanged.
 */
export function format(source: string): FormatResult {
  const { tokens, comments, diagnostics } = lex(source, { preserveNewlines: true });
  if (diagnostics.length > 0) return { text: source, changed: false };
  const text = new Printer(source).print(tokens, comments);
  return { text, changed: text !== source };
}

type Item =
  | { readonly kind: "token"; readonly token: Token }
  | { readonly kind: "comment"; readonly comment: Comment };

function itemOffset(item: Item): number {
  return item.kind === "token" ? item.token.span.start : item.comment.span.start;
}

const INDENT = "  ";

class Printer {
  private readonly source: string;
  private readonly lines: string[] = [];
  private line = "";
  private level = 0;
  private lineLevel = 0;
  private last: TokenKind | null = null;
  private beforeLast: TokenKind | null = null;

  constructor(source: string) {
    this.source = source;
  }

  print(tokens: readonly Token[], comments: readonly Comment[]): string {
    const items: Item[] = [
      ...tokens.filter((token) => token.kind !== "eof").map((token) => ({ kind: "token" as const, token })),
      ...comments.map((comment) => ({ kind: "comment" as const, comment })),
    ].sort((a, b) => itemOffset(a) - itemOffset(b));

    items.forEach((item, index) => {
      if (item.kind === "comment") {
        this.comment(item.comment);
        return;
      }
      const token = item.token;
      switch (token.kind) {
        case "newline": {
          this.flush();
          const next = items[index + 1];
          if (next !== undefined && this.lines.length > 0) {
            const gap = this.source.slice(token.span.end, itemOffset(next));
            if ((gap.match(/\n/g)?.length ?? 0) >= 2) this.lines.push("");
          }
          return;
        }
        case "indent":
          this.level += 1;
          return;
        case "dedent":
          this.level = Math.max(0, this.level - 1);
          return;
        case "lbrace":
          this.append(token);
          this.level += 1;
          return;
        case "rbrace":
          this.level = Math.max(0, this.level - 1);
          this.append(token);
          return;
        default:
          this.append(token);
      }
    });

    this.flush();
    return `${this.lines.join("\n").replace(/^\n+/, "").replace(/\n+$/, "")}\n`;
  }

  private comment(comment: Comment): void {
    const text = comment.text.trimEnd();
    if (this.line.length === 0) {
      this.lines.push(INDENT.repeat(this.level) + text);
      return;
    }
    this.line += ` ${text}`;
    if (!comment.block) this.flush();
  }

  private append(token: Token): void {
    if (this.line.length === 0) this.lineLevel = this.level;
    if (this.line.length > 0 && needsSpace(this.beforeLast, this.last, token.kind)) this.line += " ";
    this.line += token.lexeme;
    this.beforeLast = this.last;
    this.last = token.kind;
  }

  private flush(): void {
    if (this.line.length > 0) this.lines.push(INDENT.repeat(this.lineLevel) + this.line);
    this.line = "";
    this.last = null;
    this.beforeLast = null;
  }
}

function isOperator(kind: TokenKind | null): boolean {
  switch (kind) {
    case "plus":
    case "minus":
    case "star":
    case "slash":
    case "percent":
    case "eq":
    case "neq":
    case "lt":
    case "le":
    case "gt":
    case "ge":
    case "and":
    case "or":
    case "assign":
    case "bang":
    case "fat_arrow":
    case "arrow":
      return true;
    default:
      return false;
  }
}

function needsSpace(before: TokenKind | null, previous: TokenKind | null, current: TokenKind): boolean {
  if (previous === null) return false;

  switch (current) {
    case "rparen":
    case "rbracket":
    case "comma":
    case "semicolon":
    case "colon":
    case "dot":
    case "dotdot":
    case "question":
      return false;
    case "rbrace":
      return previous !== "lbrace";
    default:
      break;
  }

  switch (previous) {
    case "lparen":
    case "lbracket":
    case "dot":
    case "dotdot":
    case "bang":
    case "question":
      return false;
    case "minus": {
      const unary =
        before === null ||
        before === "assign" ||
        before === "lparen" ||
        before === "lbracket" ||
        before === "comma" ||
        before === "colon" ||
        before === "kw_return" ||
        before === "fat_arrow" ||
        before === "arrow" ||
        before === "lbrace" ||
        before === "semicolon" ||
        isOperator(before);
      return !unary;
    }
    default:
      break;
  }

  if (current === "lparen") return previous.startsWith("kw_");
  if (current === "lbracket") {
    return !(previous === "ident" || previous === "rparen" || previous === "rbracket");
  }
  return true;
}
