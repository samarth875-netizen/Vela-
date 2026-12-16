import { performance } from "node:perf_hooks";
import { parse } from "../src/parser/parser.ts";
import { check } from "../src/types/checker.ts";
import { runProgram } from "../src/interp/interp.ts";
import { compile } from "../src/compiler/compiler.ts";
import { runBytecode } from "../src/vm/vm.ts";
import { optimize } from "../src/optimizer/optimizer.ts";

interface Benchmark {
  readonly name: string;
  readonly source: string;
}

const benchmarks: readonly Benchmark[] = [
  {
    name: "fib(20) recursion",
    source: `
      fn fib(n: int) -> int {
        if n <= 1 { return n; }
        return fib(n - 1) + fib(n - 2);
      }
      fn main() { print(fib(20)); }
    `,
  },
  {
    name: "loop 200k",
    source: `
      fn main() {
        let i = 0;
        let total = 0;
        while i < 200000 { total = total + i; i = i + 1; }
        print(total);
      }
    `,
  },
  {
    name: "array 50k",
    source: `
      fn main() {
        let xs = [1, 2, 3];
        let i = 0;
        let total = 0;
        while i < 50000 {
          xs[0] = xs[1] + xs[2];
          total = total + xs[0];
          i = i + 1;
        }
        print(total);
      }
    `,
  },
];

function best(run: () => void, repetitions = 3): number {
  let fastest = Infinity;
  for (let i = 0; i < repetitions; i++) {
    const started = performance.now();
    run();
    fastest = Math.min(fastest, performance.now() - started);
  }
  return fastest;
}

console.log("benchmark             interp        vm    speedup");
for (const benchmark of benchmarks) {
  const { program, diagnostics } = parse(benchmark.source);
  if (diagnostics.length > 0) throw new Error(`${benchmark.name}: parse failed`);
  const checked = check(program);
  if (checked.diagnostics.length > 0) throw new Error(`${benchmark.name}: type errors`);

  const compiled = compile(optimize(program));
  const interpMs = best(() => runProgram(program));
  const vmMs = best(() => runBytecode(compiled.main));

  console.log(
    `${benchmark.name.padEnd(20)}${interpMs.toFixed(1).padStart(8)}ms${vmMs.toFixed(1).padStart(10)}ms${(interpMs / vmMs).toFixed(1).padStart(10)}x`,
  );
}
