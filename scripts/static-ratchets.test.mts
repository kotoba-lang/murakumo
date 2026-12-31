/**
 * Unit tests for scripts/static-ratchets.mts (KOTOBA-1121 / AWAI-4729 §7.3).
 * Uses Node built-ins only; constructs ADR-0093 / forbidden-dep fixtures dynamically.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  AUTHORITY_INVARIANTS,
  DEFAULT_BASELINE_REL,
  RATCHET_BASELINE_SCHEMA,
  RATCHET_IDS,
  RATCHET_REPORT_SCHEMA,
  computeUpdatedBaseline,
  evaluateRatchets,
  runCli,
  scanRepository,
  type RatchetBaseline,
} from "./static-ratchets.mts";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
const cliPath = join(here, "static-ratchets.mts");

function makeTempFixture(files: Readonly<Record<string, string>>): string {
  const dir = mkdtempSync(join(tmpdir(), "murakumo-ratchets-"));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
  return dir;
}

describe("static-ratchets — canonical 7-ratchet suite (murakumo)", () => {
  it("exports the exact 7 canonical ratchet IDs from AWAI-4729 §7.3", () => {
    assert.deepEqual(RATCHET_IDS, [
      "ratchet-zero-sh-mjs",
      "ratchet-no-broad-find-grep-du",
      "ratchet-adr-0093-secrets-pii",
      "ratchet-sync-io-and-polling",
      "ratchet-max-file-lines",
      "ratchet-unapproved-runtime-dep",
      "ratchet-unmeasured-not-zero",
    ]);
  });

  it("passes --check --json against committed contracts/ratchet-baseline.json", () => {
    const proc = spawnSync(process.execPath, [cliPath, "--check", "--json", "--root", repoRoot], { encoding: "utf8" });
    assert.equal(proc.status, 0, proc.stderr || proc.stdout);
    const report = JSON.parse(proc.stdout);
    assert.equal(report.schema, RATCHET_REPORT_SCHEMA);
    assert.equal(report.ok, true);
    assert.deepEqual(report.authorityInvariants, AUTHORITY_INVARIANTS);
    assert.equal(report.results.length, 7);
    assert.ok(report.results.every((r: { ok: boolean }) => r.ok));
    const baseline = JSON.parse(readFileSync(join(repoRoot, DEFAULT_BASELINE_REL), "utf8")) as RatchetBaseline;
    assert.equal(baseline.schema, RATCHET_BASELINE_SCHEMA);
    assert.equal(baseline.ratchets["ratchet-adr-0093-secrets-pii"].addedAllowed, 0);
  });

  it("freezes legacy .mjs, rejects added .sh, and promotes to hard-deny at 0", () => {
    const dir = makeTempFixture({ "scripts/legacy.mjs": "export const x = 1;\n" });
    const baselinePath = join(dir, "contracts/ratchet-baseline.json");
    try {
      const init = runCli(["--init-baseline", "--root", dir, "--baseline", baselinePath]);
      assert.equal(init.exitCode, 0);
      const base = JSON.parse(readFileSync(baselinePath, "utf8")) as RatchetBaseline;
      assert.equal(base.ratchets["ratchet-zero-sh-mjs"].count, 1);

      writeFileSync(join(dir, "scripts/new.sh"), "echo hi\n", "utf8");
      const failCheck = evaluateRatchets(scanRepository({ root: dir }), base);
      assert.equal(failCheck.ok, false);
      assert.equal(failCheck.results[0]!.ok, false);

      rmSync(join(dir, "scripts/new.sh"));
      rmSync(join(dir, "scripts/legacy.mjs"));
      const upd = runCli(["--update-baseline", "--root", dir, "--baseline", baselinePath]);
      assert.equal(upd.exitCode, 0);
      const next = JSON.parse(readFileSync(baselinePath, "utf8")) as RatchetBaseline;
      assert.equal(next.ratchets["ratchet-zero-sh-mjs"].count, 0);
      const hard = evaluateRatchets(scanRepository({ root: dir }), next);
      assert.equal(hard.results[0]!.promotionState, "hard-deny");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ignores .find() and git grep while catching standalone find/grep/du in code, workflows, and ci.json", () => {
    const dir = makeTempFixture({
      "scripts/ok.mts": "const xs = [1, 2].find((v) => v === 1);\nspawnSync(\"git\", [\"grep\", \"foo\"]);\n",
      ".github/workflows/ok.yml": "jobs:\n  a:\n    steps:\n      - run: git grep foo\n      - run: |\n          # grep ignored\n          rg foo src/\n",
      ".awai/ci.json": JSON.stringify({ jobs: [{ id: "ok", steps: [{ id: "s", run: "rg foo src/" }] }] }),
    });
    try {
      assert.equal(scanRepository({ root: dir }).ratchets["ratchet-no-broad-find-grep-du"].count, 0);
      writeFileSync(join(dir, "scripts/bad.mts"), "execSync(\"du -sh .\");\n", "utf8");
      writeFileSync(
        join(dir, ".github/workflows/bad.yml"),
        "jobs:\n  a:\n    steps:\n      - run: |\n          x=$(find . -name '*.ts')\n          grep foo bar\n",
        "utf8",
      );
      writeFileSync(
        join(dir, ".awai/ci.json"),
        JSON.stringify({ jobs: [{ id: "bad", install: ["find /tmp -type f -name tool"], steps: [] }] }),
        "utf8",
      );
      const bad = scanRepository({ root: dir }).ratchets["ratchet-no-broad-find-grep-du"];
      assert.equal(bad.count, 4);
      assert.equal(bad.byFile["scripts/bad.mts"], 1);
      assert.equal(bad.byFile[".github/workflows/bad.yml"], 2);
      assert.equal(bad.byFile[".awai/ci.json"], 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces ADR-0093 on added lines and refuses baselining even with --allow-raise", () => {
    const dir = makeTempFixture({
      "docs/clean.md": "Contact owner@example.com or bot@users.noreply.github.com\n",
    });
    const baselinePath = join(dir, "contracts/ratchet-baseline.json");
    try {
      execFileSync("git", ["init", "-q"], { cwd: dir });
      execFileSync("git", ["config", "user.email", "ci@example.com"], { cwd: dir });
      execFileSync("git", ["config", "user.name", "CI Test"], { cwd: dir });
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir });

      assert.equal(scanRepository({ root: dir }).ratchets["ratchet-adr-0093-secrets-pii"].legacyCount, 0);
      assert.equal(runCli(["--init-baseline", "--root", dir, "--baseline", baselinePath]).exitCode, 0);
      execFileSync("git", ["add", "contracts/ratchet-baseline.json"], { cwd: dir });
      execFileSync("git", ["commit", "-q", "-m", "baseline"], { cwd: dir });

      const fakePem = ["-----", "BEGIN", " PRIVATE KEY-----"].join("");
      const fakeTok = ["ghp_", "0123456789abcdef012345"].join("");
      const fakeHome = ["/", "Users", "/alice/secret"].join("");
      const fakeIp = ["192", "168", "10", "20"].join(".");
      const fakeMail = ["alice", "real-corp.org"].join("@");
      writeFileSync(join(dir, "docs/leak.md"), `${fakePem}\n${fakeTok}\n${fakeHome}\n${fakeIp}\n${fakeMail}\n`, "utf8");

      const scan = scanRepository({ root: dir });
      assert.equal(scan.ratchets["ratchet-adr-0093-secrets-pii"].addedCount, 5);
      const base = JSON.parse(readFileSync(baselinePath, "utf8")) as RatchetBaseline;
      const evalRes = evaluateRatchets(scan, base);
      assert.equal(evalRes.ok, false);
      assert.equal(evalRes.results[2]!.promotionState, "hard-deny");
      const updRes = computeUpdatedBaseline(scan, base, { allowRaise: true, reason: "attempt raise" });
      assert.equal(updRes.ok, false);
      assert.ok(updRes.errors.some((e) => e.startsWith("ADR_0093_ADDED_SECRET_FORBIDDEN")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ignores CLI scripts and tests while flagging sync I/O and polling in runtime dirs", () => {
    const dir = makeTempFixture({
      "scripts/cli.mts": "const t = readFileSync('a', 'utf8');\nsetInterval(() => {}, 1000);\n",
      "src/app.test.mts": "readFileSync('a', 'utf8');\n",
      "src/worker.mts": "const s = readFileSync('a', 'utf8');\nsetInterval(() => {}, 500);\n",
    });
    try {
      const scan = scanRepository({ root: dir }).ratchets["ratchet-sync-io-and-polling"];
      assert.equal(scan.count, 2);
      assert.equal(scan.byFile["src/worker.mts"], 2);
      assert.equal(scan.byFile["scripts/cli.mts"], undefined);
      assert.equal(scan.byFile["src/app.test.mts"], undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("pins oversized files, rejects growth or new oversized files, and skips generated files", () => {
    const dir = makeTempFixture({
      "tools/big.mts": "const x = 1;\n".repeat(805),
      "tools/gen.mts": "// DO NOT EDIT BY HAND\n" + "const y = 1;\n".repeat(900),
    });
    const baselinePath = join(dir, "contracts/ratchet-baseline.json");
    try {
      assert.equal(runCli(["--init-baseline", "--root", dir, "--baseline", baselinePath]).exitCode, 0);
      const base = JSON.parse(readFileSync(baselinePath, "utf8")) as RatchetBaseline;
      assert.equal(base.ratchets["ratchet-max-file-lines"].count, 1);
      assert.equal(base.ratchets["ratchet-max-file-lines"].pinnedFiles["tools/big.mts"], 805);

      writeFileSync(join(dir, "tools/big.mts"), "const x = 1;\n".repeat(806), "utf8");
      assert.equal(evaluateRatchets(scanRepository({ root: dir }), base).ok, false);

      writeFileSync(join(dir, "tools/big.mts"), "const x = 1;\n".repeat(805), "utf8");
      writeFileSync(join(dir, "tools/new-big.mts"), "const z = 1;\n".repeat(801), "utf8");
      assert.equal(evaluateRatchets(scanRepository({ root: dir }), base).ok, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("allows baselined deps, rejects unapproved deps, and hard-denies forbidden runtime deps", () => {
    const dir = makeTempFixture({
      "package.json": JSON.stringify({ name: "tmp", dependencies: { "@noble/curves": "^1.7.0" } }),
      "deps.edn": '{:paths ["src"] :deps {org.clojure/clojure {:mvn/version "1.12.0"}}}\n',
    });
    const baselinePath = join(dir, "contracts/ratchet-baseline.json");
    try {
      assert.equal(runCli(["--init-baseline", "--root", dir, "--baseline", baselinePath]).exitCode, 0);
      const base = JSON.parse(readFileSync(baselinePath, "utf8")) as RatchetBaseline;

      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "tmp", dependencies: { "@noble/curves": "^1.7.0", "left-pad": "1.0.0" } }),
      );
      assert.equal(evaluateRatchets(scanRepository({ root: dir }), base).results[5]!.ok, false);

      const forbiddenPkg = ["herm", "es-engine"].join("");
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "tmp", dependencies: { "@noble/curves": "^1.7.0", [forbiddenPkg]: "1.0.0" } }),
      );
      const initForbidden = runCli(["--init-baseline", "--root", dir, "--baseline", join(dir, "other-base.json")]);
      assert.equal(initForbidden.exitCode, 1);
      const updForbidden = computeUpdatedBaseline(scanRepository({ root: dir }), base, { allowRaise: true, reason: "nope" });
      assert.equal(updForbidden.ok, false);
      assert.ok(updForbidden.errors.some((e) => e.startsWith("FORBIDDEN_DEP")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("flags metric/unmeasured coercion to 0 or pass while allowing plain counters", () => {
    const dir = makeTempFixture({
      "scripts/graph.mts": "const deg = inDeg.get(v) ?? 0;\nconst status = res.statusCode ?? 0;\n",
      "scripts/bad.mts": "const a = cfr ?? 0;\nconst b = wallClockMs ?? 0;\nconst c = val === 'unmeasured' ? 'pass' : val;\n",
    });
    try {
      const scan = scanRepository({ root: dir }).ratchets["ratchet-unmeasured-not-zero"];
      assert.equal(scan.count, 3);
      assert.equal(scan.byFile["scripts/bad.mts"], 3);
      assert.equal(scan.byFile["scripts/graph.mts"], undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses baseline increase without --allow-raise --reason and leaves file unchanged", () => {
    const dir = makeTempFixture({ "scripts/legacy.mjs": "export const a = 1;\n" });
    const baselinePath = join(dir, "contracts/ratchet-baseline.json");
    try {
      assert.equal(runCli(["--init-baseline", "--root", dir, "--baseline", baselinePath]).exitCode, 0);
      const before = readFileSync(baselinePath, "utf8");
      writeFileSync(join(dir, "scripts/extra.sh"), "echo bad\n", "utf8");

      const refused = runCli(["--update-baseline", "--root", dir, "--baseline", baselinePath]);
      assert.equal(refused.exitCode, 1);
      assert.equal(readFileSync(baselinePath, "utf8"), before);

      const allowed = runCli(["--update-baseline", "--allow-raise", "--reason", "test raise", "--root", dir, "--baseline", baselinePath]);
      assert.equal(allowed.exitCode, 0);
      const updated = JSON.parse(readFileSync(baselinePath, "utf8")) as RatchetBaseline;
      assert.equal(updated.ratchets["ratchet-zero-sh-mjs"].count, 2);
      assert.equal(updated.lastRaiseReason, "test raise");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
