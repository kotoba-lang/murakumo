// E4 acceptance check and benchmark for the engine's OpenAI-compatible server (docs/engine-serve.md, r-api-openai).
// A test client, not on the engine path: it starts the Amu-built kusanagi-serve, talks to it over loopback HTTP,
// and compares what it answers with (1) the engine's own plain greedy decode of the same prompt ids (the E2 gate
// program bench/kernels/qwen35-metal/qwen35_metal.kotoba.in, built by bin/amu) and (2) llama.cpp on the same GGUF
// (comparison engine only, engine-plan D4). Writes raw data, a summary and SHA-256 sums into --out.
//
//   node engine/tools/serve-check.mts --amu ../amu --model Qwen3.5-4B-Q4_K_M.gguf --out bench/results/DATE-e4-serve \
//     [--port 18434] [--llama-port 18435] [--llama-server llama-server] [--rounds 3] [--skip-llama]
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, readFileSync, writeFileSync, mkdtempSync, realpathSync, openSync, rmSync } from "node:fs";
import { tmpdir, cpus, totalmem, loadavg } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const PIN = "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4"; // unsloth/Qwen3.5-4B-GGUF @ e87f176
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const opt = (k: string, d?: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const amu = resolve(opt("amu") ?? fail("--amu"));
const model = resolve(opt("model") ?? fail("--model"));
const out = resolve(opt("out") ?? fail("--out"));
const port = Number(opt("port", "18434"));
const lport = Number(opt("llama-port", "18435"));
const llamaBin = opt("llama-server", "llama-server")!;
const rounds = Number(opt("rounds", "3"));
const skipLlama = argv.includes("--skip-llama");
for (const p of [port, lport]) if ([8788, 18230, 18236, 18237, 18497].includes(p)) fail(`port ${p} belongs to the live fleet`);
function fail(m: string): never { console.error(`serve-check: ${m}`); process.exit(2); }

mkdirSync(join(out, "raw"), { recursive: true });
const wk = realpathSync(mkdtempSync(join(tmpdir(), "e4-serve-")));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const raw: Record<string, unknown> = {};

// ---- the prompts: the E2 gate's chat prompt first, then a spread of text kinds -------------------------------
type Msg = { role: string; content: string };
const prompts: { name: string; messages: Msg[]; think: boolean; max: number; prompt?: string }[] = [
  { name: "gate-chat", think: false, max: 32, messages: [{ role: "user", content: "Explain how a bicycle stays upright while it is moving. Write a few short paragraphs for a curious teenager." }] },
  { name: "capital", think: false, max: 32, messages: [{ role: "user", content: "What is the capital of France? Answer in one word." }] },
  { name: "system-ja", think: false, max: 32, messages: [{ role: "system", content: "あなたは簡潔に答えるアシスタントです。" }, { role: "user", content: "日本の首都はどこですか？理由も一文で。" }] },
  { name: "code", think: false, max: 48, messages: [{ role: "user", content: "Write a Python function that returns the n-th Fibonacci number iteratively." }] },
  { name: "multi-turn", think: false, max: 32, messages: [{ role: "user", content: "My name is Aiko." }, { role: "assistant", content: "Nice to meet you, Aiko!" }, { role: "user", content: "What is my name?" }] },
  { name: "thinking", think: true, max: 48, messages: [{ role: "user", content: "Is 391 a prime number?" }] },
  // POST /v1/completions: the prompt as it is, no template
  { name: "completion", think: false, max: 24, messages: [], prompt: "The three primary colors of light are" },
];

// ---- our server --------------------------------------------------------------------------------------------
function compile(entry: string, outBin: string) {
  const r = spawnSync(join(amu, "bin/amu"), ["compile", entry, "--source-path", join(repo, "engine/src"), "--runtime-profile", "amu-program-metal", "-o", outBin], { encoding: "utf8" });
  if (r.status !== 0) fail(`amu compile ${entry}: ${r.stderr}${r.stdout}`);
}
async function waitFor(url: string, logPath: string, proc: ChildProcess, maxS: number) {
  for (let i = 0; i < maxS * 2; i++) {
    if (proc.exitCode !== null) fail(`server exited: ${readFileSync(logPath, "utf8")}`);
    try { const r = await fetch(url); if (r.ok) return; } catch { /* not yet */ }
    await sleep(500);
  }
  fail(`no answer from ${url}`);
}

const digestFile = join(wk, "model.sha256");
writeFileSync(digestFile, PIN);
const have = await new Promise<string>((ok, no) => { const h = createHash("sha256"); createReadStream(model).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))).on("error", no); });
if (have !== PIN) fail(`model digest ${have} is not the pinned ${PIN}`);

const srvBin = join(wk, "kusanagi-serve");
compile(join(repo, "engine/serve.kotoba"), srvBin);
const srvLog = join(out, "raw", "serve.stderr.txt");
const srv = spawn(srvBin, ["--model", model, "--digest", digestFile, "--port", String(port)], { stdio: ["ignore", "ignore", openSync(srvLog, "w")] });
const base = `http://127.0.0.1:${port}`;
await waitFor(`${base}/health`, srvLog, srv, 240);

// the process tree of the serving engine: the Amu-built binary alone
const tree = spawnSync("ps", ["-o", "pid,ppid,comm", "-p", String(srv.pid)], { encoding: "utf8" }).stdout;
const children = spawnSync("pgrep", ["-P", String(srv.pid)], { encoding: "utf8" }).stdout.trim();
const dylibs = spawnSync("otool", ["-L", srvBin], { encoding: "utf8" }).stdout;
raw.processTree = { ps: tree, children: children === "" ? [] : children.split("\n"), otoolL: dylibs };

async function sse(url: string, body: unknown) {
  const t0 = performance.now();
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const ct = r.headers.get("content-type");
  const dec = new TextDecoder();
  let buf = "", content = "", reasoning = "", first = -1, finish: string | null = null, usage: unknown = null, timings: unknown = null, done = false, chunks = 0;
  for await (const part of r.body as AsyncIterable<Uint8Array>) {
    buf += dec.decode(part, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const ev = buf.slice(0, i); buf = buf.slice(i + 2);
      if (!ev.startsWith("data: ")) continue;
      const d = ev.slice(6);
      if (d === "[DONE]") { done = true; continue; }
      const j = JSON.parse(d); chunks++;
      if (j.usage) usage = j.usage;
      if (j.timings) timings = j.timings;
      const ch = j.choices?.[0];
      if (!ch) continue;
      const delta = ch.delta ?? {};
      if (typeof ch.text === "string") delta.content = ch.text;
      const txt = (delta.content ?? "") + (delta.reasoning_content ?? "");
      if (txt.length > 0 && first < 0) first = performance.now() - t0;
      content += delta.content ?? ""; reasoning += delta.reasoning_content ?? "";
      if (ch.finish_reason) finish = ch.finish_reason;
    }
  }
  return { status: r.status, contentType: ct, content, reasoning, finish, usage, timings, done, chunks, clientTtftMs: first, clientTotalMs: performance.now() - t0 };
}
async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
}
// the ids our server logged for the first request numbered above after. The server writes this record after the
// reply, so wait until it is complete: the greedy line ends in a newline and holds as many ids as the logged
// completion-tokens.
async function reqLog(after: number) {
  const ids = (s: string, tag: string) => s.trim().slice(tag.length).trim().split(/\s+/).filter(Boolean).map(Number);
  for (let t = 0; t < 200; t++) {
    const lines = readFileSync(srvLog, "utf8").split("\n");
    const k = lines.findIndex((l) => { const m = /^serve-req (\d+) /.exec(l); return m !== null && Number(m[1]) > after; });
    if (k >= 0 && lines.length > k + 3) {
      const want = Number(/completion-tokens (\d+)/.exec(lines[k])![1]);
      const r = { line: lines[k], prompt: ids(lines[k + 1], "prompt-ids"), greedy: ids(lines[k + 2], "greedy") };
      if (r.greedy.length === want) return r;
    }
    await new Promise((res) => setTimeout(res, 50));
  }
  fail(`no complete log record after request ${after}`);
}
// the number of the latest request the server has started logging
function lastReqNo(): number {
  const m = [...readFileSync(srvLog, "utf8").matchAll(/^serve-req (\d+) /gm)];
  return m.length ? Number(m[m.length - 1][1]) : 0;
}

const reqBody = (p: (typeof prompts)[number], stream: boolean) => p.prompt !== undefined
  ? { model: "qwen3.5-4b", prompt: p.prompt, max_tokens: p.max, stream, stream_options: stream ? { include_usage: true } : undefined }
  : { model: "qwen3.5-4b", messages: p.messages, max_tokens: p.max, stream, stream_options: stream ? { include_usage: true } : undefined, chat_template_kwargs: { enable_thinking: p.think } };
const route = (p: (typeof prompts)[number]) => (p.prompt !== undefined ? "/v1/completions" : "/v1/chat/completions");

// ---- API: models, errors, then each prompt streamed and not streamed ------------------------------------------
const api: Record<string, unknown> = {};
api.models = await (await fetch(`${base}/v1/models`)).json();
api.model = await (await fetch(`${base}/v1/models/qwen3.5-4b`)).json();
api.errors = {
  badJson: await post(`${base}/v1/chat/completions`, "{"),
  wrongModel: await post(`${base}/v1/chat/completions`, { model: "nope", messages: [{ role: "user", content: "x" }] }),
  noMessages: await post(`${base}/v1/chat/completions`, { messages: [] }),
  tooLong: await post(`${base}/v1/chat/completions`, { messages: [{ role: "user", content: "word ".repeat(700) }] }),
  notFound: { status: (await fetch(`${base}/v1/nothing`)).status },
};
const cases: any[] = [];
for (const p of prompts) {
  const b0 = lastReqNo();
  const s = await sse(`${base}${route(p)}`, reqBody(p, true));
  const ls = await reqLog(b0);
  const b1 = Number(/^serve-req (\d+)/.exec(ls.line)![1]);
  const n = await post(`${base}${route(p)}`, reqBody(p, false));
  const ln = await reqLog(b1);
  cases.push({ name: p.name, kind: p.prompt !== undefined ? "completion" : "chat", prompt: p.prompt, think: p.think, maxTokens: p.max, messages: p.messages, stream: s, nonStream: n, serverLog: { stream: ls, nonStream: ln } });
}
raw.api = api; raw.cases = cases;

// ---- benchmark: streamed requests in rounds (the gate prompt, 128 tokens, no thinking) ------------------------
const bench: any = { engine: [], llama: [] };
const bp = { ...prompts[0], max: 128 };
for (let r = 0; r < rounds; r++) {
  const b = lastReqNo();
  const s = await sse(`${base}/v1/chat/completions`, reqBody(bp, true));
  bench.engine.push({ round: r + 1, loadavg: loadavg(), clientTtftMs: s.clientTtftMs, clientTotalMs: s.clientTotalMs, timings: s.timings, usage: s.usage, finish: s.finish, serverLog: (await reqLog(b)).line });
}
srv.kill("SIGTERM");
await sleep(1500);

// ---- the engine's own greedy oracle: the E2 gate program, same prompt ids, plain decode -----------------------
const tpl = readFileSync(join(repo, "bench/kernels/qwen35-metal/qwen35_metal.kotoba.in"), "utf8");
for (const c of cases) {
  const ids: number[] = c.serverLog.stream.prompt;
  const steps = c.serverLog.stream.greedy.length;
  const src = tpl.replaceAll("@PATH@", model).replaceAll("@EXPECT@", digestFile).replaceAll("@IDS@", ids.join(" ")).replaceAll("@STEPS@", String(steps)).replaceAll("@LAYERS@", "32").replaceAll("@MTP@", "").replaceAll("@MEXPECT@", "").replaceAll("@BLOCK@", "16");
  const e = join(wk, `oracle-${c.name}.kotoba`); writeFileSync(e, src);
  const bin = join(wk, `oracle-${c.name}`); compile(e, bin);
  const r = spawnSync(bin, [], { encoding: "utf8", maxBuffer: 1 << 24 });
  const g = (r.stderr.split("\n").find((l) => l.startsWith("greedy")) ?? "").slice(6).trim().split(/\s+/).filter(Boolean).map(Number);
  c.oracle = { greedy: g, stderr: r.stderr };
}

// ---- llama.cpp on the same GGUF (comparison only) -------------------------------------------------------------
if (!skipLlama) {
  const llog = join(out, "raw", "llama-server.stderr.txt");
  const ll = spawn(llamaBin, ["-m", model, "--host", "127.0.0.1", "--port", String(lport), "-ngl", "99", "-c", "4096", "--jinja", "-np", "1", "--no-webui"], { stdio: ["ignore", "ignore", openSync(llog, "w")] });
  const lb = `http://127.0.0.1:${lport}`;
  await waitFor(`${lb}/health`, llog, ll, 240);
  const ver = spawnSync(llamaBin, ["--version"], { encoding: "utf8" });
  raw.llamaVersion = (ver.stdout + ver.stderr).trim();
  for (const c of cases) {
    const text = c.kind === "completion" ? c.prompt : (await post(`${lb}/apply-template`, { messages: c.messages, chat_template_kwargs: { enable_thinking: c.think } })).json.prompt;
    const tk = await post(`${lb}/tokenize`, { content: text, add_special: false, parse_special: true });
    const n = c.serverLog.stream.greedy.length;
    const comp = await post(`${lb}/completion`, { prompt: c.serverLog.stream.prompt, n_predict: n, temperature: 0, top_k: 1, samplers: ["top_k"], return_tokens: true, cache_prompt: false });
    c.llama = { prompt: tk.json.tokens, tokens: comp.json.tokens, text: comp.json.content };
  }
  for (let r = 0; r < rounds; r++) {
    const s = await sse(`${lb}/v1/chat/completions`, { messages: bp.messages, max_tokens: bp.max, stream: true, temperature: 0, top_k: 1, chat_template_kwargs: { enable_thinking: false }, stream_options: { include_usage: true } });
    bench.llama.push({ round: r + 1, loadavg: loadavg(), clientTtftMs: s.clientTtftMs, clientTotalMs: s.clientTotalMs, timings: s.timings, usage: s.usage, finish: s.finish });
  }
  ll.kill("SIGTERM");
}
raw.bench = bench;
raw.host = { cpu: cpus()[0]?.model, cpus: cpus().length, memBytes: totalmem(), node: process.version, date: new Date().toISOString() };

// ---- verdicts ---------------------------------------------------------------------------------------------------
const eq = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const prefix = (a: number[], b: number[]) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
const rows = cases.map((c) => {
  const s = c.serverLog.stream, n = c.serverLog.nonStream;
  const msg = c.kind === "completion" ? { content: c.nonStream.json.choices[0].text, reasoning_content: "" } : c.nonStream.json.choices[0].message;
  return {
    name: c.name,
    route: c.kind === "completion" ? "/v1/completions" : "/v1/chat/completions",
    promptTokens: s.prompt.length,
    completionTokens: s.greedy.length,
    finish: c.stream.finish,
    streamEqualsNonStream: eq(s.greedy, n.greedy) && c.stream.content === msg.content && c.stream.reasoning === msg.reasoning_content,
    streamDone: c.stream.done && c.stream.contentType === "text/event-stream",
    equalsEngineOracle: eq(s.greedy, c.oracle.greedy),
    promptIdsEqualLlama: c.llama ? eq(s.prompt, c.llama.prompt) : null,
    tokensEqualLlamaPrefix: c.llama ? `${prefix(s.greedy, c.llama.tokens)}/${s.greedy.length}` : null,
  };
});
const summary = {
  rows,
  allOracle: rows.every((r) => r.equalsEngineOracle),
  allStream: rows.every((r) => r.streamEqualsNonStream && r.streamDone),
  allPromptIdsLlama: rows.every((r) => r.promptIdsEqualLlama !== false),
  processTreeChildren: (raw.processTree as any).children.length,
  bench: {
    engine: bench.engine.map((b: any) => ({ ttftMs: b.clientTtftMs, decodeTokS: b.timings ? (b.timings.predicted_n / (b.timings.predicted_ms / 1000)) : null, promptMs: b.timings?.prompt_ms })),
    llama: bench.llama.map((b: any) => ({ ttftMs: b.clientTtftMs, decodeTokS: b.timings?.predicted_per_second ?? null, promptMs: b.timings?.prompt_ms })),
  },
};
writeFileSync(join(out, "raw", "results.json"), JSON.stringify(raw, null, 2) + "\n");
writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
const files = ["raw/results.json", "raw/serve.stderr.txt", ...(skipLlama ? [] : ["raw/llama-server.stderr.txt"]), "summary.json"];
writeFileSync(join(out, "SHA256SUMS"), files.map((f) => `${sha(readFileSync(join(out, f)))}  ${f}`).join("\n") + "\n");
rmSync(wk, { recursive: true, force: true });
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.allOracle && summary.allStream && summary.allPromptIdsLlama ? 0 : 1);
