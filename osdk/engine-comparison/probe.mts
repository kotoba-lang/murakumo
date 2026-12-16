/**
 * Read-only live probe of the Murakumo OpenAI-compatible gateway.
 *
 * Sends a few short, fixed, PII-free prompts one after another and records the
 * time to the first streamed token, the decode rate after it and the pool load
 * the gateway reported before each request. It refuses to run when the pool
 * has fewer than two free request slots, so it never takes the fleet's last
 * slot, and it never sends or stores credentials.
 *
 *   node osdk/engine-comparison/probe.mts --out bench/results/<run>/raw [--runs 3] [--max-tokens 192]
 *
 * Writes one JSON file per request plus `health-*.json`; `sha256sums.mts` style
 * digests are computed by `cli.mts record` from those files.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const base = arg("--base", "http://127.0.0.1:18236").replace(/\/+$/, "");
const out = arg("--out", "");
const runs = Number(arg("--runs", "3"));
const maxTokens = Number(arg("--max-tokens", "192"));
const minFree = 2;

if (!out) throw new Error("--out <dir> is required");
const url = new URL(base);
if (!["127.0.0.1", "localhost", "::1"].includes(url.hostname)) {
  throw new Error("probe only targets the loopback gateway");
}
if (url.port === "8788") throw new Error("port 8788 is out of scope");
mkdirSync(out, { recursive: true });

const PROMPT =
  "List the planets of the solar system in order from the Sun, one per line, each with one short fact.";

interface Pool { max_concurrent: number; in_flight: number; queued: number }

async function health(i: number): Promise<Pool> {
  const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(10_000) });
  const body = (await res.json()) as { pool?: Pool; model?: string; version?: string };
  const pool = body.pool ?? { max_concurrent: 0, in_flight: 0, queued: 0 };
  writeFileSync(
    join(out, `health-${i}.json`),
    `${JSON.stringify({ observedAt: new Date().toISOString(), model: body.model, gatewayVersion: body.version, pool }, null, 2)}\n`,
  );
  return pool;
}

async function one(i: number): Promise<void> {
  const pool = await health(i);
  const free = pool.max_concurrent - pool.in_flight;
  if (free < minFree || pool.queued > 0) {
    throw new Error(`refusing: free=${free} queued=${pool.queued}; the fleet keeps its headroom`);
  }
  const t0 = performance.now();
  const res = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "qwen4-35b-a3b",
      messages: [{ role: "user", content: PROMPT }],
      max_tokens: maxTokens,
      temperature: 0,
      reasoning_effort: "none",
      stream: true,
      stream_options: { include_usage: true },
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const node = res.headers.get("x-murakumo-node");
  let firstAt = 0;
  let lastAt = 0;
  let chunks = 0;
  let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
  const hash = createHash("sha256");
  const decoder = new TextDecoder();
  let buf = "";
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(part, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      const msg = JSON.parse(data) as {
        choices?: { delta?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      if (msg.usage) usage = msg.usage;
      const text = msg.choices?.[0]?.delta?.content;
      if (text) {
        const now = performance.now();
        if (!firstAt) firstAt = now;
        lastAt = now;
        chunks += 1;
        hash.update(text);
      }
    }
  }
  const completion = usage?.completion_tokens ?? chunks;
  const decodeSeconds = (lastAt - firstAt) / 1000;
  const record = {
    schema: "murakumo.engine-comparison.probe.v1",
    run: i,
    observedAt: new Date().toISOString(),
    endpoint: `${base}/v1/chat/completions`,
    servedBy: node,
    model: "qwen4-35b-a3b",
    promptTokens: usage?.prompt_tokens ?? null,
    completionTokens: completion,
    contentChunks: chunks,
    ttftMs: Math.round(firstAt - t0),
    decodeSeconds: Number(decodeSeconds.toFixed(3)),
    decodeTokPerSec: decodeSeconds > 0 ? Number(((completion - 1) / decodeSeconds).toFixed(1)) : null,
    outputSha256: hash.digest("hex"),
    poolBefore: pool,
  };
  writeFileSync(join(out, `request-${i}.json`), `${JSON.stringify(record, null, 2)}\n`);
  console.log(JSON.stringify({ run: i, ttftMs: record.ttftMs, decodeTokPerSec: record.decodeTokPerSec, completion, node }));
}

for (let i = 1; i <= runs; i += 1) await one(i);
