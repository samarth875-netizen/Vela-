import type { Value } from "./value.ts";

interface Binding {
  value: Value;
  mutable: boolean;
}

/** Lexically scoped variable environment for the reference interpreter. */
export class Env {
  private readonly bindings = new Map<string, Binding>();
  private readonly parent: Env | null;

  constructor(parent: Env | null = null) {
    this.parent = parent;
  }

  /** Defines a name in this scope. Returns false if it already exists here. */
  define(name: string, value: Value, mutable: boolean): boolean {
    if (this.bindings.has(name)) return false;
    this.bindings.set(name, { value, mutable });
    return true;
  }

  lookup(name: string): Value | undefined {
    return this.find(name)?.value;
  }

  assign(name: string, value: Value): "ok" | "missing" | "immutable" {
    let env: Env | null = this;
    while (env !== null) {
      const binding = env.bindings.get(name);
      if (binding !== undefined) {
        if (!binding.mutable) return "immutable";
        binding.value = value;
        return "ok";
      }
      env = env.parent;
    }
    return "missing";
  }

  private find(name: string): Binding | undefined {
    let env: Env | null = this;
    while (env !== null) {
      const binding = env.bindings.get(name);
      if (binding !== undefined) return binding;
      env = env.parent;
    }
    return undefined;
  }
}
