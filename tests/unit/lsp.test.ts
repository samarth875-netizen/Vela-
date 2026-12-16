import { test } from "node:test";
import assert from "node:assert/strict";
import {
  analyze,
  completions,
  decodeMessages,
  definitionAt,
  encodeMessage,
  handleMessage,
  hoverAt,
  wordAt,
  type JsonRpcMessage,
} from "../../src/lsp/server.ts";

test("analyze reports type errors with ranges", () => {
  const source = 'fn main() { let x: int = "s"; }\n';
  const diagnostics = analyze(source);
  assert.equal(diagnostics.length, 1);
  const diagnostic = diagnostics[0]!;
  assert.equal(diagnostic.severity, 1);
  assert.equal(diagnostic.code, "T0001");
  assert.equal(diagnostic.range.start.line, 0);
});

test("analyze tolerates import lines", () => {
  const source = "import math;\nfn main() { let x = 1; print(x); }\n";
  assert.deepEqual(analyze(source), []);
});

test("wordAt finds the identifier under the cursor", () => {
  const source = "let value = 1;\n";
  const found = wordAt(source, { line: 0, character: 6 });
  assert.equal(found?.word, "value");
});

test("hover explains keywords", () => {
  const hover = hoverAt("let x = 1;", { line: 0, character: 1 });
  assert.match(hover?.contents ?? "", /binding/);
});

test("definition points at the declaration", () => {
  const source = "let value = 1;\nprint(value);\n";
  const range = definitionAt(source, { line: 1, character: 7 });
  assert.equal(range?.start.line, 0);
});

test("completions include builtins and document identifiers", () => {
  const items = completions("fn main() { let custom = print(1); }\n");
  assert.ok(items.includes("print"));
  assert.ok(items.includes("custom"));
  assert.ok(items.includes("while"));
});

test("JSON-RPC framing round-trips", () => {
  const message = { jsonrpc: "2.0", id: 1, method: "initialize", params: {} };
  const buffer = encodeMessage(message);
  const { messages, rest } = decodeMessages(buffer);
  assert.equal(rest.length, 0);
  assert.deepEqual(messages, [message]);
});

test("JSON-RPC framing handles partial and multiple messages", () => {
  const first = encodeMessage({ jsonrpc: "2.0", id: 1, method: "a" });
  const second = encodeMessage({ jsonrpc: "2.0", id: 2, method: "b" });
  const combined = Buffer.concat([first, second]);

  const partial = decodeMessages(combined.subarray(0, combined.length - 3));
  assert.equal(partial.messages.length, 1);

  const full = decodeMessages(combined);
  assert.equal(full.messages.length, 2);
  assert.equal(full.messages[1]?.method, "b");
});

test("handleMessage answers initialize and publishes diagnostics", () => {
  const documents = new Map<string, string>();
  const sent: JsonRpcMessage[] = [];
  const send = (message: unknown): void => {
    sent.push(message as JsonRpcMessage);
  };

  handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, documents, send);
  assert.equal(sent[0]?.id, 1);

  handleMessage(
    {
      jsonrpc: "2.0",
      method: "textDocument/didOpen",
      params: { textDocument: { uri: "file:///test.vela", text: "fn main() { let x: int = 1; }" } },
    },
    documents,
    send,
  );
  assert.equal(sent[1]?.method, "textDocument/publishDiagnostics");
  assert.equal(documents.get("file:///test.vela"), "fn main() { let x: int = 1; }");
});
