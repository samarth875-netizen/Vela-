# Vela Bytecode

The compiler lowers checked programs to a stack machine instruction set.
`vela disasm <file>` prints real listings; this document describes what the
instructions mean.

## Machine model

- **Operand stack** for temporaries.
- **Locals array** per call frame (parameters first, then block-scoped slots).
- **Globals table** shared by the whole program.
- **Struct registry** populated by `DEFINE_STRUCT` before any function runs.

## Instructions

| Instruction | Stack effect |
|---|---|
| `CONST k` | push constant `k` |
| `UNIT` | push unit |
| `POP` | discard the top |
| `GET_LOCAL s` | push local `s` |
| `SET_LOCAL s` | set local `s` to the top, leave the value |
| `DEFINE_LOCAL s` | pop into local `s` |
| `GET_GLOBAL n` | push global `n` |
| `SET_GLOBAL n` | set global `n`, leave the value |
| `DEFINE_GLOBAL n` | pop into global `n` |
| `GET_FIELD n` | `obj` → `obj.n` |
| `SET_FIELD n` | `obj value` → set field, leave value |
| `GET_INDEX` | `arr idx` → element |
| `SET_INDEX` | `arr idx value` → set element, leave value |
| `ADD SUB MUL DIV MOD` | pop two, push the arithmetic result |
| `EQ NEQ LT LE GT GE` | pop two, push the comparison result |
| `NEG NOT` | pop one, push the result |
| `JUMP t` | jump to absolute index `t` |
| `JUMP_IF_FALSE t` | peek a bool; jump to `t` when false (does not pop) |
| `JUMP_IF_TRUE t` | peek a bool; jump to `t` when true (does not pop) |
| `LOOP t` | jump to `t` (backward edge of a loop) |
| `CALL argc` | pop `argc` arguments and the callee, push the result |
| `RETURN` | pop and return from the current function |
| `BUILD_ARRAY n` | pop `n` elements into an array |
| `DEFINE_STRUCT n { ... }` | register a struct type and its fields |
| `BUILD_STRUCT n { ... }` | pop field values, validate them, push the struct |
| `CLOSURE k` | push a function value for the prototype in constant `k` |

## Control flow

`if` compiles to a conditional jump, a `POP` of the condition at the start of
each branch, and an unconditional jump over the else branch. `while` puts the
condition at the top of the loop and closes the back edge with `LOOP`. Jump
targets are absolute instruction indices, patched once the target is known.

## Functions and locals

Function prototypes carry their arity and total local slot count. Parameters
occupy slots `0..arity-1`; block scopes allocate and release slots after them,
and the compiler records the high-water mark as `localCount`. A call pushes
its arguments, then `CALL argc` moves them into a fresh frame's locals.

## Structs

Struct declarations execute `DEFINE_STRUCT` in the main chunk before any
function is called. Struct literals push their field values in source order;
`BUILD_STRUCT` rejects unknown, duplicate and missing fields.

## Assignment

`SET_*` instructions leave the assigned value on the stack, so assignment is
an expression. Statement positions follow it with `POP`.
