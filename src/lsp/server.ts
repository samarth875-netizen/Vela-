import { pathToFileURL } from "node:url";
import { positionAt } from "../span.ts";
import { parse } from "../parser/parser.ts";
import { check } from "../types/checker.ts";
import type { Diagnostic } from "../diagnostics.ts";
import { BUILTIN_NAMES } from "../runtime/builtins.ts";
import { KEYWORDS } from "../lexer/token.ts";

// -- protocol types -----------------------------------------------------------

export interface LspPosition {
  readonly line: number;
  readonly character: number;
}

export interface LspRange {
  readonly start: LspPosition;
  readonly end: LspPosition;
}

export interface LspDiagnostic {
  readonly range: LspRange;
  readonly severity: number;
  readonly source: string;
  readonly message: string;
  readonly code?: string;
}

export interface JsonRpcMessage {
  readonly jsonrpc?: string;
  readonly id?: number | string;
  readonly method?: string;
  readonly params?: unknown;
  readonly result?: unknown;
}

// -- document analysis ----------------------------------------------------------

/** Blanks out `import` lines so a single document can be parsed on its own. */
function stripImports(source: string): string {
  return source.replace(/^[ \t]*import[ \t]+[^\n]*$/gm, (line) => " ".repeat(line.length));
}

export function toLspRange(source: string, span: { start: number; end: number }): LspRange {
  const start = positionAt(source, span.start);
  const end = positionAt(source, span.end);
  return {
    start: { line: start.line - 1, character: start.column - 1 },
    end: { line: end.line - 1, character: end.column - 1 },
  };
}

export function analyze(source: string): LspDiagnostic[] {
  const prepared = stripImports(source);
  const { program, diagnostics } = parse(prepared);
  const all: Diagnostic[] = [...diagnostics];
  if (diagnostics.length === 0) all.push(...check(program).diagnostics);
  return all.map((diagnostic) => ({
    range: toLspRange(source, diagnostic.span),
    severity: diagnostic.severity === "error" ? 1 : 2,
    source: "vela",
    message: diagnostic.message,
    code: diagnostic.code,
  }));
}

// -- editor features --------------------------------------------------------------

interface WordAt {
  readonly word: string;
  readonly offset: number;
}

export function wordAt(source: string, position: LspPosition): WordAt | null {
  const lines = source.split("\n");
  const line = lines[position.line];
  if (line === undefined) return null;
  let lineStart = 0;
  for (let i = 0; i < position.line; i++) lineStart += (lines[i]?.length ?? 0) + 1;
  for (const match of line.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
    const start = match.index;
    const end = start + match[0].length;
    if (position.character >= start && position.character <= end) {
      return { word: match[0], offset: lineStart + start };
    }
  }
  return null;
}

const KEYWORD_DOCS: Record<string, string> = {
  fn: "Declares a function (`def` is a synonym).",
  def: "Declares a function (`fn` is a synonym).",
  let: "Declares a mutable binding with an inferred or annotated type.",
  const: "Declares an immutable binding.",
  struct: "Declares a struct type with named fields.",
  enum: "Declares a tagged union with variants.",
  trait: "Declares a trait: a set of method signatures.",
  impl: "Implements methods, optionally for a trait: `impl Trait for Type`.",
  match: "Matches a value against patterns; arms are `pattern => expression`.",
  type: "Declares a type alias.",
  import: "Inlines another Vela file (`import name;` or `import \"path.vela\";`).",
  test: "Declares a test block, executed by `vela test`.",
  try: "Runs a block, catching thrown values with `catch name`.",
  throw: "Raises a value as an error.",
  for: "Iterates an array or a range (`0..n`).",
  while: "Loops while the condition is true.",
  if: "Conditional. Supports `else` and `elif`.",
  nil: "The empty value of an optional type `T?`.",
  true: "Boolean literal.",
  false: "Boolean literal.",
};

export function hoverAt(source: string, position: LspPosition): { contents: string } | null {
  const found = wordAt(source, position);
  if (found === null) return null;
  const doc = KEYWORD_DOCS[found.word];
  if (doc !== undefined) return { contents: `**${found.word}**\n\n${doc}` };
  if (BUILTIN_NAMES.includes(found.word)) return { contents: `**${found.word}**\n\nStandard library builtin.` };
  const definition = definitionAt(source, position);
  if (definition !== null) {
    const line = source.split("\n")[definition.start.line] ?? "";
    return { contents: `**${found.word}**\n\n\`\`\`vela\n${line.trim()}\n\`\`\`` };
  }
  return { contents: `**${found.word}**` };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function definitionAt(source: string, position: LspPosition): LspRange | null {
  const found = wordAt(source, position);
  if (found === null) return null;
  const word = escapeRegExp(found.word);
  const pattern = new RegExp(
    `(?:\\b(?:let|const|fn|def|struct|enum|trait|type|test)\\s+${word}\\b)|(?:\\b${word}\\s*:)`,
  );
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const match = pattern.exec(lines[i] ?? "");
    if (match !== null) {
      return {
        start: { line: i, character: match.index },
        end: { line: i, character: match.index + match[0].length },
      };
    }
  }
  return null;
}

export function completions(source: string): string[] {
  const words = new Set<string>([
    ...KEYWORDS.keys(),
    ...BUILTIN_NAMES,
    "int",
    "float",
    "bool",
    "string",
    "unit",
  ]);
  for (const match of source.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) words.add(match[0]);
  return [...words].sort();
}

// -- JSON-RPC transport -------------------------------------------------------------

export function encodeMessage(message: unknown): Buffer {
  const body = JSON.stringify(message);
  return Buffer.from(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`, "utf8");
}

export function decodeMessages(buffer: Buffer): { messages: JsonRpcMessage[]; rest: Buffer } {
  const messages: JsonRpcMessage[] = [];
  let rest = buffer;
  for (;;) {
    const headerEnd = rest.indexOf("\r\n\r\n");
    if (headerEnd === -1) break;
    const header = rest.subarray(0, headerEnd).toString("utf8");
    const match = /Content-Length:\s*(\d+)/i.exec(header);
    if (match === null) {
      rest = rest.subarray(headerEnd + 4);
      continue;
    }
    const length = Number(match[1]);
    const bodyStart = headerEnd + 4;
    if (rest.length < bodyStart + length) break;
    const body = rest.subarray(bodyStart, bodyStart + length).toString("utf8");
    messages.push(JSON.parse(body) as JsonRpcMessage);
    rest = rest.subarray(bodyStart + length);
  }
  return { messages, rest };
}

// -- server ---------------------------------------------------------------------------

type Send = (message: unknown) => void;

interface DocumentParams {
  readonly textDocument?: { readonly uri?: string; readonly text?: string };
  readonly contentChanges?: readonly { readonly text?: string }[];
  readonly position?: LspPosition;
}

function reply(send: Send, id: number | string, result: unknown): void {
  send({ jsonrpc: "2.0", id, result });
}

function publish(send: Send, uri: string, source: string): void {
  send({
    jsonrpc: "2.0",
    method: "textDocument/publishDiagnostics",
    params: { uri, diagnostics: analyze(source) },
  });
}

/**
 * Handles one message. Returns false when the server should exit.
 */
export function handleMessage(
  message: JsonRpcMessage,
  documents: Map<string, string>,
  send: Send,
): boolean {
  const params = (message.params ?? {}) as DocumentParams;
  switch (message.method) {
    case "initialize":
      if (message.id !== undefined) {
        reply(send, message.id, {
          capabilities: {
            textDocumentSync: 1,
            hoverProvider: true,
            definitionProvider: true,
            completionProvider: { triggerCharacters: ["."] },
          },
          serverInfo: { name: "vela-lsp", version: "0.1.0" },
        });
      }
      return true;
    case "initialized":
      return true;
    case "shutdown":
      if (message.id !== undefined) reply(send, message.id, null);
      return true;
    case "exit":
      return false;
    case "textDocument/didOpen": {
      const uri = params.textDocument?.uri;
      const text = params.textDocument?.text;
      if (uri !== undefined && text !== undefined) {
        documents.set(uri, text);
        publish(send, uri, text);
      }
      return true;
    }
    case "textDocument/didChange": {
      const uri = params.textDocument?.uri;
      const text = params.contentChanges?.[0]?.text;
      if (uri !== undefined && text !== undefined) {
        documents.set(uri, text);
        publish(send, uri, text);
      }
      return true;
    }
    case "textDocument/didSave": {
      const uri = params.textDocument?.uri;
      if (uri !== undefined) publish(send, uri, documents.get(uri) ?? "");
      return true;
    }
    case "textDocument/hover": {
      const uri = params.textDocument?.uri;
      const source = uri === undefined ? undefined : documents.get(uri);
      if (message.id !== undefined && source !== undefined && params.position !== undefined) {
        reply(send, message.id, hoverAt(source, params.position));
      } else if (message.id !== undefined) {
        reply(send, message.id, null);
      }
      return true;
    }
    case "textDocument/definition": {
      const uri = params.textDocument?.uri;
      const source = uri === undefined ? undefined : documents.get(uri);
      if (message.id !== undefined && source !== undefined && params.position !== undefined) {
        const range = definitionAt(source, params.position);
        reply(send, message.id, range === null ? null : { uri, range });
      } else if (message.id !== undefined) {
        reply(send, message.id, null);
      }
      return true;
    }
    case "textDocument/completion": {
      const uri = params.textDocument?.uri;
      const source = uri === undefined ? undefined : documents.get(uri);
      if (message.id !== undefined) {
        const items = completions(source ?? "").map((label) => ({ label, kind: 14 }));
        reply(send, message.id, items);
      }
      return true;
    }
    default:
      if (message.id !== undefined) reply(send, message.id, null);
      return true;
  }
}

/** Runs the language server over stdio. Returns immediately. */
export function startServer(): void {
  const documents = new Map<string, string>();
  const send: Send = (message) => process.stdout.write(encodeMessage(message));
  let buffer = Buffer.alloc(0);
  process.stdin.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    const { messages, rest } = decodeMessages(buffer);
    buffer = Buffer.from(rest);
    for (const message of messages) {
      if (!handleMessage(message, documents, send)) process.exit(0);
    }
  });
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  startServer();
}
