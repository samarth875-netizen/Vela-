# Vela Language Specification

Draft v0.1. This document is the source of truth for the implementation.

## Overview

Vela is a statically typed, imperative language. Programs are compiled to
bytecode and executed on a stack VM; a tree-walking interpreter serves as the
reference semantics. Both backends must produce identical output for every
valid program.

## Source text

- Unicode text. Lines are separated by `\n` or `\r\n`.
- `//` starts a line comment.
- `/* ... */` is a block comment; block comments nest.
- Identifiers: `[A-Za-z_][A-Za-z0-9_]*`.
- Keywords: `let const fn if else while return struct true false`.

## Literals

- Integer: `42`, `0`, `007` (decimal only for now).
- Float: `3.14`, `1e3`, `2.5e-2`.
- String: `"hello"` with escapes `\n \t \r \0 \\ \"`.
- Boolean: `true`, `false`.

## Types

- `int`, `float`, `bool`, `string`
- `[T]` array of `T`
- struct types, declared with `struct Name { field: T; ... }`
- function types `fn(T, ...) -> R`
- `unit` for functions and expressions that produce no value

Types are inferred locally by unification; function signatures are explicit.
`fn name<T, ...>` declares type parameters: the body checks `T` abstractly
(rigid), and every call site instantiates the parameters with fresh inference
variables, so one function can be used at many types.

## Bindings

- `let name = expr;` declares a mutable binding (its type is inferred).
- `const name = expr;` declares an immutable binding.
- Arrays, struct fields and `let` bindings are mutable; `const` bindings are not.

## Expressions and statements

Grammar (informal):

```
program    := decl* EOF
decl       := fnDecl | structDecl | letDecl
fnDecl     := 'fn' IDENT typeParams? '(' params? ')' ('->' type)? block
typeParams := '<' IDENT (',' IDENT)* '>'
params     := param (',' param)*
param      := IDENT ':' type
structDecl := 'struct' IDENT '{' (IDENT ':' type ';')* '}'
letDecl    := ('let' | 'const') IDENT (':' type)? '=' expr ';'

block      := '{' stmt* '}'
stmt       := letDecl | ifStmt | whileStmt | returnStmt | exprStmt | block | fnDecl
ifStmt     := 'if' expr block ('else' (ifStmt | block))?
whileStmt  := 'while' expr block
returnStmt := 'return' expr? ';'
exprStmt   := expr ';'

expr       := logicOr
logicOr    := logicAnd ('||' logicAnd)*
logicAnd   := equality ('&&' equality)*
equality   := comparison (('==' | '!=') comparison)*
comparison := term (('<' | '<=' | '>' | '>=') term)*
term       := factor (('+' | '-') factor)*
factor     := unary (('*' | '/' | '%') unary)*
unary      := ('!' | '-') unary | call
call       := primary ('(' args? ')' | '[' expr ']' | '.' IDENT)*
primary    := INT | FLOAT | STRING | 'true' | 'false'
            | IDENT | '(' expr ')' | arrayLit | structLit
```

### Indentation syntax

Blocks can be written in brace style (`{ ... }` with `;` terminators) or in
Python style:

```python
struct Point:
  x: int
  y: int

def manhattan(p: Point) -> int:
  return abs(p.x) + abs(p.y)

def main():
  let p = Point { x: -3, y: 4 }
  if p.x < 0:
    print("left")
  elif p.x == 0:
    print("origin")
  else:
    print(manhattan(p))
```

In Python style, `:` plus indentation replaces braces, newlines terminate
statements, `def` is a synonym for `fn`, `elif` is `else if`, and `#` starts a
line comment. Indented blocks cannot be nested inside brace blocks.

## Semantics

- Lexical scoping; functions are first-class values, and nested functions
  capture their enclosing locals by reference (closures).
- Evaluation is strict and left-to-right.
- Integer division truncates toward zero; division by zero is a runtime error.
- Array indices are bounds-checked; out-of-bounds is a runtime error.
- Every runtime error carries the source span of the offending expression.

## Backends

1. Tree-walking interpreter: reference implementation.
2. Bytecode compiler + stack VM: production backend.

The differential harness generates random programs and requires both backends
to agree on stdout, exit status and runtime errors.

## Bytecode

Documented in `docs/bytecode.md` once the instruction set is frozen (M5).
