import { Rng } from "./rng.ts";

/**
 * Random Vela program generator. Programs are type-correct by construction:
 * every expression is built for a known type, variables are tracked in an
 * environment, and loops always terminate (bounded counters).
 */
export function generateProgram(seed: number): string {
  return new Generator(new Rng(seed)).program();
}

type VarType = "int" | "float" | "bool" | "string" | "int_array" | "pair";

interface Variable {
  readonly name: string;
  readonly type: VarType;
}

class Generator {
  private readonly rng: Rng;
  private readonly lines: string[] = [];
  private readonly vars: Variable[] = [];
  private depth = 0;
  private counter = 0;

  constructor(rng: Rng) {
    this.rng = rng;
  }

  program(): string {
    this.line("struct Pair { a: int; b: int; }");
    this.line("");
    this.line("fn helper(p: Pair, n: int) -> int {");
    this.indent(() => {
      this.line("let acc = p.a + n;");
      this.line("if acc > 0 { acc = acc * 2; } else { acc = acc - 1; }");
      this.line("return acc;");
    });
    this.line("}");
    this.line("");
    this.line("fn main() {");
    this.indent(() => {
      const declarations = this.rng.int(3, 5);
      for (let i = 0; i < declarations; i++) this.declareVariable();
      const statements = this.rng.int(3, 6);
      for (let i = 0; i < statements; i++) this.statement();
    });
    this.line("}");
    return `${this.lines.join("\n")}\n`;
  }

  // -- declarations -------------------------------------------------------

  private declareVariable(): void {
    const type = this.rng.pick<VarType>(["int", "int", "float", "bool", "string", "int_array", "pair"]);
    const name = `v${this.counter++}`;
    switch (type) {
      case "int_array": {
        const elements = Array.from({ length: this.rng.int(1, 3) }, () => this.intExpr(1));
        this.line(`let ${name} = [${elements.join(", ")}];`);
        break;
      }
      case "pair":
        this.line(`let ${name} = Pair { a: ${this.intExpr(1)}, b: ${this.intExpr(1)} };`);
        break;
      default:
        this.line(`let ${name} = ${this.expr(type, 2)};`);
    }
    this.vars.push({ name, type });
  }

  // -- statements ---------------------------------------------------------

  private statement(): void {
    const choice = this.rng.int(0, 5);
    switch (choice) {
      case 0:
        this.printStatement();
        return;
      case 1:
        this.ifStatement();
        return;
      case 2:
        this.whileStatement();
        return;
      case 3:
      case 4:
        this.assignStatement();
        return;
      default:
        this.line(`print(helper(Pair { a: ${this.intExpr(1)}, b: ${this.intExpr(1)} }, ${this.intExpr(1)}));`);
    }
  }

  private printStatement(): void {
    const type = this.rng.pick<VarType>(["int", "float", "bool", "string", "int_array", "pair"]);
    if (type === "int_array" || type === "pair") {
      const variables = this.vars.filter((v) => v.type === type);
      if (variables.length > 0) {
        this.line(`print(${this.rng.pick(variables).name});`);
        return;
      }
    }
    this.line(`print(${this.expr(type === "int_array" || type === "pair" ? "int" : type, 1)});`);
  }

  private ifStatement(): void {
    this.line(`if ${this.boolExpr(2)} {`);
    this.indent(() => this.line(`print(${this.intExpr(1)});`));
    this.line("} else {");
    this.indent(() => this.line(`print(${this.intExpr(1)});`));
    this.line("}");
  }

  private whileStatement(): void {
    const counter = `i${this.counter++}`;
    const bound = this.rng.int(0, 3);
    this.line(`let ${counter} = 0;`);
    this.line(`while ${counter} < ${bound} {`);
    this.indent(() => {
      this.line(`print(${this.intExpr(1)} + ${counter});`);
      this.line(`${counter} = ${counter} + 1;`);
    });
    this.line("}");
  }

  private assignStatement(): void {
    if (this.vars.length === 0) return;
    const variable = this.rng.pick(this.vars);
    switch (variable.type) {
      case "int_array":
        this.line(`${variable.name}[0] = ${this.intExpr(1)};`);
        return;
      case "pair":
        this.line(`${variable.name}.${this.rng.pick(["a", "b"])} = ${this.intExpr(1)};`);
        return;
      default:
        this.line(`${variable.name} = ${this.expr(variable.type, 2)};`);
    }
  }

  // -- expressions --------------------------------------------------------

  private expr(type: Exclude<VarType, "int_array" | "pair">, depth: number): string {
    switch (type) {
      case "int": return this.intExpr(depth);
      case "float": return this.floatExpr(depth);
      case "bool": return this.boolExpr(depth);
      case "string": return this.stringExpr(depth);
    }
  }

  private intExpr(depth: number): string {
    const variables = this.vars.filter((v) => v.type === "int");
    const arrays = this.vars.filter((v) => v.type === "int_array");
    if (depth <= 0 || this.rng.chance(0.3)) {
      if (arrays.length > 0 && this.rng.chance(0.2)) return `len(${this.rng.pick(arrays).name})`;
      if (variables.length > 0 && this.rng.chance(0.5)) return this.rng.pick(variables).name;
      return String(this.rng.int(-5, 9));
    }
    switch (this.rng.int(0, 3)) {
      case 0: return `(${this.intExpr(depth - 1)} + ${this.intExpr(depth - 1)})`;
      case 1: return `(${this.intExpr(depth - 1)} * ${this.intExpr(depth - 1)})`;
      case 2: return `(${this.intExpr(depth - 1)} - ${this.intExpr(depth - 1)})`;
      default: {
        // A square plus one is always positive, so division cannot fail.
        const value = this.intExpr(depth - 1);
        const divisor = `(${value} * ${value} + 1)`;
        return this.rng.chance(0.5)
          ? `(${this.intExpr(depth - 1)} / ${divisor})`
          : `(${this.intExpr(depth - 1)} % ${divisor})`;
      }
    }
  }

  private floatExpr(depth: number): string {
    const variables = this.vars.filter((v) => v.type === "float");
    if (depth <= 0 || this.rng.chance(0.35)) {
      if (variables.length > 0 && this.rng.chance(0.5)) return this.rng.pick(variables).name;
      return `${this.rng.int(0, 9)}.${this.rng.int(1, 99)}`;
    }
    switch (this.rng.int(0, 3)) {
      case 0: return `(${this.intExpr(depth - 1)} + ${this.floatExpr(depth - 1)})`;
      case 1: return `(${this.floatExpr(depth - 1)} * ${this.intExpr(depth - 1)})`;
      case 2: return `(${this.floatExpr(depth - 1)} - ${this.floatExpr(depth - 1)})`;
      default: {
        const value = this.intExpr(depth - 1);
        return `(${this.floatExpr(depth - 1)} / (${value} * ${value} + 1))`;
      }
    }
  }

  private boolExpr(depth: number): string {
    const variables = this.vars.filter((v) => v.type === "bool");
    if (depth <= 0 || this.rng.chance(0.35)) {
      if (variables.length > 0 && this.rng.chance(0.5)) return this.rng.pick(variables).name;
      return this.rng.chance(0.5) ? "true" : "false";
    }
    switch (this.rng.int(0, 4)) {
      case 0: return `(${this.intExpr(depth - 1)} < ${this.intExpr(depth - 1)})`;
      case 1: return `(${this.intExpr(depth - 1)} == ${this.intExpr(depth - 1)})`;
      case 2: return `(${this.boolExpr(depth - 1)} && ${this.boolExpr(depth - 1)})`;
      case 3: return `!(${this.boolExpr(depth - 1)})`;
      default: return `(${this.stringExpr(depth - 1)} == ${this.stringExpr(depth - 1)})`;
    }
  }

  private stringExpr(depth: number): string {
    const variables = this.vars.filter((v) => v.type === "string");
    if (depth <= 0 || this.rng.chance(0.4)) {
      if (variables.length > 0 && this.rng.chance(0.5)) return this.rng.pick(variables).name;
      return this.rng.pick(['"a"', '"hello"', '"x y"', '"vela"']);
    }
    return `(${this.stringExpr(depth - 1)} + ${this.stringExpr(depth - 1)})`;
  }

  // -- output helpers -----------------------------------------------------

  private line(text: string): void {
    this.lines.push(`${"  ".repeat(this.depth)}${text}`);
  }

  private indent(body: () => void): void {
    this.depth += 1;
    body();
    this.depth -= 1;
  }
}
