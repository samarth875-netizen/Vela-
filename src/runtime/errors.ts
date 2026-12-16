import type { Span } from "../span.ts";
import type { Value } from "../interp/value.ts";

/** Maximum nested Vela calls before the runtime reports a stack overflow. */
export const MAX_CALL_DEPTH = 500;

/** Error raised by the runtime (interpreter or VM) during execution. */
export class VelaRuntimeError extends Error {
  readonly span: Span;
  /** Function names from innermost to outermost, filled while unwinding. */
  readonly trace: string[] = [];

  constructor(message: string, span: Span) {
    super(message);
    this.name = "VelaRuntimeError";
    this.span = span;
  }
}

/** A value thrown by Vela code with `throw`, travelling until a `catch`. */
export class VelaThrown extends Error {
  readonly value: Value;
  readonly span: Span;

  constructor(value: Value, span: Span) {
    super("uncaught error");
    this.name = "VelaThrown";
    this.value = value;
    this.span = span;
  }
}
