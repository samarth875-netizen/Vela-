# Vela

Vela is a statically typed programming language with two independent backends:
a tree-walking reference interpreter and a bytecode virtual machine.

Everything is implemented from scratch in TypeScript with no runtime
dependencies. The two backends are continuously cross-checked against each
other by a differential test harness.

## Status

v0.1 complete: lexer, parser, type checker with inference, reference
interpreter, bytecode compiler, stack VM, optimizer, CLI and REPL.

## Features

- `int`, `float`, `bool` and `string` values, arrays, structs and functions
- nested functions with closures that capture and mutate outer locals
- Python-style indentation syntax (`def`, `elif`, `#`, no braces or semicolons)
- `let`/`const` bindings, `if`/`else`, `while`, `return`
- generic functions (`fn id<T>(x: T) -> T`) instantiated per call site
- mark-sweep garbage collector over the VM's heap objects
- unification-based local type inference with explicit function signatures
- two backends that must agree on output *and* error messages
- seeded program fuzzer for differential testing
- AST optimizer: constant folding, short-circuit simplification, dead code elimination

## Layout

```
src/
  span.ts            source spans and positions
  diagnostics.ts     compiler diagnostics and rendering
  lexer/             tokens and the lexer
  parser/            AST and parser
  types/             type checker
  interp/            reference interpreter
  compiler/          bytecode compiler and disassembler
  vm/                stack virtual machine
  optimizer/         AST optimization passes
  runtime/           shared operators, builtins and errors
  fuzz/              program generator and differential harness
  cli/               command line interface
tests/unit/          unit tests per phase
tests/golden/        programs with expected output
docs/                bytecode reference
examples/            sample programs
```

## Commands

```sh
npm test        # run the unit tests (Node's built-in test runner)
npm run check   # type-check with tsc
```

## Using Vela

```sh
npm run vela -- run examples/fizzbuzz.vela        # compile and execute on the VM
npm run vela -- interpret examples/fizzbuzz.vela  # execute with the reference interpreter
npm run vela -- check examples/fizzbuzz.vela      # parse and type-check only
npm run vela -- disasm examples/fibonacci.vela    # print the bytecode
npm run vela -- repl                             # interactive prompt
npm run vela -- fuzz 500 1                        # differential fuzzing
```

Standard library builtins: `print`, `len`, `str`, `abs`.

## Language reference

See `SPEC.md` for the language specification and `docs/bytecode.md` for the
instruction set.

The project targets Node 24+, which runs TypeScript directly via type
stripping. `tsc` is only used for type checking.

See `ROADMAP.md` for milestones and `WORKLOG.md` for the time log.
