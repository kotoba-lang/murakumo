import { basename, sep } from "node:path";

export const FORBIDDEN_PATH_RE = /gftd|mithril/i;

export const EXCLUDED_TOOLCHAIN_EDN_FILES = new Set<string>([
  "deps.edn",
  "nbb.edn",
  "bb.edn",
  "shadow-cljs.edn",
  "shadow-tests.edn",
  "shadow-release.edn",
  "squint.edn",
  "cljk-origin.edn",
  "deps-lock.edn",
  "amu-deps-lock.edn",
  "kotoba.lock.edn",
  "sources.lock.edn",
  "compiler-pin.edn",
  "kotoba-harness.pin.edn",
  "kotoba-lang.pin.edn",
]);

export const EXCLUDED_DIR_NAMES = new Set<string>([
  ".git",
  "node_modules",
  ".worktrees",
  "target",
  "dist",
  "build",
  ".nbb",
  ".cpcache",
  ".shadow-cljs",
  ".clj-kondo",
  ".lsp",
  ".calva",
]);

export const SENSITIVE_FILENAME_RE =
  /(^|[._-])(secrets?|credentials?|apikey|api-key|private-key|keystore|passwd|tokens?)\.edn$|^secrets?\.edn$|\.pem$|\.key$|\.p12$|\.pfx$|^\.env(\.|$)|^id_(rsa|ed25519|ecdsa)(\.|$)/i;

export function isForbiddenPath(targetPath: string): boolean {
  return FORBIDDEN_PATH_RE.test(targetPath);
}

export function isExcludedDirName(dirName: string): boolean {
  if (isForbiddenPath(dirName)) return true;
  if (EXCLUDED_DIR_NAMES.has(dirName)) return true;
  if (dirName.endsWith("-archive")) return true;
  if (dirName.endsWith("-worktrees") || dirName === "wt" || dirName.startsWith("wt-")) return true;
  return false;
}

export function isPathInExcludedDir(targetPath: string): boolean {
  const parts = targetPath.split(/[\\/]+/);
  return parts.some((part) => part.length > 0 && isExcludedDirName(part));
}

export function isSensitiveFile(targetPath: string): boolean {
  const base = basename(targetPath);
  if (SENSITIVE_FILENAME_RE.test(base)) return true;
  const parts = targetPath.split(sep);
  // Any file literally named secrets.edn or inside a secrets/ directory
  if (base.toLowerCase() === "secrets.edn") return true;
  if (parts.some((p) => /^(secrets|\.secrets|credentials|private-keys)$/i.test(p))) {
    return true;
  }
  return false;
}

export function isExcludedToolchainEdn(targetPath: string): boolean {
  const base = basename(targetPath);
  return EXCLUDED_TOOLCHAIN_EDN_FILES.has(base);
}

export type PathDecision =
  | { allow: true; kind: "edn-data" | "paired-non-edn" }
  | { allow: false; reason: "forbidden-org" | "excluded-dir" | "sensitive-file" | "toolchain-config" | "unsupported-ext" };

export function classifyCandidatePath(targetPath: string): PathDecision {
  if (isForbiddenPath(targetPath)) {
    return { allow: false, reason: "forbidden-org" };
  }
  if (isPathInExcludedDir(targetPath)) {
    return { allow: false, reason: "excluded-dir" };
  }
  if (isSensitiveFile(targetPath)) {
    return { allow: false, reason: "sensitive-file" };
  }
  const base = basename(targetPath);
  const lower = base.toLowerCase();
  if (lower.endsWith(".edn")) {
    if (isExcludedToolchainEdn(targetPath)) {
      return { allow: false, reason: "toolchain-config" };
    }
    return { allow: true, kind: "edn-data" };
  }
  if (
    lower.endsWith(".yaml") ||
    lower.endsWith(".yml") ||
    lower.endsWith(".schema.json") ||
    lower === "schema.json" ||
    lower === "blueprint.json" ||
    lower === "manifest.json" ||
    lower === "catalog.json"
  ) {
    // Ignore lockfiles and GitHub Actions workflows
    if (
      lower === "pnpm-lock.yaml" ||
      lower === "yarn.lock" ||
      targetPath.includes(`${sep}.github${sep}workflows${sep}`)
    ) {
      return { allow: false, reason: "toolchain-config" };
    }
    return { allow: true, kind: "paired-non-edn" };
  }
  return { allow: false, reason: "unsupported-ext" };
}
