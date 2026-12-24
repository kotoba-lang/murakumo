// The rollout Actions against the packaged release, with stand-in processes on this machine's loopback.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { agent, type Host } from "./rollout-agent.mts";
import { execute, hostState, loadRelease, MAX_AGE_MS, receiptDigest, rollOut, validate, type Plan, type Receipt, type Release, type Send } from "./rollout-ops.mts";

const root = join(import.meta.dirname, "..");
const plan = JSON.parse(readFileSync(join(import.meta.dirname, "rollout.json"), "utf8")) as Plan;
const sha = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");
const pinned = loadRelease(root);
/** The same program with other bytes, so that it counts as a new release. */
const altered = (extra: string): Release => { const bytes = Buffer.concat([pinned.bytes, Buffer.from(extra)]); return { ...pinned, bytes, sha256: sha(bytes) }; };
const next = altered("\n// next\n");
const broken: Release = { ...pinned, bytes: Buffer.from("process.exit(3)\n"), sha256: sha("process.exit(3)\n") };
const listen = async (server: Server) => { server.listen(0, "127.0.0.1"); await once(server, "listening"); return (server.address() as AddressInfo).port; };

async function machine(t: TestContext, role: "resident" | "gateway" = "resident", extra: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "murakumo-rollout-"));
  let slow = 0, calls = 0;
  const backend = createServer((req, res) => {
    if (req.url === "/health") return void res.end(JSON.stringify({ node: "n0", lanes: { text: { kind: "text", model: "m", context: 32768, ready: true, busy: false } } }));
    if (req.method === "GET") return void res.end(JSON.stringify([{ is_processing: false }]));
    let data = "";
    req.on("data", (part) => { data += part; });
    req.on("end", () => {
      if (data.includes("2+3")) return void res.end(JSON.stringify({ choices: [{ message: { content: "5" } }] }));
      calls += 1;
      setTimeout(() => res.end(JSON.stringify({ choices: [{ message: { content: "answer" } }] })), slow);
    });
  });
  const backendPort = await listen(backend);
  const free = createServer(), port = await listen(free);
  await new Promise((done) => free.close(done));
  const release = join(dir, "release/node.mjs"), config = join(dir, "config.json"), token = randomBytes(32).toString("hex");
  mkdirSync(join(dir, "release"));
  for (const name of ["node.mjs", "package.json"]) copyFileSync(join(root, "release", name), join(dir, "release", name));
  if (existsSync(join(root, "release/node_modules"))) symlinkSync(join(root, "release/node_modules"), join(dir, "release/node_modules"));
  writeFileSync(join(dir, "token"), token, { mode: 0o600 });
  writeFileSync(config, JSON.stringify({
    bind: "127.0.0.1", port, "token-file": join(dir, "token"), "probe-interval-ms": 100,
    ...(role === "resident"
      ? { node: "n0", "state-file": join(dir, "receipts.json"), lanes: { text: { kind: "text", model: "m", context: 32768, group: "gpu", backend: `http://127.0.0.1:${backendPort}`, path: "/v1/chat/completions" } } }
      : { node: "g0", peers: [{ node: "n0", url: `http://127.0.0.1:${backendPort}` }] }),
    ...extra,
  }), { mode: 0o600 });
  const args = [release, role, "serve", "--config", config];
  let child: ChildProcess, restarts = 0, kind: "systemd" | "none" = "systemd";
  const start = () => { child = spawn(process.execPath, args, { cwd: dir, stdio: "ignore" }); };
  start();
  const host: Host = {
    processes: () => [{ pid: 1, args: ["/sbin/init"] }, { pid: child.pid!, args: ["node", ...args] }],
    supervisor: () => ({ kind, name: "murakumo.service" }),
    restart: () => { restarts += 1; child.kill("SIGKILL"); start(); },
    patience: 16,
  };
  t.after(() => { child.kill("SIGKILL"); backend.closeAllConnections(); backend.close(); rmSync(dir, { recursive: true, force: true }); });
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const health = async () => (await fetch(`http://127.0.0.1:${port}/health`, { headers })).json() as Promise<Record<string, any>>;
  const run = (id: string) => fetch(`http://127.0.0.1:${port}/execute/text`, { method: "POST", headers: { ...headers, "x-murakumo-job-id": id }, body: JSON.stringify({ model: "m", max_tokens: 8, messages: [{ role: "user", content: "hello" }] }) });
  const ready = async () => {
    for (let i = 0; i < 200; i++) {
      if (await health().then((h) => role === "gateway" || h.lanes.text.ready, () => false)) return;
      await new Promise((done) => setTimeout(done, 50));
    }
    throw new Error("the stand-in service did not start");
  };
  await ready();
  return {
    dir, release, config, health, run, ready, host, restarts: () => restarts, calls: () => calls,
    send: ((_host, request) => agent(request, host)) as Send,
    slow: (ms: number) => { slow = ms; }, unsupervised: () => { kind = "none"; },
    settings: () => JSON.parse(readFileSync(config, "utf8")) as Record<string, unknown>,
    files: () => ({ release: sha(readFileSync(release)), config: sha(readFileSync(config)) }),
  };
}
type Machine = Awaited<ReturnType<typeof machine>>;
const receipt = async (m: Machine, release: Release): Promise<Receipt> => validate(await hostState("gad", m.send), plan, release)[0]!;

describe("rollout Actions", { concurrency: 4 }, () => {
test("a resident gets the release and its settings, its old records are kept, and it can go back", async (t) => {
  const m = await machine(t), before = m.files();
  await (await m.run("n0_text_aaaaaaaa")).text();
  const old = readFileSync(join(m.dir, "receipts.json"), "utf8");
  const r = await receipt(m, next);
  assert.equal(r.decision, "allow", r.reasons.join());
  assert.deepEqual(r.set, { "replay-ledger-mode": "ephemeral-memory", "poi-receipts?": false });
  assert.deepEqual(m.files(), before, "VALIDATE_ONLY changes nothing");
  assert.equal(m.restarts(), 0);

  assert.deepEqual(await execute(r, next, m.send), { ok: true, changed: true });
  assert.equal(m.files().release, next.sha256);
  assert.equal((await m.health())["replay-ledger"], "ephemeral-memory");
  assert.equal(readFileSync(join(m.dir, `before-${r.tag}`, "receipts.json"), "utf8"), old);
  assert.equal(existsSync(join(m.dir, "receipts.json.draining")), false, "it takes work again");
  await m.ready();
  assert.equal((await m.run("n0_text_bbbbbbbb")).status, 200);
  assert.equal((await receipt(m, next)).decision, "nothing-to-do");

  assert.deepEqual(await m.send("gad", { do: "roll-back", role: "resident", tag: r.tag }), { ok: true, changed: true });
  assert.deepEqual(m.files(), before);
  assert.equal(readFileSync(join(m.dir, "receipts.json"), "utf8"), old);
  await m.ready();
  assert.equal((await m.run("n0_text_aaaaaaaa")).status, 409, "a job from before does not run twice");
});

test("a release that does not start is taken back by itself, and the rollout stops there", async (t) => {
  const m = await machine(t), before = m.files();
  await (await m.run("n0_text_aaaaaaaa")).text();
  const seen: string[] = [];
  const rows = await rollOut(["zebulun", "levi"], plan, broken, (host, request) => { seen.push(host); return m.send(host, request); });
  assert.deepEqual(rows.map((r) => r.result), [{ ok: false, changed: true, reason: "did-not-come-up", rolledBack: true }]);
  assert.deepEqual([...new Set(seen)], ["zebulun"]);
  assert.deepEqual(m.files(), before);
  assert.ok(existsSync(join(m.dir, "receipts.json")));
  await m.ready();
});

test("running work is waited for and never cut off", async (t) => {
  const m = await machine(t);
  m.slow(2500);
  const job = m.run("n0_text_cccccccc");
  while ((await m.health()).lanes.text.busy !== true) await new Promise((done) => setTimeout(done, 20));
  const r = await receipt(m, next);
  const done = execute(r, next, m.send);
  await new Promise((d) => setTimeout(d, 400));
  assert.equal(m.restarts(), 0);
  assert.equal(existsSync(join(m.dir, "receipts.json.draining")), true);
  assert.notEqual((await m.run("n0_text_dddddddd")).status, 200, "no new work while it drains");
  assert.equal((await job).status, 200);
  assert.deepEqual(await done, { ok: true, changed: true });
  assert.equal(m.calls(), 1);
});

test("only a fresh, unaltered receipt for this state and this release is carried out", async (t) => {
  const m = await machine(t), r = await receipt(m, next), before = m.files();
  const seal = (x: Receipt): Receipt => { const { digest: _, ...rest } = x; return { ...rest, digest: receiptDigest(rest) }; };
  await assert.rejects(execute({ ...r, set: { "poi-receipts?": true } }, next, m.send), /altered/);
  await assert.rejects(execute({ ...r, hostId: "levi" }, next, m.send), /altered/);
  await assert.rejects(execute(r, pinned, m.send), /another release/);
  await assert.rejects(execute(r, next, m.send, new Date(Date.parse(r.validatedAt) + MAX_AGE_MS + 1)), /too old/);
  await assert.rejects(execute(r, next, m.send, new Date(Date.parse(r.validatedAt) - 1)), /too old/);
  await assert.rejects(execute(seal({ ...r, decision: "blocked" }), next, m.send), /does not allow/);
  assert.deepEqual(m.files(), before);
  writeFileSync(m.config, JSON.stringify({ ...m.settings(), "probe-interval-ms": 200 }));
  assert.deepEqual(await execute(r, next, m.send), { ok: false, changed: false, reason: "changed-since-validate" });
  await assert.rejects(m.send("gad", { do: "roll-back", role: "resident", tag: "../../x" }), /bad-tag/);
  assert.equal(m.restarts(), 0);
  assert.deepEqual(readdirSync(join(m.dir, "release")).filter((n) => n.includes("before")), []);
});

test("a gateway keeps its job ids to itself afterwards", async (t) => {
  const m = await machine(t, "gateway");
  const r = await receipt(m, next);
  assert.deepEqual([r.role, r.decision, r.set], ["gateway", "allow", { "private-job-ids?": true }]);
  assert.deepEqual(await execute(r, next, m.send), { ok: true, changed: true });
  assert.equal((await m.health())["private-job-ids"], true);
});

test("what cannot be changed safely is blocked and says why", async (t) => {
  const m = await machine(t), state = await hostState("gad", m.send), one = state.services[0]!;
  const reasons = (change: Partial<typeof one>, now = new Date()) => validate({ ...state, services: [{ ...one, ...change }] }, plan, next, now)[0]!;
  assert.deepEqual(reasons({ supervisor: { kind: "none", name: "" } }).reasons, ["not-supervised"]);
  assert.deepEqual(reasons({ healthy: false }).reasons, ["not-healthy"]);
  assert.deepEqual(reasons({ packageSha256: "0".repeat(64) }).reasons, ["other-dependencies"]);
  assert.deepEqual(reasons({}, new Date(Date.now() + MAX_AGE_MS + 1000)).reasons, ["state-too-old"]);
  assert.deepEqual(validate({ ...state, services: [one, one] }, plan, next).map((r) => r.decision), ["blocked", "blocked"]);
  const stopped = (loaded: boolean) => validate({ ...state, services: [], definitions: [{ name: "x", role: "resident", user: "root", loaded, starts: 900, lastExit: "1", lastError: null, release: null }] }, plan, next)[0]!.reasons;
  // AWAI-4194: without this word a service with one operator key would not start again.
  assert.equal(reasons({ settings: { "single-topology-key": true } }).set["topology-trust-mode"], "legacy-single-key");
  assert.equal("topology-trust-mode" in reasons({ settings: { "single-topology-key": false } }).set, false);
  assert.equal("topology-trust-mode" in reasons({ settings: { "single-topology-key": true, "topology-trust-mode": "legacy-single-key" } }).set, false);
  assert.deepEqual(stopped(false), ["installed-but-not-running", "runs-as-root-and-this-account-may-not"]);
  assert.deepEqual(stopped(true), ["keeps-failing: 900 starts, last exit 1", "runs-as-root-and-this-account-may-not"]);
  assert.equal(validate({ ...state, services: [] }, plan, next)[0]!.decision, "nothing-to-do");
  assert.deepEqual(validate(await hostState("gad", async () => { throw new Error("unreachable"); }), plan, next)[0]!.reasons, ["unreachable"]);
  m.unsupervised();
  assert.equal((await receipt(m, next)).decision, "blocked");
  const relative: Host = { ...m.host, processes: () => [{ pid: 2, args: ["node", "release/node.mjs", "resident", "serve", "--config", "c.json"] }] };
  assert.equal((await hostState("gad", (_h, q) => agent(q, relative))).reason, "a-service-runs-from-source-or-a-relative-path");
});

test("the text sent to a host stands alone, and every host is in one wave", async () => {
  const child = spawn(process.execPath, ["-"], { stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (part) => { out += part; });
  child.stdin.end(`const agent = ${agent.toString()};\nagent({ do: "state" }, { processes: () => [], supervisor: () => ({}), restart() {}}).then((r) => console.log(JSON.stringify(r)));`);
  await once(child, "close");
  const { root: _root, ...rest } = JSON.parse(out);
  assert.deepEqual(rest, { platform: process.platform, services: [], definitions: [] });
  assert.deepEqual(plan.waves.flat().sort(), Object.keys(plan.hosts).sort());
});
});
