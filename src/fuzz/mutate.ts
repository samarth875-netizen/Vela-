import { Rng } from "./rng.ts";
import { lex } from "../lexer/lexer.ts";

/** Tokens injected by mutations: valid Vela fragments of every shape. */
const REPLACEMENTS: readonly string[] = [
  "0", "1", "-1", "42", "3.14", '"x"', '"${1}"', "true", "false", "nil",
  "let", "fn", "if", "else", "elif", "while", "for", "in", "break", "continue",
  "return", "struct", "enum", "impl", "trait", "type", "match", "try", "throw", "catch", "import",
  "+", "-", "*", "/", "%", "==", "!=", "<", "<=", ">", ">=", "&&", "||", "!", "=", "=>", "->", "..",
  "(", ")", "{", "}", "[", "]", ",", ":", ";", ".", "?", "_",
];

/**
 * Token-level mutation of a program: deletes, inserts, replaces or swaps a
 * few tokens. The result is usually invalid - that is the point: the compiler
 * front end and the VM must handle it without crashing.
 */
export function mutate(source: string, seed: number): string {
  const rng = new Rng(seed);
  const { tokens } = lex(source);
  const parts = tokens
    .filter((token) => token.kind !== "eof" && token.kind !== "newline" && token.kind !== "indent" && token.kind !== "dedent")
    .map((token) => token.lexeme);
  if (parts.length === 0) return source;

  const mutations = rng.int(1, 3);
  for (let i = 0; i < mutations; i++) {
    const choice = rng.int(0, 3);
    const index = rng.int(0, parts.length - 1);
    if (choice === 0) {
      parts.splice(index, 1);
    } else if (choice === 1) {
      parts.splice(index, 0, rng.pick(REPLACEMENTS));
    } else if (choice === 2) {
      parts[index] = rng.pick(REPLACEMENTS);
    } else {
      const other = rng.int(0, parts.length - 1);
      const temporary = parts[index]!;
      parts[index] = parts[other]!;
      parts[other] = temporary;
    }
    if (parts.length === 0) parts.push(rng.pick(REPLACEMENTS));
  }
  return parts.join(" ");
}
