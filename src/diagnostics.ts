import type { Span } from "./span.ts";
import { lineTextAt, positionAt } from "./span.ts";

export type Severity = "error" | "warning";

export interface Diagnostic {
  readonly severity: Severity;
  readonly code: string;
  readonly message: string;
  readonly span: Span;
}

export function error(code: string, message: string, at: Span): Diagnostic {
  return { severity: "error", code, message, span: at };
}

export function warning(code: string, message: string, at: Span): Diagnostic {
  return { severity: "warning", code, message, span: at };
}

/** Renders a diagnostic with file:line:column header, source line and caret. */
export function renderDiagnostic(
  source: string,
  diagnostic: Diagnostic,
  filename = "<input>",
): string {
  const start = positionAt(source, diagnostic.span.start);
  const end = positionAt(source, diagnostic.span.end);
  const text = lineTextAt(source, start.line).replace(/\r$/, "");
  const caretOffset = start.column - 1;
  const caretWidth =
    end.line === start.line
      ? Math.max(1, end.column - start.column)
      : Math.max(1, text.length - caretOffset);
  const gutter = String(start.line);
  const pad = " ".repeat(gutter.length);

  return [
    `${filename}:${start.line}:${start.column}: ${diagnostic.severity}[${diagnostic.code}]: ${diagnostic.message}`,
    `${pad} |`,
    `${gutter} | ${text}`,
    `${pad} | ${" ".repeat(caretOffset)}${"^".repeat(caretWidth)}`,
  ].join("\n");
}
