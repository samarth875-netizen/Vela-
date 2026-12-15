import type { Span } from "../span.ts";

/** Error raised by the runtime (interpreter or VM) during execution. */
export class VelaRuntimeError extends Error {
  readonly span: Span;

  constructor(message: string, span: Span) {
    super(message);
    this.name = "VelaRuntimeError";
    this.span = span;
  }
}
