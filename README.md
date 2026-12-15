# Vela

Vela is a statically typed programming language with two independent backends:
a tree-walking reference interpreter and a bytecode virtual machine.

Everything is implemented from scratch in TypeScript with no runtime
dependencies. The two backends are continuously cross-checked against each
other by a differential test harness.

## Status

Milestone M3: reference interpreter.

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

The project targets Node 24+, which runs TypeScript directly via type
stripping. `tsc` is only used for type checking.

See `ROADMAP.md` for milestones and `WORKLOG.md` for the time log.
