/** A half-open [start, end) range of offsets into the source text. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

export function span(start: number, end: number): Span {
  return { start, end };
}

export function mergeSpans(a: Span, b: Span): Span {
  return { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) };
}

export interface Position {
  /** 1-based line number. */
  readonly line: number;
  /** 1-based column number. */
  readonly column: number;
}

/** Converts a source offset into a 1-based line/column position. */
export function positionAt(source: string, offset: number): Position {
  const limit = Math.max(0, Math.min(offset, source.length));
  let line = 1;
  let column = 1;
  for (let i = 0; i < limit; i += 1) {
    if (source.charCodeAt(i) === 10 /* \n */) {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}

/** Returns the text of a 1-based line, without its trailing newline. */
export function lineTextAt(source: string, line: number): string {
  const lines = source.split("\n");
  return lines[line - 1] ?? "";
}
