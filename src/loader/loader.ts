import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { error as diagnostic, type Diagnostic } from "../diagnostics.ts";
import { findManifest, readManifest } from "../pkg/manager.ts";

/** Maps a region of the combined source back to its original file. */
export interface SourceSegment {
  readonly start: number;
  readonly end: number;
  readonly path: string;
  readonly fileStart: number;
}

export interface LoadedProgram {
  readonly entryPath: string;
  /** All imported files inlined into one source text. */
  readonly source: string;
  readonly segments: readonly SourceSegment[];
  readonly files: ReadonlyMap<string, string>;
  readonly diagnostics: readonly Diagnostic[];
}

const IMPORT_PATTERN = /^\s*import\s+(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))\s*;?\s*$/;

/**
 * Resolves imports by inlining files: `import "path.vela";` or `import name;`
 * (which looks for `name.vela` next to the importer, then in `lib/`).
 * Each file is included once; cycles are reported as diagnostics.
 */
export function loadProgram(entryPath: string): LoadedProgram {
  const entry = resolve(entryPath);
  const segments: SourceSegment[] = [];
  const diagnostics: Diagnostic[] = [];
  const files = new Map<string, string>();
  const visited = new Set<string>();
  let source = "";

  // Dependencies from the nearest vela.toml make `import name;` resolve into
  // the dependency package's directories.
  const dependencies = new Map<string, string>();
  const manifestPath = findManifest(dirname(entry));
  if (manifestPath !== null) {
    const { manifest } = readManifest(manifestPath);
    if (manifest !== null) {
      for (const [name, dependencyPath] of manifest.dependencies) {
        dependencies.set(name, resolve(dirname(manifestPath), dependencyPath));
      }
    }
  }

  const inline = (path: string, stack: readonly string[]): void => {
    const absolute = resolve(path);
    if (stack.includes(absolute)) {
      diagnostics.push(
        diagnostic("L0001", `import cycle: ${[...stack, absolute].map(shortName).join(" -> ")}`, {
          start: source.length,
          end: source.length,
        }),
      );
      return;
    }
    if (visited.has(absolute)) return;
    visited.add(absolute);

    let text: string;
    try {
      text = readFileSync(absolute, "utf8");
    } catch {
      diagnostics.push(
        diagnostic("L0002", `cannot read '${absolute}'`, { start: source.length, end: source.length }),
      );
      return;
    }
    files.set(absolute, text);

    let offset = 0;
    for (const line of text.split(/(?<=\n)/)) {
      const match = IMPORT_PATTERN.exec(line.replace(/\r?\n$/, ""));
      if (match !== null) {
        const target = resolveImport(match[1] ?? match[2]!, dirname(absolute), diagnostics, source.length, dependencies);
        if (target !== null) inline(target, [...stack, absolute]);
      } else if (line.length > 0) {
        segments.push({
          start: source.length,
          end: source.length + line.length,
          path: absolute,
          fileStart: offset,
        });
        source += line;
      }
      offset += line.length;
    }
  };

  inline(entry, []);
  return { entryPath: entry, source, segments, files, diagnostics };
}

/** Translates a diagnostic span from the combined source to its file. */
export function mapDiagnostic(
  loaded: LoadedProgram,
  diagnostic: Diagnostic,
): { readonly path: string; readonly source: string; readonly diagnostic: Diagnostic } {
  const segment = loaded.segments.find(
    (candidate) => diagnostic.span.start >= candidate.start && diagnostic.span.start < candidate.end,
  );
  if (segment === undefined) {
    return {
      path: loaded.entryPath,
      source: loaded.files.get(loaded.entryPath) ?? "",
      diagnostic,
    };
  }
  const delta = diagnostic.span.start - segment.start;
  const length = Math.max(0, diagnostic.span.end - diagnostic.span.start);
  return {
    path: segment.path,
    source: loaded.files.get(segment.path) ?? "",
    diagnostic: {
      ...diagnostic,
      span: { start: segment.fileStart + delta, end: segment.fileStart + delta + length },
    },
  };
}

function resolveImport(
  target: string,
  directory: string,
  diagnostics: Diagnostic[],
  at: number,
  dependencies: ReadonlyMap<string, string>,
): string | null {
  const looksLikePath = target.includes("/") || target.includes("\\") || target.endsWith(".vela");
  const candidates = looksLikePath
    ? [resolve(directory, target)]
    : [join(directory, `${target}.vela`), join(directory, "lib", `${target}.vela`)];

  const dependency = dependencies.get(target);
  if (dependency !== undefined && !looksLikePath) {
    candidates.push(
      join(dependency, "src", `${target}.vela`),
      join(dependency, `${target}.vela`),
      join(dependency, "lib", `${target}.vela`),
    );
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  diagnostics.push(diagnostic("L0002", `cannot find module '${target}'`, { start: at, end: at }));
  return null;
}

function shortName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? path;
}
