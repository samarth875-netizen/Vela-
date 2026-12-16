import { readFileSync } from "node:fs";
import { lex } from "../src/lexer/lexer.ts";

const path = process.argv[2];
const source = path === undefined ? process.argv[3] ?? "" : readFileSync(path, "utf8");
const result = lex(source);
for (const token of result.tokens) {
  console.log(`${token.kind} [${token.span.start},${token.span.end}) ${JSON.stringify(token.lexeme)}`);
}
for (const diagnostic of result.diagnostics) console.log("DIAG", diagnostic.message);
