#!/usr/bin/env node
/**
 * 7-Ratchet monotonic quality gate runner for kotoba-lang/murakumo
 * (KOTOBA-1121 / parent AWAI-4729 / Item #1753 / canonical §7.3).
 *
 * Pure Node 24+ erasable TypeScript (.mts) using built-in modules only.
 * Authority invariants: proposalOnly=true, grantsAuthority=false, dataEqualsAuthority=false.
 *
 * Usage:
 *   node scripts/static-ratchets.mts --check [--baseline PATH] [--diff-base REF] [--json]
 *   node scripts/static-ratchets.mts --init-baseline [--baseline PATH] [--json]
 *   node scripts/static-ratchets.mts --update-baseline [--allow-raise --reason "..."] [--baseline PATH] [--json]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const RATCHET_BASELINE_SCHEMA = "awai.ratchet-baseline.v1" as const;
export const RATCHET_REPORT_SCHEMA = "awai.static-ratchets.v1" as const;
export const DEFAULT_BASELINE_REL = "contracts/ratchet-baseline.json" as const;
export const DEFAULT_MAX_FILE_LINES = 800;
export const HANDAN_SCOPE = "codex:KOTOBA-1121" as const;
export const AUTHORITY_INVARIANTS = {
  proposalOnly: true as const,
  grantsAuthority: false as const,
  dataEqualsAuthority: false as const,
};

export const RATCHET_IDS = [
  "ratchet-zero-sh-mjs",
  "ratchet-no-broad-find-grep-du",
  "ratchet-adr-0093-secrets-pii",
  "ratchet-sync-io-and-polling",
  "ratchet-max-file-lines",
  "ratchet-unapproved-runtime-dep",
  "ratchet-unmeasured-not-zero",
] as const;

export type RatchetId = (typeof RATCHET_IDS)[number];

export interface Violation {
  readonly file: string;
  readonly line?: number;
  readonly rule: string;
  readonly detail?: string;
}
export interface CountByFileScan {
  readonly count: number;
  readonly byFile: Record<string, number>;
  readonly violations: Violation[];
}
export interface ScanReport {
  readonly root: string;
  readonly scannedFiles: number;
  readonly isGitRepo: boolean;
  readonly ratchets: {
    readonly "ratchet-zero-sh-mjs": { readonly count: number; readonly files: string[] };
    readonly "ratchet-no-broad-find-grep-du": CountByFileScan;
    readonly "ratchet-adr-0093-secrets-pii": {
      readonly addedCount: number;
      readonly addedViolations: Violation[];
      readonly legacyCount: number;
      readonly legacyByRule: Record<string, number>;
      readonly diffSource: string;
    };
    readonly "ratchet-sync-io-and-polling": CountByFileScan;
    readonly "ratchet-max-file-lines": { readonly threshold: number; readonly count: number; readonly pinnedFiles: Record<string, number> };
    readonly "ratchet-unapproved-runtime-dep": { readonly manifestCount: number; readonly allowlist: Record<string, string[]>; readonly forbiddenViolations: Violation[] };
    readonly "ratchet-unmeasured-not-zero": CountByFileScan;
  };
}
export interface RatchetBaseline {
  readonly schema: typeof RATCHET_BASELINE_SCHEMA;
  readonly scope: string;
  readonly authorityInvariants: typeof AUTHORITY_INVARIANTS;
  readonly ratchets: {
    readonly "ratchet-zero-sh-mjs": { readonly count: number; readonly files: string[] };
    readonly "ratchet-no-broad-find-grep-du": { readonly count: number; readonly byFile: Record<string, number> };
    readonly "ratchet-adr-0093-secrets-pii": { readonly addedAllowed: 0; readonly legacyCount: number; readonly legacyByRule: Record<string, number> };
    readonly "ratchet-sync-io-and-polling": { readonly count: number; readonly byFile: Record<string, number> };
    readonly "ratchet-max-file-lines": { readonly threshold: number; readonly count: number; readonly pinnedFiles: Record<string, number> };
    readonly "ratchet-unapproved-runtime-dep": { readonly forbiddenPatterns: string[]; readonly manifestCount: number; readonly allowlist: Record<string, string[]> };
    readonly "ratchet-unmeasured-not-zero": { readonly count: number; readonly byFile: Record<string, number> };
  };
  readonly lastRaiseReason?: string;
}
export interface RatchetResult {
  readonly id: RatchetId;
  readonly ok: boolean;
  readonly promotionState: "ratchet" | "hard-deny";
  readonly baseline: number;
  readonly current: number;
  readonly delta: number;
  readonly violations: Violation[];
}
export interface EvaluationReport {
  readonly schema: typeof RATCHET_REPORT_SCHEMA;
  readonly ok: boolean;
  readonly authorityInvariants: typeof AUTHORITY_INVARIANTS;
  readonly results: RatchetResult[];
}
export interface ScanOptions { readonly root: string; readonly diffBase?: string; readonly maxLines?: number }
export interface UpdateOptions { readonly init?: boolean; readonly allowRaise?: boolean; readonly reason?: string }
export interface CliResult { readonly exitCode: number; readonly report?: EvaluationReport; readonly errors?: string[]; readonly baselinePath?: string }

const SKIP_DIRS = new Set([".git", "node_modules", "dist", "target", ".agent-output", ".awai-ci"]);
const SELF_FILES = new Set(["scripts/static-ratchets.mts", "scripts/static-ratchets.test.mts"]);
const BINARY_EXT_RE = /\.(?:png|webp|jpe?g|gif|ico|gz|tar|tgz|wasm|pdf|woff2?|ttf|otf|zip|bin|dmg|exe|so|dylib|a|o|jar|class|pack|idx|car)$/i;
const LOCKFILE_RE = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|Cargo\.lock|MODULE\.bazel\.lock)$/;
const SOURCE_EXT_RE = /\.(?:ts|mts|tsx|js|mjs|cjs|clj|cljs|cljc|cljk|kotoba|rs|py|bb|lpy|sol|go)$/;
const RUNTIME_EXT_RE = /\.(?:ts|mts|tsx|js|mjs|cljs|cljc)$/;
const BROAD_CMD_NAMES = "find|du|grep|egrep|fgrep";
const SHELL_BROAD_RE = new RegExp(`(?:^|[;&|(]\\s*|\\$\\(\\s*)(?:${BROAD_CMD_NAMES})(?=\\s|$|[;&|)\`"'])`);
const EXEC_ARG_BROAD_RE = new RegExp(`\\b(?:execFile|execFileSync|spawn|spawnSync)\\s*\\(\\s*["'\`](?:${BROAD_CMD_NAMES})["'\`]`);
const EXEC_SHELL_CALL_RE = /\b(?:exec|execSync|spawn|spawnSync)\s*\(\s*(["'`])((?:\\.|(?!\1).)*)\1/;
const PY_BROAD_LIST_RE = new RegExp(`\\bsubprocess\\.(?:run|check_output|Popen|call)\\s*\\(\\s*\\[\\s*["'](?:${BROAD_CMD_NAMES})["']`);
const SYNC_IO_RE = /\b(?:readFileSync|writeFileSync|appendFileSync|readdirSync|statSync|lstatSync|existsSync|mkdirSync|rmSync|unlinkSync|copyFileSync|execSync|execFileSync|spawnSync)\s*\(/;
const POLLING_RE = /\bsetInterval\s*\(|\bwhile\s*\(\s*true\s*\)[^\n]*\b(?:sleep|setTimeout)\b/;
const METRIC_NAMES = "(?:changeFailureRate|changeFailRate|cfr|crashRate|recoveryTime|leadTime|medianTimeToMerge|coveragePct|reworkRate|failureRate|wallClockMs|liveWanLatencyMs|unmeasured)";
const UNMEASURED_COERCE_RE = new RegExp(`\\b${METRIC_NAMES}\\b[^;\\n]{0,40}(?:\\?\\?|\\|\\|)\\s*(?:0\\b|["']pass["'])`);
const UNMEASURED_TERNARY_RE = /(?:===\s*["']unmeasured["']\s*\?\s*(?:0\b|["']pass["'])|!==\s*["']unmeasured["']\s*\?[^:\n]+:\s*(?:0\b|["']pass["']))/;
const UNMEASURED_NUM_TYPE_RE = /\b(?:changeFailureRate|crashRate|wallClockMs|liveWanLatencyMs)\s*:\s*number\b/;
const FORBIDDEN_RUNTIME_NAME = ["herm", "es"].join("");
const FORBIDDEN_RUNTIME_RE = new RegExp(FORBIDDEN_RUNTIME_NAME, "i");

// Compose ADR-0093 rules dynamically so this file never self-triggers.
const SECRET_RULES: ReadonlyArray<{ readonly rule: string; readonly re: RegExp; readonly publishedOnly?: boolean }> = [
  { rule: "pem-header", re: new RegExp("-----" + "BEGIN ") },
  { rule: "api-token", re: new RegExp("\\b(?:" + ["gh[pousr]_", "github_pat_", "sk-(?:proj-|live-|test-)?", "lin_api_", "AKIA"].join("|") + ")[A-Za-z0-9_-]{8,}") },
  { rule: "bearer-token", re: /\bBearer\s+(?!\$|\{|\<|REDACTED|EXAMPLE|DUMMY|TEST|TOKEN|YOUR_)[A-Za-z0-9._~+/=-]{12,}/i },
  { rule: "local-home-path", re: new RegExp("\\/(?:" + "Users|home" + ")\\/[A-Za-z0-9._-]+") },
  { rule: "private-ipv4", re: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3})\b/ },
  { rule: "loopback-ipv4-in-published", re: /\b127\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, publishedOnly: true },
  { rule: "email-literal", re: /\b[A-Za-z0-9._%+-]+@(?!example\.(?:com|org|net|test)\b|kotoba-lang\.org\b|localhost\b|users\.noreply\.github\.com\b|invalid\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/ },
];

const toPosix = (p: string): string => p.replaceAll("\\", "/");
const sortRecord = <T,>(rec: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.keys(rec).sort().map((k) => [k, rec[k]!]));
const isCommentLine = (line: string, ext: string): boolean => {
  const t = line.trim();
  if (!t) return true;
  if (ext === ".py" || ext === ".yml" || ext === ".yaml") return t.startsWith("#");
  if (ext === ".cljk" || ext === ".cljs" || ext === ".cljc" || ext === ".clj" || ext === ".kotoba") return t.startsWith(";");
  return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") || t.startsWith("#");
};
const isPublishedPath = (rel: string): boolean => rel.startsWith("public/") || rel.startsWith("docs/evidence/") || rel.startsWith("contracts/");
const isGitPrefixedCmd = (text: string, idx: number): boolean => /\bgit\s+(?:-[A-Za-z]\s+\S+\s+)*$/.test(text.slice(Math.max(0, idx - 16), idx));
const safeRealpath = (p: string): string => { try { return realpathSync(p); } catch { return resolve(p); } };
const gitRun = (root: string, args: string[], maxBuffer = 64 * 1024 * 1024): string =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer, stdio: ["ignore", "pipe", "pipe"] });

function checkIsGitRepo(root: string): boolean {
  try {
    return safeRealpath(execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()) === safeRealpath(root);
  } catch { return false; }
}

function walkDir(root: string, dir = root, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walkDir(root, join(dir, entry.name), out); }
    else if (entry.isFile()) out.push(toPosix(relative(root, join(dir, entry.name))));
  }
  return out;
}

function listFiles(root: string, isGitRepo: boolean): string[] {
  if (!isGitRepo) return [...new Set(walkDir(root))].sort();
  const files = new Set<string>();
  const raw = `${gitRun(root, ["ls-files", "-z"])}\0${gitRun(root, ["ls-files", "--others", "--exclude-standard", "-z"])}`;
  for (const rel of raw.split("\0")) {
    if (!rel) continue;
    const norm = toPosix(rel);
    if (norm.startsWith(".awai-ci/")) continue;
    const full = join(root, norm);
    if (existsSync(full)) { try { if (statSync(full).isFile()) files.add(norm); } catch { /* ignore */ } }
  }
  return [...files].sort();
}

function readUtf8Safe(fullPath: string): string | null {
  try {
    const buf = readFileSync(fullPath);
    return buf.subarray(0, 8192).includes(0) ? null : buf.toString("utf8");
  } catch { return null; }
}

function addHit(byFile: Record<string, number>, violations: Violation[], file: string, line: number, rule: string): void {
  byFile[file] = (byFile[file] ?? 0) + 1;
  violations.push({ file, line, rule });
}

function finalizeCounts(byFile: Record<string, number>, violations: Violation[]): CountByFileScan {
  const sorted = sortRecord(byFile);
  return { count: Object.values(sorted).reduce((a, b) => a + b, 0), byFile: sorted, violations };
}

function scanZeroShMjs(files: readonly string[]) {
  const matched = files.filter((rel) => /\.(?:sh|mjs)$/.test(rel) && !rel.startsWith("public/"));
  return { count: matched.length, files: [...matched].sort() };
}

function matchShellBroad(line: string): boolean {
  const m = SHELL_BROAD_RE.exec(line);
  return Boolean(m && !isGitPrefixedCmd(line, m.index + m[0].search(/[a-z]/)));
}

function scanBroadInFile(rel: string, text: string, mode: "code" | "workflow", byFile: Record<string, number>, violations: Violation[]): void {
  const ext = extname(rel);
  const lines = text.split(/\r?\n/);
  if (mode === "workflow") {
    let inRun = false, runIndent = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!, trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const indent = line.length - line.trimStart().length;
      if (inRun) {
        if (indent > runIndent) { if (matchShellBroad(trimmed.replace(/\s+#.*$/, ""))) addHit(byFile, violations, rel, i + 1, "workflow-run-broad-cmd"); continue; }
        inRun = false;
      }
      const m = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(line);
      if (!m) continue;
      const rhs = m[2]!.trim();
      if (/^[|>][+-]?$/.test(rhs)) { inRun = true; runIndent = m[1]!.length; }
      else if (matchShellBroad(rhs.replace(/^["']|["']$/g, ""))) addHit(byFile, violations, rel, i + 1, "workflow-run-broad-cmd");
    }
    return;
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (isCommentLine(line, ext)) continue;
    if (ext === ".py") { if (PY_BROAD_LIST_RE.test(line)) addHit(byFile, violations, rel, i + 1, "py-subprocess-broad-cmd"); continue; }
    if (EXEC_ARG_BROAD_RE.test(line)) addHit(byFile, violations, rel, i + 1, "ts-exec-arg-broad-cmd");
    else {
      const call = EXEC_SHELL_CALL_RE.exec(line);
      if (call && matchShellBroad(call[2] ?? "")) addHit(byFile, violations, rel, i + 1, "ts-exec-shell-broad-cmd");
    }
  }
}

function scanBroadFindGrepDu(root: string, files: readonly string[]): CountByFileScan {
  const byFile: Record<string, number> = {}, violations: Violation[] = [];
  for (const rel of files) {
    if (SELF_FILES.has(rel) || /(?:^|\/)tests?\//.test(rel) || /\.test\.m?ts$/.test(rel)) continue;
    if (/^(?:scripts|tools|osdk|src|services)\/.*(?:\.m?ts|\.py)$/.test(rel)) {
      const text = readUtf8Safe(join(root, rel));
      if (text) scanBroadInFile(rel, text, "code", byFile, violations);
    } else if (/^\.github\/workflows\/.*\.ya?ml$/.test(rel)) {
      const text = readUtf8Safe(join(root, rel));
      if (text) scanBroadInFile(rel, text, "workflow", byFile, violations);
    } else if (rel === ".awai/ci.json") {
      const text = readUtf8Safe(join(root, rel));
      if (!text) continue;
      try {
        const parsed = JSON.parse(text) as { jobs?: Array<{ install?: string[]; steps?: Array<{ run?: string }> }> };
        for (const job of parsed.jobs ?? []) {
          for (const cmd of [...(job.install ?? []), ...(job.steps ?? []).map((s) => s.run ?? "")]) {
            if (matchShellBroad(cmd)) addHit(byFile, violations, rel, 1, "ci-json-broad-cmd");
          }
        }
      } catch { /* ignore invalid JSON */ }
    }
  }
  return finalizeCounts(byFile, violations);
}

function scanSecretLine(rel: string, line: string, lineNo: number, out: Violation[]): void {
  const pub = isPublishedPath(rel);
  for (const { rule, re, publishedOnly } of SECRET_RULES) {
    if ((!publishedOnly || pub) && re.test(line)) out.push({ file: rel, line: lineNo, rule });
  }
}

function parseUnifiedAddedLines(diffText: string): Array<{ file: string; line: number; text: string }> {
  const added: Array<{ file: string; line: number; text: string }> = [];
  let file = "", lineNo = 0;
  for (const raw of diffText.split(/\r?\n/)) {
    if (raw.startsWith("diff --git ")) { file = ""; lineNo = 0; }
    else if (raw.startsWith("+++ b/")) file = toPosix(raw.slice(6));
    else if (raw.startsWith("+++ /dev/null")) file = "";
    else {
      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
      if (hunk) lineNo = Number(hunk[1]);
      else if (file && !BINARY_EXT_RE.test(file) && !LOCKFILE_RE.test(file) && raw.startsWith("+") && !raw.startsWith("+++")) {
        added.push({ file, line: lineNo++, text: raw.slice(1) });
      }
    }
  }
  return added;
}

function scanAdr0093(root: string, files: readonly string[], isGitRepo: boolean, diffBase?: string) {
  const addedViolations: Violation[] = [];
  let diffSource = "none";
  if (isGitRepo) {
    const diffs: string[] = [];
    if (diffBase) {
      try { diffs.push(gitRun(root, ["diff", "--unified=0", "--no-color", `${diffBase}...HEAD`])); diffSource = `${diffBase}...HEAD+worktree`; }
      catch { diffSource = `diff-base-unavailable:${diffBase}`; }
    } else diffSource = "HEAD+untracked";
    try { diffs.push(gitRun(root, ["diff", "--unified=0", "--no-color", "HEAD"])); } catch { /* unborn HEAD */ }
    const seen = new Set<string>();
    for (const chunk of diffs) {
      for (const e of parseUnifiedAddedLines(chunk)) {
        const key = `${e.file}:${e.line}:${e.text}`;
        if (!seen.has(key)) { seen.add(key); scanSecretLine(e.file, e.text, e.line, addedViolations); }
      }
    }
    try {
      for (const rel of gitRun(root, ["ls-files", "--others", "--exclude-standard", "-z"], 16 * 1024 * 1024).split("\0")) {
        const norm = toPosix(rel);
        if (!norm || norm.startsWith(".awai-ci/") || BINARY_EXT_RE.test(norm) || LOCKFILE_RE.test(norm)) continue;
        const text = readUtf8Safe(join(root, norm));
        if (text) text.split(/\r?\n/).forEach((l, i) => scanSecretLine(norm, l, i + 1, addedViolations));
      }
    } catch { /* ignore */ }
  }
  const legacyByRule: Record<string, number> = {};
  let legacyCount = 0;
  for (const rel of files) {
    if (SELF_FILES.has(rel) || BINARY_EXT_RE.test(rel) || LOCKFILE_RE.test(rel)) continue;
    const text = readUtf8Safe(join(root, rel));
    if (!text) continue;
    const hits: Violation[] = [];
    text.split(/\r?\n/).forEach((l, i) => scanSecretLine(rel, l, i + 1, hits));
    for (const h of hits) { legacyByRule[h.rule] = (legacyByRule[h.rule] ?? 0) + 1; legacyCount += 1; }
  }
  return { addedCount: addedViolations.length, addedViolations, legacyCount, legacyByRule: sortRecord(legacyByRule), diffSource };
}

function scanSyncIoAndPolling(root: string, files: readonly string[]): CountByFileScan {
  const byFile: Record<string, number> = {}, violations: Violation[] = [];
  for (const rel of files) {
    if (!/^(?:src|services|osdk|release)\//.test(rel) || !RUNTIME_EXT_RE.test(rel)) continue;
    if (/(?:^|\/)tests?\//.test(rel) || /(?:\.|-)test\./.test(rel) || rel.includes("/sdk/dist/")) continue;
    const ext = extname(rel), text = readUtf8Safe(join(root, rel));
    if (!text) continue;
    text.split(/\r?\n/).forEach((line, i) => {
      if (isCommentLine(line, ext)) return;
      if (SYNC_IO_RE.test(line)) addHit(byFile, violations, rel, i + 1, "sync-io");
      if (POLLING_RE.test(line)) addHit(byFile, violations, rel, i + 1, "polling-timer");
    });
  }
  return finalizeCounts(byFile, violations);
}

function scanMaxFileLines(root: string, files: readonly string[], threshold: number) {
  const pinned: Record<string, number> = {};
  for (const rel of files) {
    if (!SOURCE_EXT_RE.test(rel) || LOCKFILE_RE.test(rel) || /^(?:docs\/evidence|oracle|osdk\/sdk\/dist|receipts)\//.test(rel)) continue;
    const text = readUtf8Safe(join(root, rel));
    if (!text || text.split(/\r?\n/, 3).join("\n").includes("DO NOT EDIT BY HAND")) continue;
    const lines = text.length === 0 ? 0 : text.replace(/\r?\n$/, "").split(/\r?\n/).length;
    if (lines > threshold) pinned[rel] = lines;
  }
  const sorted = sortRecord(pinned);
  return { threshold, count: Object.keys(sorted).length, pinnedFiles: sorted };
}

function extractCargoDeps(text: string): string[] {
  const deps = new Set<string>();
  let inDeps = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const sec = /^\[([^\]]+)\]$/.exec(line);
    if (sec) {
      const name = sec[1]!.trim(), sub = /^(?:target\.[^.]+\.)?dependencies\.([A-Za-z0-9_-]+)$/.exec(name);
      if (sub) { deps.add(sub[1]!); inDeps = false; } else inDeps = /^(?:target\.[^.]+\.)?dependencies$/.test(name);
      continue;
    }
    const kv = inDeps ? /^([A-Za-z0-9_-]+)\s*=/.exec(line) : null;
    if (kv) deps.add(kv[1]!);
  }
  return [...deps].sort();
}

function extractDepsEdn(text: string): string[] {
  const stripped = text.replace(/;.*$/gm, ""), depsIdx = stripped.indexOf(":deps");
  if (depsIdx < 0) return [];
  const start = stripped.indexOf("{", depsIdx);
  if (start < 0) return [];
  let depth = 0, end = -1;
  for (let i = start; i < stripped.length; i++) {
    if (stripped[i] === "{") depth += 1;
    else if (stripped[i] === "}" && --depth === 0) { end = i; break; }
  }
  if (end < 0) return [];
  const out = new Set<string>();
  let nested = 0;
  for (const token of stripped.slice(start + 1, end).matchAll(/\{|\}|[^\s{}]+/g)) {
    const t = token[0];
    if (t === "{") nested += 1;
    else if (t === "}") nested = Math.max(0, nested - 1);
    else if (nested === 0 && /^[A-Za-z][A-Za-z0-9._-]*\/[A-Za-z0-9._-]+$/.test(t)) out.add(t);
  }
  return [...out].sort();
}

function scanForbiddenLines(rel: string, text: string, commentRe: RegExp, out: Violation[]): void {
  text.split(/\r?\n/).forEach((line, i) => {
    if (FORBIDDEN_RUNTIME_RE.test(line.replace(commentRe, ""))) out.push({ file: rel, line: i + 1, rule: "forbidden-runtime-dep" });
  });
}

function scanRuntimeDeps(root: string, files: readonly string[]) {
  const allowlist: Record<string, string[]> = {}, forbiddenViolations: Violation[] = [];
  let manifestCount = 0;
  for (const rel of files) {
    const base = rel.split("/").pop() ?? "";
    if (!["package.json", "Cargo.toml", "deps.edn", "MODULE.bazel"].includes(base)) continue;
    const text = readUtf8Safe(join(root, rel));
    if (!text) continue;
    manifestCount += 1;
    let deps: string[] = [];
    if (base === "package.json") {
      try {
        const pkg = JSON.parse(text) as Record<string, unknown>, rt = new Set<string>();
        for (const s of ["dependencies", "optionalDependencies", "peerDependencies"]) {
          const obj = pkg[s];
          if (obj && typeof obj === "object") Object.keys(obj as object).forEach((k) => rt.add(k));
        }
        deps = [...rt].sort();
        for (const s of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundledDependencies", "bundleDependencies"]) {
          const v = pkg[s], names = Array.isArray(v) ? v : v && typeof v === "object" ? Object.keys(v) : [];
          for (const n of names) if (typeof n === "string" && FORBIDDEN_RUNTIME_RE.test(n)) forbiddenViolations.push({ file: rel, rule: "forbidden-runtime-dep", detail: n });
        }
      } catch { continue; }
    } else if (base === "Cargo.toml") { deps = extractCargoDeps(text); scanForbiddenLines(rel, text, /#.*$/, forbiddenViolations); }
    else if (base === "deps.edn") { deps = extractDepsEdn(text); scanForbiddenLines(rel, text, /;.*$/, forbiddenViolations); }
    else { deps = [...new Set([...text.matchAll(/bazel_dep\s*\([^)]*\bname\s*=\s*"([^"]+)"/g)].map((m) => m[1]!))].sort(); scanForbiddenLines(rel, text, /#.*$/, forbiddenViolations); }
    if (deps.length > 0) allowlist[rel] = deps;
  }
  return { manifestCount, allowlist: sortRecord(allowlist), forbiddenViolations };
}

function scanUnmeasuredNotZero(root: string, files: readonly string[]): CountByFileScan {
  const byFile: Record<string, number> = {}, violations: Violation[] = [];
  for (const rel of files) {
    if (SELF_FILES.has(rel) || /\.test\.m?ts$/.test(rel) || !/^(?:scripts|tools|osdk|ontology)\/.*\.m?ts$/.test(rel)) continue;
    const ext = extname(rel), text = readUtf8Safe(join(root, rel));
    if (!text) continue;
    text.split(/\r?\n/).forEach((line, i) => {
      if (isCommentLine(line, ext) || line.includes("ratchet-allow-zero-init")) return;
      if (UNMEASURED_COERCE_RE.test(line)) addHit(byFile, violations, rel, i + 1, "unmeasured-coerced-to-zero-or-pass");
      else if (UNMEASURED_TERNARY_RE.test(line)) addHit(byFile, violations, rel, i + 1, "unmeasured-ternary-zero-or-pass");
      else if (UNMEASURED_NUM_TYPE_RE.test(line) && !/["'](?:unmeasured|unknown)["']/.test(line)) addHit(byFile, violations, rel, i + 1, "unmeasured-forced-number-type");
    });
  }
  return finalizeCounts(byFile, violations);
}

export function scanRepository(options: ScanOptions): ScanReport {
  const root = resolve(options.root), isGitRepo = checkIsGitRepo(root), files = listFiles(root, isGitRepo);
  return {
    root,
    scannedFiles: files.length,
    isGitRepo,
    ratchets: {
      "ratchet-zero-sh-mjs": scanZeroShMjs(files),
      "ratchet-no-broad-find-grep-du": scanBroadFindGrepDu(root, files),
      "ratchet-adr-0093-secrets-pii": scanAdr0093(root, files, isGitRepo, options.diffBase),
      "ratchet-sync-io-and-polling": scanSyncIoAndPolling(root, files),
      "ratchet-max-file-lines": scanMaxFileLines(root, files, options.maxLines ?? DEFAULT_MAX_FILE_LINES),
      "ratchet-unapproved-runtime-dep": scanRuntimeDeps(root, files),
      "ratchet-unmeasured-not-zero": scanUnmeasuredNotZero(root, files),
    },
  };
}

function evalCountByFile(id: RatchetId, cur: CountByFileScan, base: { readonly count: number; readonly byFile: Record<string, number> }): RatchetResult {
  const violations: Violation[] = Object.entries(cur.byFile)
    .filter(([file, count]) => count > (base.byFile[file] ?? 0))
    .map(([file, count]) => ({ file, rule: "count-increased", detail: `${base.byFile[file] ?? 0} -> ${count}` }));
  return { id, ok: cur.count <= base.count && violations.length === 0, promotionState: base.count === 0 ? "hard-deny" : "ratchet", baseline: base.count, current: cur.count, delta: cur.count - base.count, violations };
}

export function evaluateRatchets(scan: ScanReport, baseline: RatchetBaseline): EvaluationReport {
  const r = scan.ratchets, b = baseline.ratchets;
  const shBaseSet = new Set(b["ratchet-zero-sh-mjs"].files);
  const shNew = r["ratchet-zero-sh-mjs"].files.filter((f) => !shBaseSet.has(f)).map((file) => ({ file, rule: "new-sh-or-mjs" }));
  const adrCur = r["ratchet-adr-0093-secrets-pii"], adrBase = b["ratchet-adr-0093-secrets-pii"];
  const mlBase = b["ratchet-max-file-lines"];
  const mlViolations: Violation[] = Object.entries(r["ratchet-max-file-lines"].pinnedFiles)
    .filter(([file, lines]) => lines > (mlBase.pinnedFiles[file] ?? mlBase.threshold))
    .map(([file, lines]) => ({ file, rule: "max-file-lines-exceeded", detail: `${mlBase.pinnedFiles[file] ?? mlBase.threshold} -> ${lines}` }));
  const depCur = r["ratchet-unapproved-runtime-dep"], depBase = b["ratchet-unapproved-runtime-dep"];
  const depViolations: Violation[] = [...depCur.forbiddenViolations];
  for (const [manifest, deps] of Object.entries(depCur.allowlist)) {
    const allowed = new Set(depBase.allowlist[manifest] ?? []);
    for (const dep of deps) if (!allowed.has(dep)) depViolations.push({ file: manifest, rule: "unapproved-runtime-dep", detail: dep });
  }
  const curDepCount = Object.values(depCur.allowlist).reduce((a, d) => a + d.length, 0);
  const baseDepCount = Object.values(depBase.allowlist).reduce((a, d) => a + d.length, 0);

  const results: RatchetResult[] = [
    { id: "ratchet-zero-sh-mjs", ok: r["ratchet-zero-sh-mjs"].count <= b["ratchet-zero-sh-mjs"].count && shNew.length === 0, promotionState: b["ratchet-zero-sh-mjs"].count === 0 ? "hard-deny" : "ratchet", baseline: b["ratchet-zero-sh-mjs"].count, current: r["ratchet-zero-sh-mjs"].count, delta: r["ratchet-zero-sh-mjs"].count - b["ratchet-zero-sh-mjs"].count, violations: shNew },
    evalCountByFile("ratchet-no-broad-find-grep-du", r["ratchet-no-broad-find-grep-du"], b["ratchet-no-broad-find-grep-du"]),
    { id: "ratchet-adr-0093-secrets-pii", ok: adrCur.addedCount === 0 && adrCur.legacyCount <= adrBase.legacyCount, promotionState: "hard-deny", baseline: adrBase.legacyCount, current: adrCur.legacyCount + adrCur.addedCount, delta: adrCur.addedCount > 0 ? adrCur.addedCount : adrCur.legacyCount - adrBase.legacyCount, violations: [...adrCur.addedViolations, ...(adrCur.legacyCount > adrBase.legacyCount ? [{ file: "(repo)", rule: "legacy-count-increased", detail: `${adrBase.legacyCount} -> ${adrCur.legacyCount}` }] : [])] },
    evalCountByFile("ratchet-sync-io-and-polling", r["ratchet-sync-io-and-polling"], b["ratchet-sync-io-and-polling"]),
    { id: "ratchet-max-file-lines", ok: mlViolations.length === 0, promotionState: mlBase.count === 0 ? "hard-deny" : "ratchet", baseline: mlBase.count, current: r["ratchet-max-file-lines"].count, delta: r["ratchet-max-file-lines"].count - mlBase.count, violations: mlViolations },
    { id: "ratchet-unapproved-runtime-dep", ok: depViolations.length === 0, promotionState: "hard-deny", baseline: baseDepCount, current: curDepCount, delta: curDepCount - baseDepCount, violations: depViolations },
    evalCountByFile("ratchet-unmeasured-not-zero", r["ratchet-unmeasured-not-zero"], b["ratchet-unmeasured-not-zero"]),
  ];
  return { schema: RATCHET_REPORT_SCHEMA, ok: results.every((x) => x.ok), authorityInvariants: AUTHORITY_INVARIANTS, results };
}

function buildBaseline(scan: ScanReport, reason?: string): RatchetBaseline {
  const r = scan.ratchets;
  return {
    schema: RATCHET_BASELINE_SCHEMA,
    scope: HANDAN_SCOPE,
    authorityInvariants: AUTHORITY_INVARIANTS,
    ratchets: {
      "ratchet-zero-sh-mjs": { count: r["ratchet-zero-sh-mjs"].count, files: r["ratchet-zero-sh-mjs"].files },
      "ratchet-no-broad-find-grep-du": { count: r["ratchet-no-broad-find-grep-du"].count, byFile: r["ratchet-no-broad-find-grep-du"].byFile },
      "ratchet-adr-0093-secrets-pii": { addedAllowed: 0, legacyCount: r["ratchet-adr-0093-secrets-pii"].legacyCount, legacyByRule: r["ratchet-adr-0093-secrets-pii"].legacyByRule },
      "ratchet-sync-io-and-polling": { count: r["ratchet-sync-io-and-polling"].count, byFile: r["ratchet-sync-io-and-polling"].byFile },
      "ratchet-max-file-lines": r["ratchet-max-file-lines"],
      "ratchet-unapproved-runtime-dep": { forbiddenPatterns: [FORBIDDEN_RUNTIME_NAME], manifestCount: r["ratchet-unapproved-runtime-dep"].manifestCount, allowlist: r["ratchet-unapproved-runtime-dep"].allowlist },
      "ratchet-unmeasured-not-zero": { count: r["ratchet-unmeasured-not-zero"].count, byFile: r["ratchet-unmeasured-not-zero"].byFile },
    },
    ...(reason ? { lastRaiseReason: reason } : {}),
  };
}

export function computeUpdatedBaseline(scan: ScanReport, existing: RatchetBaseline | null, options: UpdateOptions): { ok: boolean; baseline?: RatchetBaseline; errors: string[] } {
  const errors: string[] = [];
  if (scan.ratchets["ratchet-unapproved-runtime-dep"].forbiddenViolations.length > 0) errors.push("FORBIDDEN_DEP: disallowed runtime dependency cannot be baselined even with --allow-raise");
  if (scan.ratchets["ratchet-adr-0093-secrets-pii"].addedCount > 0) errors.push("ADR_0093_ADDED_SECRET_FORBIDDEN: newly added secret/PII lines cannot be baselined");
  if (!existing) {
    if (!options.init) errors.push("MISSING_BASELINE: pass --init-baseline to create an initial baseline");
    return errors.length > 0 ? { ok: false, errors } : { ok: true, baseline: buildBaseline(scan), errors: [] };
  }
  const evalReport = evaluateRatchets(scan, existing);
  const hasRaise = evalReport.results.some((res) => !res.ok);
  const allowRaise = Boolean(options.allowRaise && options.reason && options.reason.trim().length > 0);
  if (hasRaise && !allowRaise) {
    for (const res of evalReport.results.filter((x) => !x.ok)) errors.push(`RAISE_REJECTED:${res.id}: baseline cannot increase without --allow-raise --reason "..."`);
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, baseline: buildBaseline(scan, hasRaise ? options.reason!.trim() : undefined), errors: [] };
}

function formatText(report: EvaluationReport): string {
  const lines = [`static-ratchets: ${report.ok ? "PASS" : "FAIL"} (${report.results.length} ratchets)`];
  for (const r of report.results) {
    lines.push(`  [${r.ok ? "OK" : "FAIL"}] ${r.id} (${r.promotionState}) base=${r.baseline} cur=${r.current} delta=${r.delta > 0 ? `+${r.delta}` : r.delta}`);
    for (const v of r.violations.slice(0, 10)) lines.push(`         - ${v.line !== undefined ? `${v.file}:${v.line}` : v.file} [${v.rule}]${v.detail ? ` ${v.detail}` : ""}`);
    if (r.violations.length > 10) lines.push(`         ... and ${r.violations.length - 10} more`);
  }
  return lines.join("\n");
}

export function runCli(argv: readonly string[]): CliResult {
  let root = DEFAULT_ROOT, baselinePath: string | undefined, diffBase = process.env.RATCHET_DIFF_BASE || undefined;
  let maxLines = DEFAULT_MAX_FILE_LINES, mode: "check" | "update" | "init" = "check", json = false, allowRaise = false, reason: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--check") mode = "check";
    else if (a === "--update-baseline") mode = "update";
    else if (a === "--init-baseline") mode = "init";
    else if (a === "--json") json = true;
    else if (a === "--allow-raise") allowRaise = true;
    else if (a === "--root") root = resolve(argv[++i] ?? root);
    else if (a === "--baseline") baselinePath = argv[++i];
    else if (a === "--diff-base") diffBase = argv[++i];
    else if (a === "--reason") reason = argv[++i];
    else if (a === "--max-lines") maxLines = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${a}`);
  }
  const resolvedBaseline = baselinePath ? resolve(baselinePath) : join(root, DEFAULT_BASELINE_REL);
  const scan = scanRepository({ root, diffBase, maxLines });
  if (mode === "init" || mode === "update") {
    const existing = existsSync(resolvedBaseline) ? (JSON.parse(readFileSync(resolvedBaseline, "utf8")) as RatchetBaseline) : null;
    const upd = computeUpdatedBaseline(scan, existing, { init: mode === "init", allowRaise, reason });
    if (!upd.ok || !upd.baseline) {
      if (json) console.log(JSON.stringify({ ok: false, errors: upd.errors }, null, 2));
      else upd.errors.forEach((e) => console.error(`ERROR: ${e}`));
      return { exitCode: 1, errors: upd.errors, baselinePath: resolvedBaseline };
    }
    mkdirSync(dirname(resolvedBaseline), { recursive: true });
    writeFileSync(resolvedBaseline, `${JSON.stringify(upd.baseline, null, 2)}\n`, "utf8");
    const report = evaluateRatchets(scan, upd.baseline);
    console.log(json ? JSON.stringify({ ...report, baselinePath: resolvedBaseline }, null, 2) : formatText(report));
    return { exitCode: 0, report, baselinePath: resolvedBaseline };
  }
  if (!existsSync(resolvedBaseline)) {
    const err = `Baseline missing at ${resolvedBaseline}. Run with --init-baseline.`;
    if (json) console.log(JSON.stringify({ ok: false, errors: [err] }, null, 2));
    else console.error(`ERROR: ${err}`);
    return { exitCode: 1, errors: [err], baselinePath: resolvedBaseline };
  }
  const report = evaluateRatchets(scan, JSON.parse(readFileSync(resolvedBaseline, "utf8")) as RatchetBaseline);
  console.log(json ? JSON.stringify(report, null, 2) : formatText(report));
  return { exitCode: report.ok ? 0 : 1, report, baselinePath: resolvedBaseline };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exit(runCli(process.argv.slice(2)).exitCode);
}
