// AWAI-4154: with "private-job-ids?" the id a node keeps for a job is known to the gateway and the
// node only. Without it, callers keep choosing and seeing job ids.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";

const root = resolve(import.meta.dirname, "..");
const fromSource = process.env.MURAKUMO_TEST_SOURCE === "1";
const HEADER = "x-murakumo-job-id";
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A gateway in front of a stand-in node that records the job ids it is given. */
async function gateway(t: TestContext, extra: Record<string, unknown>) {
  const dir = await mkdtemp(join(tmpdir(), "murakumo-private-ids-"));
  const seen: string[] = [];
  let answer: "ok" | "lost" | "unclear" = "ok";
  const node = createServer((req, res) => {
    if (req.url === "/health") {
      return void res.end(JSON.stringify({
        node: "n0", lanes: { text: { kind: "text", model: "mishima", context: 32768, ready: true, busy: false } },
      }));
    }
    seen.push(String(req.headers[HEADER]));
    req.resume();
    req.on("end", () => {
      if (answer === "lost") return void res.destroy();
      if (answer === "unclear") return void res.writeHead(503).end("{}");
      // A node may repeat the id; the gateway decides what the caller sees.
      res.writeHead(200, { "content-type": "application/json", [HEADER]: seen.at(-1) }).end('{"choices":[]}');
    });
  });
  node.listen(0, "127.0.0.1");
  await once(node, "listening");
  const free = createServer().listen(0, "127.0.0.1");
  await once(free, "listening");
  const port = (free.address() as AddressInfo).port;
  await new Promise((done) => free.close(done));
  const token = randomBytes(32).toString("hex");
  await writeFile(join(dir, "token"), token, { mode: 0o600 });
  const config = join(dir, "config.json");
  await writeFile(config, JSON.stringify({
    node: "g0", port, "token-file": join(dir, "token"), "probe-interval-ms": 50,
    peers: [{ node: "n0", url: `http://127.0.0.1:${(node.address() as AddressInfo).port}` }], ...extra,
  }));
  const child = spawn(fromSource ? "kbb" : process.execPath, fromSource
    ? ["--backend", "sci", "--classpath", join(root, "src"), join(root, "scripts/fleet-gateway.cljk"), "serve", "--config", config]
    : [join(root, "release/node.mjs"), "gateway", "serve", "--config", config], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(child, "close");
  let output = "";
  child.stderr.on("data", (part) => { output += part; });
  child.stdout.on("data", (part) => { output += part; });
  t.after(async () => {
    child.kill("SIGKILL");
    node.closeAllConnections();
    node.close();
    await rm(dir, { recursive: true, force: true });
  });
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const url = `http://127.0.0.1:${port}`;
  const health = async () => (await fetch(`${url}/health`, { headers })).json();
  for (let i = 0; i < 300 && child.exitCode === null; i++) {
    if (await health().then((h) => h.peers.n0 !== undefined, () => false)) break;
    await sleep(50);
  }
  const ask = (more: Record<string, string> = {}) => fetch(`${url}/v1/chat/completions`, {
    method: "POST", headers: { ...headers, ...more },
    body: JSON.stringify({ model: "mishima", max_tokens: 16, messages: [{ role: "user", content: "hello" }] }),
  });
  return { ask, seen, health, closed, output: () => output, node: (next: typeof answer) => { answer = next; } };
}

test("a private id reaches the node and nobody else", async (t) => {
  const g = await gateway(t, { "private-job-ids?": true });
  assert.equal((await g.health())["private-job-ids"], true);
  for (const [state, status] of [["ok", 200], ["ok", 200], ["unclear", 502], ["lost", 502]] as const) {
    g.node(state);
    const response = await g.ask();
    const body = await response.text();
    assert.equal(response.status, status, body);
    const id = g.seen.at(-1)!;
    assert.match(id, /^n0_text_[a-f0-9]{32}$/);
    const visible = JSON.stringify([...response.headers]) + body;
    assert.ok(!visible.includes(id.split("_")[2]) && !visible.includes(HEADER) && !visible.includes("job-id"), visible);
  }
  assert.equal(new Set(g.seen).size, 4);
});

test("a caller's own id is refused before anything runs", async (t) => {
  const g = await gateway(t, { "private-job-ids?": true });
  for (const id of [`n0_text_${"a".repeat(32)}`, "order-1234", ""]) {
    const response = await g.ask({ [HEADER]: id });
    assert.equal(response.status, 400);
    await response.text();
  }
  assert.deepEqual(g.seen, []);
});

test("without the setting callers still see and choose ids", async (t) => {
  const g = await gateway(t, {});
  assert.equal((await g.health())["private-job-ids"], false);
  const first = await g.ask();
  assert.equal(first.headers.get(HEADER), g.seen[0]);
  const again = await g.ask({ [HEADER]: g.seen[0] });
  assert.equal(again.status, 200);
  assert.equal(g.seen[1], g.seen[0]);
  g.node("lost");
  assert.equal((await (await g.ask()).json())["job-id"], g.seen[2]);
});

test("a setting that is not true or false stops the start", async (t) => {
  const g = await gateway(t, { "private-job-ids?": "yes" });
  assert.notEqual(await Promise.race([g.closed, sleep(15_000)]), undefined, "the gateway keeps running");
  assert.match(g.output(), /private-job-ids\? must be true or false/);
});
