# Roadmap

Estimates are for a full implementation. "Full scope" includes generics,
closures in the VM and a mark-sweep garbage collector.

| # | Milestone | Est. | Status |
|---|-----------|------|--------|
| M0 | Spec, scaffold, repo setup | 1h | done |
| M1 | Spans, diagnostics, lexer + tests | 3h | done |
| M2 | Parser, AST, error recovery + tests | 5h | done |
| M3 | Tree-walking interpreter | 4h | done |
| M4 | Type checker and inference | 6h | done |
| M5 | Bytecode compiler + disassembler | 6h | done |
| M6 | Stack VM | 5h | done |
| M7 | Differential harness + program fuzzer | 4h | done |
| M8 | Stdlib, CLI, REPL | 3h | done |
| M9 | Optimization passes (const folding, DCE, peephole) | 3h | done |
| M10 | Docs, golden corpus, polish, packaging | 3h | done |
| | Core total | ~43h | |

## Full-scope extensions

- Generics (parametric polymorphism in the type checker). (done)
- Closures captured by the VM. (done)
- Mark-sweep garbage collector for VM heap objects. (done)

## Follow-up surface

Each of these is a self-contained change on top of the core:

`match` expressions, modules/imports, a second codegen target (JS or wasm),
more optimizations, richer standard library.
