import { error, type Diagnostic } from "../diagnostics.ts";

/** Parsed `vela.toml` manifest. */
export interface Manifest {
  readonly name: string;
  readonly version: string;
  /** Dependency name -> path relative to the manifest directory. */
  readonly dependencies: ReadonlyMap<string, string>;
}

export interface ManifestResult {
  readonly manifest: Manifest | null;
  readonly diagnostics: readonly Diagnostic[];
}

/**
 * Parses the TOML subset Vela uses: `[section]` headers, `key = "value"`
 * pairs and inline tables like `math = { path = "../math" }`.
 */
export function parseManifest(text: string, filename = "vela.toml"): ManifestResult {
  const diagnostics: Diagnostic[] = [];
  let section = "";
  let name = "";
  let version = "0.1.0";
  const dependencies = new Map<string, string>();

  let offset = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const lineStart = offset;
    offset += rawLine.length + 1;
    const line = stripComment(rawLine).trim();
    if (line.length === 0) continue;

    if (line.startsWith("[") && line.endsWith("]")) {
      section = line.slice(1, -1).trim();
      continue;
    }

    const equals = line.indexOf("=");
    if (equals === -1) {
      diagnostics.push(error("K0001", `invalid line '${line}'`, { start: lineStart, end: lineStart + rawLine.length }));
      continue;
    }
    const key = line.slice(0, equals).trim();
    const value = line.slice(equals + 1).trim();
    const span = { start: lineStart, end: lineStart + rawLine.length };

    if (section === "package") {
      if (key === "name") name = unquote(value);
      else if (key === "version") version = unquote(value);
    } else if (section === "dependencies") {
      const path = dependencyPath(value);
      if (path === null) {
        diagnostics.push(error("K0002", `dependency '${key}' needs a path`, span));
      } else {
        dependencies.set(key, path);
      }
    }
  }

  if (name === "") {
    diagnostics.push(error("K0003", `missing 'name' in [package] of ${filename}`, { start: 0, end: 0 }));
    return { manifest: null, diagnostics };
  }
  return { manifest: { name, version, dependencies }, diagnostics };
}

function stripComment(line: string): string {
  let inString = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === '"') inString = !inString;
    else if (c === "#" && !inString) return line.slice(0, i);
  }
  return line;
}

function unquote(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1);
  return value;
}

/** Accepts `"../math"` or `{ path = "../math" }`. */
function dependencyPath(value: string): string | null {
  if (value.startsWith("{")) {
    const match = /path\s*=\s*"([^"]+)"/.exec(value);
    return match?.[1] ?? null;
  }
  const path = unquote(value);
  return path.length > 0 ? path : null;
}
