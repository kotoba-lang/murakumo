// AWAI-4154: with replay-ledger-mode "ephemeral-memory" the resident keeps job ids in memory for a
// short time, writes no record of a request, and still refuses to run a repeated id.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";

const root = resolve(import.meta.dirname, "..");
const fromSource = process.env.MURAKUMO_TEST_SOURCE === "1";
const PROMPT = "a private question 7f3a";
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function setup(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "murakumo-memory-ledger-"));
  const children: ChildProcess[] = [];
  let calls = 0;
  const backend = createServer((req, res) => {
    if (req.method === "GET") return void res.end(JSON.stringify([{ is_processing: false }])); // /slots
    let data = "";
    req.on("data", (part) => { data += part; });
    req.on("end", () => {
      const content = data ? JSON.parse(data).messages?.[0]?.content : "";
      if (typeof content === "string" && content.startsWith("2+3")) return res.end(JSON.stringify({ choices: [{ message: { content: "5" } }] }));
      calls += 1;
      if (content === "slow") return void setTimeout(() => res.end("{}"), 1800);
      res.end(JSON.stringify({ choices: [{ message: { content: "answer" } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }));
    });
  });
  backend.listen(0, "127.0.0.1");
  await once(backend, "listening");
  t.after(async () => {
    for (const child of children) child.kill("SIGKILL");
    backend.closeAllConnections();
    backend.close();
    await rm(dir, { recursive: true, force: true });
  });
  const token = randomBytes(32).toString("hex");
  await writeFile(join(dir, "token"), token, { mode: 0o600 });
  const stateFile = join(dir, "receipts.json");

  async function start(extra: Record<string, unknown>) {
    const free = createServer().listen(0, "127.0.0.1");
    await once(free, "listening");
    const port = (free.address() as AddressInfo).port;
    await new Promise((done) => free.close(done));
    const config = join(dir, `config-${port}.json`);
    await writeFile(config, JSON.stringify({
      node: "n0", bind: "127.0.0.1", port, "token-file": join(dir, "token"), "state-file": stateFile, "probe-interval-ms": 100,
      lanes: { text: { kind: "text", model: "mishima", context: 32768, group: "gpu", backend: `http://127.0.0.1:${(backend.address() as AddressInfo).port}`, path: "/v1/chat/completions" } },
      ...extra,
    }));
    const args = fromSource
      ? ["--backend", "sci", "--classpath", join(root, "src"), join(root, "scripts/resident.cljk"), "serve", "--config", config]
      : [join(root, "release/node.mjs"), "resident", "serve", "--config", config];
    const child = spawn(fromSource ? "kbb" : process.execPath, args, { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
    children.push(child);
    // "close" comes after the last output, "exit" may come before it
    const closed = once(child, "close");
    let output = "";
    // kbb prints the reason on stderr, the packaged CLI on stdout.
    child.stderr!.on("data", (part) => { output += part; });
    child.stdout!.on("data", (part) => { output += part; });
    const url = `http://127.0.0.1:${port}`;
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const health = async () => (await fetch(`${url}/health`, { headers })).json();
    const run = (id: string, content = PROMPT) => fetch(`${url}/execute/text`, {
      method: "POST", headers: { ...headers, "x-murakumo-job-id": id },
      body: JSON.stringify({ model: "mishima", max_tokens: 16, messages: [{ role: "user", content }] }),
    });
    for (let i = 0; i < 200 && child.exitCode === null; i++) {
      if (await health().then((h) => h.lanes.text.ready, () => false)) return { child, closed, health, run, output: () => output };
      await sleep(50);
    }
    return { child, closed, health, run, output: () => output };
  }
  return { dir, stateFile, start, calls: () => calls };
}

const MEMORY = { "replay-ledger-mode": "ephemeral-memory", "poi-receipts?": false };

test("a repeated id does not run again, and nothing about the request reaches the disk", async (t) => {
  const s = await setup(t);
  const node = await s.start(MEMORY);
  assert.equal((await node.health())["replay-ledger"], "ephemeral-memory", node.output());
  const first = await node.run("n0_text_aaaaaaaa");
  assert.equal(first.status, 200);
  await first.text();
  assert.equal((await node.run("n0_text_aaaaaaaa")).status, 409);
  // No hash is kept, so a different request under the same id gets the same answer.
  assert.equal((await node.run("n0_text_aaaaaaaa", "something else")).status, 409);
  assert.equal(s.calls(), 1);
  assert.equal(existsSync(s.stateFile), false);
  for (const name of await readdir(s.dir)) {
    const text = await readFile(join(s.dir, name), "utf8");
    assert.ok(!text.includes("n0_text_aaaaaaaa") && !text.includes(PROMPT), name);
    assert.ok(!/poi-receipts|\.tmp$/.test(name), name);
  }
});

test("an id is forgotten after its time, but not while the job still runs", async (t) => {
  const s = await setup(t);
  const node = await s.start({ ...MEMORY, "replay-ttl-ms": 1000 });
  await (await node.run("n0_text_bbbbbbbb")).text();
  assert.equal((await node.run("n0_text_bbbbbbbb")).status, 409);
  await sleep(1300);
  assert.equal((await node.run("n0_text_bbbbbbbb")).status, 200);
  const slow = node.run("n0_text_cccccccc", "slow");
  await sleep(1400);
  assert.equal((await node.run("n0_text_cccccccc", "slow")).status, 409);
  assert.equal((await slow).status, 200);
  assert.equal(s.calls(), 3);
});

test("a full memory refuses new work, and room returns when ids are forgotten", async (t) => {
  const s = await setup(t);
  const node = await s.start({ ...MEMORY, "replay-ttl-ms": 6000, "replay-max-entries": 1 });
  await (await node.run("n0_text_dddddddd")).text();
  // Well inside the id's lifetime, also on a busy machine.
  assert.equal((await node.run("n0_text_eeeeeeee")).status, 507);
  await sleep(6300);
  assert.equal((await node.run("n0_text_eeeeeeee")).status, 200);
});

test("it does not start with usage receipts, a wrong setting, or records of an earlier run", async (t) => {
  const s = await setup(t);
  const refused = async (extra: Record<string, unknown>, reason: RegExp) => {
    const node = await s.start(extra);
    await Promise.race([node.closed, sleep(5000)]);
    assert.notEqual(node.child.exitCode ?? 0, 0, JSON.stringify(extra));
    assert.match(node.output(), reason);
  };
  await Promise.all([
    refused({ "replay-ledger-mode": "ephemeral-memory" }, /poi-receipts\? false/),
    refused({ ...MEMORY, "replay-ledger-mode": "memory" }, /must be durable or ephemeral-memory/),
    refused({ ...MEMORY, "replay-ttl-ms": 0 }, /replay-ttl-ms must be/),
    refused({ ...MEMORY, "replay-max-entries": 0 }, /replay-max-entries must be/),
    refused({ "replay-ttl-ms": 5000 }, /need replay-ledger-mode/),
  ]);
  for (const name of ["receipts.json", "receipts.json.poi-receipts.jsonl", "receipts.json.1.tmp"]) {
    await writeFile(join(s.dir, name), '{"jobs":{}}');
    await refused(MEMORY, /records of an earlier durable run/);
    assert.equal(await readFile(join(s.dir, name), "utf8"), '{"jobs":{}}', "the old record is left alone");
    await rm(join(s.dir, name));
  }
});

test("without the setting the ledger stays on disk as before", async (t) => {
  const s = await setup(t);
  const node = await s.start({});
  assert.equal((await node.health())["replay-ledger"], "durable");
  await (await node.run("n0_text_ffffffff")).text();
  assert.equal((await node.run("n0_text_ffffffff")).status, 409);
  assert.equal((await node.run("n0_text_ffffffff", "something else")).status, 422);
  assert.ok(JSON.parse(await readFile(s.stateFile, "utf8")).jobs.n0_text_ffffffff.digest);
});
