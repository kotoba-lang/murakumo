/**
 * What runs on dan-lan for the Murakumo fleet router, and whether it equals git.
 *
 *   node tools/fleet-router/deployed.mts manifest   # repo sha256 of every deployed file
 *   node tools/fleet-router/deployed.mts verify     # ssh dan-lan, compare sha256 (read-only)
 *
 * `verify` only runs `shasum -a 256` on the host. It never reads token, key or
 * known_hosts files and never copies anything (ADR-0093). Exit 1 on any mismatch.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");

export const HOST = "dan-lan";
export const ROUTER_DIR = "/Users/node/Library/Application Support/MurakumoInference/router";
export const LAUNCH_AGENT = "/Users/node/Library/LaunchAgents/cloud.murakumo.inference.router.plist";

export interface DeployedFile {
  readonly repoPath: string;
  readonly hostPath: string;
}

/** Every file the running router loads, mapped to its committed source. */
export const deployedFiles: readonly DeployedFile[] = [
  { repoPath: "tools/fleet-router/dan-fleet-supervisor.mts", hostPath: `${ROUTER_DIR}/dan-fleet-supervisor.mts` },
  { repoPath: "tools/fleet-router/router-service.mts", hostPath: `${ROUTER_DIR}/router-service.mts` },
  { repoPath: "tools/fleet-router/router.mts", hostPath: `${ROUTER_DIR}/router.mts` },
  { repoPath: "tools/fleet-router/kekkai-gate.mts", hostPath: `${ROUTER_DIR}/kekkai-gate.mts` },
  { repoPath: "tools/fleet-router/node-7735hs.mts", hostPath: `${ROUTER_DIR}/node-7735hs.mts` },
  { repoPath: "tools/fleet-router/deploy/dan-lan/fleet-dan-lan.json", hostPath: `${ROUTER_DIR}/fleet-dan-lan.json` },
  { repoPath: "tools/fleet-router/deploy/dan-lan/cloud.murakumo.inference.router.plist", hostPath: LAUNCH_AGENT },
];

/**
 * Host-local, not secret, not in git: LAN tunnel targets. Its shape is
 * deploy/dan-lan/tunnels-dan-lan.example.json (documentation addresses).
 */
export const hostLocalFiles: readonly string[] = ["tunnels-dan-lan.json", "kekkai-netmap.signed.v2.json"];

/**
 * Host files with secrets: they stay on the host and are never read by tools here.
 * The supervisor and config reference them by path only.
 */
export const hostSecretFiles: readonly string[] = [
  "origin-token",
  "cloudflare-tunnel-token",
  "ssh-key",
  "ssh-key.pub",
  "known_hosts",
];

export interface DeadFile {
  readonly name: string;
  readonly sha256: string;
  readonly backupInGit: boolean;
  readonly note: string;
}

/**
 * Dead code observed on dan-lan 2026-12-16 (no process runs it; launchd runs the
 * supervisor above). None has a byte copy in git (the repo forbids .mjs), so none
 * is removed from the host. Recorded here so a later removal can check bytes first.
 */
export const deadFiles: readonly DeadFile[] = [
  { name: "router-service.mjs", sha256: "a8831b64a520429f664525ada78c3773050e3b6642cad22ae4b8e9fd0b64e7b6", backupInGit: false, note: "replaced by router-service.mts (#720)" },
  { name: "router-service.mjs.bak-20261207", sha256: "dad6fde7c1a26ea34ffe1a87f6eb7974a268673a5d7682b0126a8299eb3b75a9", backupInGit: false, note: "dated edit-in-place copy" },
  { name: "router-service.mjs.bak-20261207-item866", sha256: "355d2f5b3f31d534a429f83af0ecd32d617ac176c9718a3807d5ef5be915d8f3", backupInGit: false, note: "dated edit-in-place copy" },
  { name: "router-service.mjs.bak-20261208-pre5", sha256: "73c5d97cb41f1d68fc99e3b385ed761dfb0d2be7de62b505e284efb088780ed7", backupInGit: false, note: "dated edit-in-place copy" },
  { name: "router-service.mjs.bak-20261208-pre8", sha256: "ca52a14a447364d34a404a94a154fa8c1d4af8014b4249774827603bcb886c14", backupInGit: false, note: "dated edit-in-place copy" },
  { name: "mac-mini-router.mjs", sha256: "6449c09f6b19bd4654dc4c91e2abd122aaf3a6052eb7f2feae4a600339751163", backupInGit: false, note: "replaced by router.mts (#720)" },
  { name: "mac-mini-router.mjs.bak-20261207", sha256: "c7f7dd8e2bd4fa52be8ee603ba01377756a1c32eb8151e2891d8fd927da1fe4d", backupInGit: false, note: "dated edit-in-place copy" },
  { name: "mac-mini-router.mjs.bak-20261208", sha256: "dbf8fd628b169fa9ba80d7df8abcc92858ac0b77c641619680d51fcf3ae7b7c3", backupInGit: false, note: "dated edit-in-place copy" },
  { name: "mac-mini-router.mjs.bak-20261210-awai4366", sha256: "a1b79a710864ab2276bcfd4a672831d798e3d64a93ad183e0bc71f466e66c38e", backupInGit: false, note: "dated edit-in-place copy" },
];

export function repoSha256(repoPath: string): string {
  return createHash("sha256").update(readFileSync(join(repoRoot, repoPath))).digest("hex");
}

function hostSha256(paths: readonly string[]): Map<string, string> {
  const out = execFileSync("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8", HOST, "shasum", "-a", "256", ...paths.map((p) => `'${p}'`)], {
    encoding: "utf8",
  });
  const map = new Map<string, string>();
  for (const line of out.trim().split("\n")) {
    const m = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (m) map.set(m[2], m[1]);
  }
  return map;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2] ?? "manifest";
  if (cmd === "manifest") {
    for (const f of deployedFiles) console.log(`${repoSha256(f.repoPath)}  ${f.repoPath} -> ${HOST}:${f.hostPath}`);
  } else if (cmd === "verify") {
    const host = hostSha256(deployedFiles.map((f) => f.hostPath));
    let bad = 0;
    for (const f of deployedFiles) {
      const want = repoSha256(f.repoPath);
      const got = host.get(f.hostPath) ?? "missing";
      const ok = got === want;
      if (!ok) bad += 1;
      console.log(`${ok ? "match   " : "MISMATCH"} ${want} ${got === want ? "" : `host=${got} `}${relative(".", join(repoRoot, f.repoPath))}`);
    }
    process.exit(bad ? 1 : 0);
  } else {
    console.error("usage: deployed.mts manifest|verify");
    process.exit(2);
  }
}
