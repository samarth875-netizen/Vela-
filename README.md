# Vela

Vela is a statically typed programming language with two independent backends:
a tree-walking reference interpreter and a bytecode virtual machine.

Everything is implemented from scratch in TypeScript with no runtime
dependencies. The two backends are continuously cross-checked against each
other by a differential test harness.

## Status

Milestone M6: bytecode VM.

## Layout

```
src/
  span.ts            source spans and positions
  diagnostics.ts     compiler diagnostics and rendering
  lexer/             tokens and the lexer
  parser/            AST and parser          (coming)
  types/             type checker           (coming)
  interp/            reference interpreter  (coming)
  compiler/          bytecode compiler      (coming)
  vm/                stack virtual machine  (coming)
tests/unit/          unit tests per phase
docs/                language spec and bytecode spec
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

The project targets Node 24+, which runs TypeScript directly via type
stripping. `tsc` is only used for type checking.

See `ROADMAP.md` for milestones and `WORKLOG.md` for the time log.
