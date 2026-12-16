# Vela

Vela is a statically typed programming language with two independent backends:
a tree-walking reference interpreter and a bytecode virtual machine.

Everything is implemented from scratch in TypeScript with no runtime
dependencies. The two backends are continuously cross-checked against each
other by a differential test harness.

![The Vela website hero](docs/screenshot-hero.png)

![The in-browser playground running Vela](docs/screenshot-playground.png)

## Status

v0.1 complete: lexer, parser, type checker with inference, reference
interpreter, bytecode compiler, stack VM, optimizer, CLI and REPL.

## Features

- `int`, `float`, `bool`, `string`, arrays, tuples, structs, enums and functions
- `let`/`const` bindings, `if`/`else`/`elif`, `while`, `for` over arrays and
  ranges, `break`/`continue`, `return`
- nested functions, closures, lambdas, and generic functions and structs
- `struct`/`enum` with `impl` methods, and `trait`/`impl Trait for Type`
- `match` expressions with destructuring and exhaustiveness checking
- `T?` optionals with nil-check narrowing, plus `throw` and `try`/`catch`
- Python-style indentation syntax (`def`, `elif`, `#`, no braces or semicolons)
  or classic braces and semicolons
- unification-based type inference with explicit function signatures
- multi-file programs with `import`, and `vela.toml` package manifests
- mark-sweep garbage collector over the VM's heap objects
- two backends that must agree on output *and* error messages
- seeded program generator and token-level mutation fuzzer
- AST optimizer: constant folding, short-circuit simplification, dead code elimination

## Layout

```
src/
  span.ts            source spans and positions
  diagnostics.ts     compiler diagnostics and rendering
  lexer/             tokens and the lexer
  ast/               syntax tree
  parser/            parser
  types/             type checker
  interp/            reference interpreter
  compiler/          bytecode compiler and disassembler
  vm/                stack virtual machine
  optimizer/         AST optimization passes
  formatter/         source formatter
  docs/              Markdown docs generator
  loader/            module loader (imports)
  pkg/               package manifests and lockfile
  lsp/               language server
  runtime/           shared operators, builtins and errors
  fuzz/              program generator, mutation fuzzer, differential harness
  cli/               command line interface
lib/                 standard library modules written in Vela
tests/unit/          unit tests per phase
tests/golden/        programs with expected output
docs/                bytecode reference and screenshots
examples/            sample programs
```

## Commands

```sh
npm test        # run the test suite (Node's built-in test runner)
npm run check   # type-check with tsc
npm run bench   # benchmark the interpreter against the VM
```

## Using Vela

```sh
npm run vela -- run examples/fizzbuzz.vela         # compile and execute on the VM
npm run vela -- interpret examples/fizzbuzz.vela   # execute with the reference interpreter
npm run vela -- check examples/fizzbuzz.vela       # parse and type-check only
npm run vela -- test examples/testing.vela         # run the in-language test blocks
npm run vela -- disasm examples/fibonacci.vela     # print the bytecode
npm run vela -- fmt --check examples/fizzbuzz.vela # formatter check (--write to apply)
npm run vela -- doc examples/fizzbuzz.vela         # generate Markdown docs
npm run vela -- repl                              # interactive prompt
npm run vela -- fuzz 500 1                         # differential fuzzing
npm run vela -- pkg init                          # create vela.toml
npm run vela -- lsp                               # language server on stdio
```

Standard library builtins: `print`, `len`, `str`, `abs`, `assert`, `upper`,
`lower`, `trim`, `find`, `split`, `join`, `substring`, `push`, `pop`, `slice`,
`sort`, `sqrt`, `floor`, `min`, `max`, `random`, `seedRandom`, `readLine`,
`readInt`.

## Website

The website and in-browser playground live in the sibling `Vela-Web`
repository: static HTML/CSS plus the real compiler and VM bundled for the
browser. `npm run build` there produces an uploadable `public/` folder;
`netlify.toml` is configured for Netlify, and any static host works.

## Language reference

See `SPEC.md` for the language specification and `docs/bytecode.md` for the
instruction set.

The project targets Node 24+, which runs TypeScript directly via type
stripping. `tsc` is only used for type checking.

See `ROADMAP.md` for milestones and `WORKLOG.md` for the time log.

## AI declaration

This project was built with AI assistance. The code - the Vela language,
its tooling and the website - was written by an AI coding agent (SubQ)
under human direction, and every change was verified by the test suite
(`npm test`), the type checker (`npm run check`) and differential execution
between the reference interpreter and the VM. The human maintainer set the
goals, reviewed the results and decided what shipped.
