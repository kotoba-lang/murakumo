import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseTunnels } from "./dan-fleet-supervisor.mts";
import { deadFiles, deployedFiles, hostLocalFiles, hostSecretFiles, repoSha256 } from "./deployed.mts";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const supervisor = readFileSync(join(here, "dan-fleet-supervisor.mts"), "utf8");
const configText = readFileSync(join(here, "deploy", "dan-lan", "fleet-dan-lan.json"), "utf8");
const config = JSON.parse(configText) as {
  port: number;
  peers: { node: string; baseUrl: string; transport: string }[];
};
const tunnelsExample = readFileSync(join(here, "deploy", "dan-lan", "tunnels-dan-lan.example.json"), "utf8");
const plist = readFileSync(join(here, "deploy", "dan-lan", "cloud.murakumo.inference.router.plist"), "utf8");

// Literal secrets would look like these; paths to secret files are fine.
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}/,
  /\b(?:ghp|gho|github_pat|sk|xox[bp])_[A-Za-z0-9_]{16,}/,
  /"(?:token|apiKey|api_key|secret|password)"\s*:\s*"[^"]+"/i,
];

describe("dan-lan fleet supervisor", () => {
  it("every deployed file is in git", () => {
    for (const f of deployedFiles) assert.ok(existsSync(join(repoRoot, f.repoPath)), f.repoPath);
    for (const f of deployedFiles) assert.match(repoSha256(f.repoPath), /^[0-9a-f]{64}$/);
  });

  it("embeds no secrets (ADR-0093)", () => {
    for (const text of [supervisor, configText, plist, tunnelsExample]) {
      for (const p of SECRET_PATTERNS) assert.doesNotMatch(text, p);
    }
    // Secrets are read from host files by path, never committed.
    assert.match(supervisor, /"origin-token"/);
    assert.match(supervisor, /"ssh-key"/);
    for (const name of hostSecretFiles) assert.ok(!existsSync(join(here, name)), name);
  });

  it("starts the committed router-service", () => {
    assert.match(supervisor, /from "\.\/router-service\.mts"/);
    assert.match(plist, /dan-fleet-supervisor\.mts<\/string>/);
  });

  it("forwards one tunnel per non-local peer, on the peer's port", () => {
    const tunnels = parseTunnels(tunnelsExample);
    const remotePeers = config.peers.filter((p) => p.transport !== "local");
    assert.equal(tunnels.length, remotePeers.length);
    for (const t of tunnels) {
      const peer = remotePeers.find((p) => p.node === t.node);
      assert.ok(peer, `peer ${t.node} in config`);
      assert.equal(new URL(peer.baseUrl).port, String(t.localPort), t.node);
      // The committed example uses documentation addresses only (RFC 5737).
      assert.match(t.host, /^192\.0\.2\.\d+$/);
    }
  });

  it("rejects malformed tunnel tables", () => {
    assert.throws(() => parseTunnels("[]"));
    assert.throws(() => parseTunnels('[{"node":"a","user":"node","host":"h","localPort":1,"remotePort":0}]'));
    assert.throws(() => parseTunnels('[{"node":"a","user":"node","host":"h; rm","localPort":1,"remotePort":2}]'));
    const dup = '{"node":"a","user":"node","host":"h","localPort":1,"remotePort":2}';
    assert.throws(() => parseTunnels(`[${dup},${dup}]`));
  });

  it("keeps LAN addresses out of git", () => {
    for (const text of [supervisor, configText, plist, tunnelsExample]) {
      assert.doesNotMatch(text, /\b(?:10|192\.168)\.\d+\.\d+(?:\.\d+)?\b/);
    }
    for (const name of hostLocalFiles) assert.ok(!existsSync(join(here, name)), name);
  });

  it("listens on 18230 and never touches port 8788", () => {
    assert.equal(config.port, 18230);
    for (const text of [supervisor, configText, plist]) assert.doesNotMatch(text, /\b8788\b/);
  });

  it("records dead host files without claiming a git backup", () => {
    for (const d of deadFiles) {
      assert.match(d.sha256, /^[0-9a-f]{64}$/);
      assert.equal(d.backupInGit, false, d.name);
    }
  });
});
