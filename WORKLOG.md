# Worklog

Project time is tracked with Hackatime heartbeats (wakatime-cli) where
configured, and recorded manually here per session.

| Date | Milestone | Hours | Notes |
|------|-----------|-------|-------|
| 2026-12-15 | M0 | 1 | Spec, scaffold, repo setup |
| 2026-12-15 | M1 | 2 | Spans, diagnostics, token model, lexer, unit tests |
| 2026-12-15 | M2 | 4 | AST, recursive-descent parser, precedence, error recovery, parser tests |
| 2026-12-15 | M3 | 5 | Runtime values, environments, statements, expressions, builtins, runtime errors, interpreter tests |
| 2026-12-15 | M4 | 6 | Type representation, unification, inference, struct/function checking, diagnostics, checker tests |
| 2026-12-15 | M5 | 5 | Instruction set, chunk/disassembler, local scopes, jumps, structs, function prototypes |
| 2026-12-15 | M6 | 5 | Stack VM with frames, calls, index/field access, shared operator semantics, differential tests |
| 2026-12-15 | M7 | 3 | Seeded PRNG, type-correct program generator, differential harness, fuzz CLI |
| 2026-12-15 | M8 | 3 | Shared stdlib (print/len/str/abs), CLI (run/interpret/check/disasm/repl/fuzz), REPL, examples |
| 2026-12-15 | M9 | 3 | AST optimizer: constant folding, short-circuit simplification, dead code after return, behavior-preserving differential test |
| 2026-12-15 | M10 | 2 | Bytecode docs, golden corpus with dual-backend runner, final README |
| 2026-12-15 | Full scope | 4 | Closures: nested function declarations, upvalue cells, capture resolution, CLOSE_LOCAL, dual-backend tests |
| 2026-12-15 | Full scope | 4 | Generics: type parameters, rigid checking in bodies, per-call-site instantiation, scheme bindings, tests |
| 2026-12-15 | Full scope | 3 | Mark-sweep GC: heap registry, root scanning (stack/globals/frames/upvalues), collection stats, survival tests |
| 2026-12-16 | Python-style syntax | 3 | Indentation blocks (NEWLINE/INDENT/DEDENT), `def`/`elif`/`#` aliases, newline terminators, Python-style structs, example + golden test |
| 2026-12-16 | Language core | 3 | `for` over arrays and ranges, `break`/`continue` in both backends, loop contexts in the compiler, `LEN` opcode, tests |
| 2026-12-16 | Language core | 2 | Anonymous function expressions, callable value refactor, lambda inference and closure compilation, tests |
| 2026-12-16 | Language core | 4 | Enums/tagged unions, `match` with destructuring and exhaustiveness checking, variant constructors in both backends, `=>` token |
| 2026-12-16 | Language core | 3 | `T?` optionals, `nil`, null-safety errors on optional access, nil-check flow narrowing, directional assignability |
| 2026-12-16 | Language core | 3 | Module loader: inline imports (`import "file.vela";`, `import name;`), dedupe, cycle detection, source-mapped diagnostics, CLI integration |
| 2026-12-16 | Language core | 3 | Generic structs: type parameters, instantiation at literals, substituted field types, `Box<int>` annotations, tests |
| 2026-12-16 | Language core | 4 | Methods: `impl` blocks, mangled method globals, method registry in checker and both runtimes, bound-method dispatch, tests |
| 2026-12-16 | Language core | 4 | Traits: declarations with signatures, `impl Trait for Type` validation, trait types, implementation registry, dynamic dispatch, assignability, tests |
| 2026-12-16 | Language core | 3 | String interpolation (`"${expr}"` desugared to `str` concatenation) and tuple types with literal-only indexing, tests |
| 2026-12-16 | Language core | 4 | Error handling: `throw`, `try`/`catch`/`except`, `VelaThrown` in both backends, VM handler stack with break/continue cleanup, tests |
| 2026-12-16 | Language core | 4 | Type aliases, recursive struct types (two-phase declaration), post-if nil narrowing, stdlib growth (strings, collections, math, seeded RNG) |
| 2026-12-16 | Runtime & process | 2 | Stack-overflow guard in both backends, benchmark harness (interp vs VM), CI workflow |
| 2026-12-16 | Quality | 2 | Token-level mutation fuzzer, VM/interp step limits, string/array resource caps, parser progress guards (OOM fix) |
| 2026-12-16 | Developer experience | 3 | In-language test framework: `test` blocks, `assert` builtin, `vela test` command, dual-backend runners |
| 2026-12-16 | Developer experience | 1 | TextMate grammar and language configuration for editors, Zed notes, JSON smoke tests |
| 2026-12-16 | Ecosystem | 3 | Package manager: `vela.toml` parser, dependency-aware loader resolution, `vela pkg init/lock/list`, lockfile, tests |
| 2026-12-16 | Debugger | 2 | Stack traces on runtime errors (frame unwinding), opcode profiler in the VM, `vela run --profile`, trace rendering in the CLI |
| 2026-12-16 | Developer experience | 3 | LSP server: JSON-RPC framing, diagnostics publishing, hover, go-to-definition, completion, `vela lsp` command, tests |
| 2026-12-16 | Runtime | 2 | Tail-call elimination in the VM (frame reuse on CALL+RETURN), active-prototype constant fix, tests |
| 2026-12-16 | Developer experience | 3 | Formatter: comment-preserving token printer, canonical spacing/indentation, `vela fmt --write/--check`, tests |
| 2026-12-16 | Developer experience | 2 | Docs generator: doc-comment association, Markdown for types/functions, `vela doc --out`, tests |
| 2026-12-16 | Developer experience | 3 | Persistent REPL: checker and VM sessions, rebinding via `forget`, expression echoing, statement wrapping |
| 2026-12-16 | Quality | 2 | Bounded string interning with an identity fast path, spec conformance suite tied to SPEC.md |
