import { existsSync, lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

export function assertContainedPath(rootDir: string, candidatePath: string): string {
  const realRoot = realpathSync(resolve(rootDir));
  const resolvedCandidate = isAbsolute(candidatePath)
    ? resolve(candidatePath)
    : resolve(realRoot, candidatePath);

  // Walk upward until an existing ancestor is found, verifying every existing component stays inside realRoot.
  let probe = resolvedCandidate;
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }

  if (existsSync(probe)) {
    const stat = lstatSync(probe);
    if (stat.isSymbolicLink()) {
      const targetReal = realpathSync(probe);
      if (!isWithinRoot(realRoot, targetReal)) {
        throw new Error(`Symlink escape blocked outside workspace root: ${candidatePath}`);
      }
    }
    const ancestorReal = realpathSync(probe);
    if (!isWithinRoot(realRoot, ancestorReal)) {
      throw new Error(`Path traversal escape blocked outside workspace root: ${candidatePath}`);
    }
  }

  // Also check explicit lex containment for non-existent tails.
  if (existsSync(resolvedCandidate)) {
    const stat = lstatSync(resolvedCandidate);
    if (stat.isSymbolicLink()) {
      const realTarget = realpathSync(resolvedCandidate);
      if (!isWithinRoot(realRoot, realTarget)) {
        throw new Error(`Symlink escape blocked outside workspace root: ${candidatePath}`);
      }
    }
    const realTarget = realpathSync(resolvedCandidate);
    if (!isWithinRoot(realRoot, realTarget)) {
      throw new Error(`Path escape blocked outside workspace root: ${candidatePath}`);
    }
    return realTarget;
  }

  const rel = relative(realRoot, resolvedCandidate);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`Path traversal escape blocked outside workspace root: ${candidatePath}`);
  }
  return resolvedCandidate;
}

export function isWithinRoot(realRoot: string, target: string): boolean {
  if (target === realRoot) return true;
  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  return target.startsWith(prefix);
}

export function assertSafeRelativePath(relPath: string): string {
  const normalized = relPath.replace(/\\/g, "/");
  if (!normalized || normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Unsafe absolute path rejected: ${relPath}`);
  }
  const segments = normalized.split("/");
  for (const seg of segments) {
    if (seg === ".." || seg === "" || seg.includes("\0")) {
      throw new Error(`Unsafe path segment rejected: ${relPath}`);
    }
  }
  return normalized;
}
