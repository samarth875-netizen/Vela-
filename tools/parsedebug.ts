import { readFileSync } from "node:fs";
import { parse } from "../src/parser/parser.ts";

const path = process.argv[2];
if (path === undefined) throw new Error("usage: parsedebug <file>");
const source = readFileSync(path, "utf8");
const { program, diagnostics } = parse(source);
console.dir(program, { depth: 8 });
for (const diagnostic of diagnostics) console.log("DIAG", diagnostic.code, diagnostic.message, diagnostic.span);
