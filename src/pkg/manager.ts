import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseManifest, type Manifest } from "./manifest.ts";
import { error, type Diagnostic } from "../diagnostics.ts";

export const MANIFEST_FILE = "vela.toml";
export const LOCKFILE = "vela.lock";

/** Finds the nearest `vela.toml` at or above `startDir`. */
export function findManifest(startDir: string): string | null {
  let dir = resolve(startDir);
  for (;;) {
    const candidate = join(dir, MANIFEST_FILE);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function readManifest(path: string): { manifest: Manifest | null; diagnostics: readonly Diagnostic[] } {
  return parseManifest(readFileSync(path, "utf8"), path);
}

export interface PackageResult {
  readonly path: string;
  readonly message: string;
}

/** Creates a `vela.toml` in `directory` if none exists. */
export function initPackage(directory: string): PackageResult {
  const path = join(directory, MANIFEST_FILE);
  if (existsSync(path)) return { path, message: "manifest already exists" };
  const name = basename(resolve(directory)).toLowerCase().replace(/[^a-z0-9_]/g, "_");
  const content = `[package]\nname = "${name || "app"}"\nversion = "0.1.0"\n\n[dependencies]\n`;
  writeFileSync(path, content);
  return { path, message: `created ${MANIFEST_FILE} for '${name || "app"}'` };
}

export interface LockResult {
  readonly path: string;
  readonly diagnostics: readonly Diagnostic[];
  readonly locked: number;
}

/** Resolves dependencies and writes `vela.lock` next to the manifest. */
export function lockPackage(manifestPath: string): LockResult {
  const directory = dirname(manifestPath);
  const path = join(directory, LOCKFILE);
  const { manifest, diagnostics: manifestDiagnostics } = readManifest(manifestPath);
  if (manifest === null) return { path, diagnostics: manifestDiagnostics, locked: 0 };
  const diagnostics: Diagnostic[] = [...manifestDiagnostics];

  const entries: Record<string, { path: string; version: string }> = {};
  let locked = 0;
  for (const [name, dependencyPath] of manifest.dependencies) {
    const resolved = resolve(directory, dependencyPath);
    const dependencyManifestPath = join(resolved, MANIFEST_FILE);
    let version = "unknown";
    if (existsSync(dependencyManifestPath)) {
      const dependency = readManifest(dependencyManifestPath);
      version = dependency.manifest?.version ?? version;
      for (const diagnostic of dependency.diagnostics) diagnostics.push(diagnostic);
    } else {
      diagnostics.push(
        error("K0004", `dependency '${name}' not found at ${resolved}`, { start: 0, end: 0 }),
      );
    }
    entries[name] = { path: dependencyPath, version };
    locked += 1;
  }

  const content = `${JSON.stringify({ package: manifest.name, version: manifest.version, dependencies: entries }, null, 2)}\n`;
  writeFileSync(path, content);
  return { path, diagnostics, locked };
}
