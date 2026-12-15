import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildLlamaServerArgs,
  evaluate7735hsPreflight,
  isValidNodeId,
  load7735hsProfile,
} from "./node-7735hs.mts";
import {
  evaluateKekkaiGate,
  parseKekkaiGateContent,
  parseKekkaiTailnetEdn,
  verifySignedNetmapV2Envelope,
} from "./kekkai-gate.mts";
import {
  computePrefixAffinityKey,
  createFleetRouter,
  defaultHealthPathForEngine,
  loadFleetTopologyFile,
  validatePeerConfig,
  type BackendPeerConfig,
} from "./router.mts";
import { buildRouterOptionsFromServiceCli, startRouterService } from "./router-service.mts";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "../..");
const EXAMPLE_FLEET_PATH = resolve(REPO_ROOT, "deploy/fleet-router/fleet-mixed-example.json");
const PROFILE_7735HS_PATH = resolve(REPO_ROOT, "deploy/profiles/7735hs-node-profile.json");

interface MockBackend {
  url: string;
  server: Server;
  healthCalls: string[];
  requestCalls: Array<{ path: string; body: Record<string, unknown> }>;
  setHealthy(healthy: boolean): void;
  close(): Promise<void>;
}

async function startMockBackend(opts: {
  node: string;
  healthPath: string;
  healthBody: () => { status: number; body: unknown };
  onInference?: (
    path: string,
    body: Record<string, unknown>,
    req: IncomingMessage,
    res: ServerResponse,
  ) => void | Promise<void>;
}): Promise<MockBackend> {
  let healthy = true;
  const healthCalls: string[] = [];
  const requestCalls: Array<{ path: string; body: Record<string, unknown> }> = [];

  const server = createServer((req, res) => {
    void (async () => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (req.method === "GET" && pathname === opts.healthPath) {
        healthCalls.push(pathname);
        if (!healthy) {
          res.writeHead(503, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: false, status: "error" }));
          return;
        }
        const h = opts.healthBody();
        res.writeHead(h.status, { "content-type": "application/json" });
        res.end(typeof h.body === "string" ? h.body : JSON.stringify(h.body));
        return;
      }

      if (req.method === "POST" && (pathname === "/v1/chat/completions" || pathname === "/v1/responses")) {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
        requestCalls.push({ path: pathname, body: parsed });
        if (opts.onInference) {
          await opts.onInference(pathname, parsed, req, res);
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: `resp-${opts.node}-${requestCalls.length}`,
            model: parsed.model,
            served_by: opts.node,
            endpoint: pathname,
            choices: [{ index: 0, message: { role: "assistant", content: `ok from ${opts.node}` } }],
          }),
        );
        return;
      }

      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found", pathname }));
    })();
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });
  const addr = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${addr.port}`,
    server,
    healthCalls,
    requestCalls,
    setHealthy(val: boolean) {
      healthy = val;
    },
    close() {
      server.closeAllConnections?.();
      return new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
      });
    },
  };
}

describe("node ID and topology config validation", () => {
  it("accepts digit-prefixed and alpha-prefixed node IDs and rejects invalid IDs", () => {
    for (const valid of ["7735hs-609d34", "7735hs-mq-220", "dan", "benjamin", "0", "a-1-2-3"]) {
      assert.equal(isValidNodeId(valid), true, `expected valid node ID: ${valid}`);
    }
    for (const invalid of ["", "-leading-dash", "UpperCase", "has_underscore", "has.dot", "a".repeat(32)]) {
      assert.equal(isValidNodeId(invalid), false, `expected invalid node ID: ${invalid}`);
    }
  });

  it("loads deploy/fleet-router/fleet-mixed-example.json with Mac mini + 7735HS Awai OS + 7735HS Linux peers and zero secrets", () => {
    const topo = loadFleetTopologyFile(EXAMPLE_FLEET_PATH);
    assert.equal(topo.schemaVersion, 1);
    const hwClasses = new Set(topo.peers.map((p) => p.hardwareClass));
    assert.equal(hwClasses.has("mac-mini-m4"), true);
    assert.equal(hwClasses.has("pc-7735hs-awai-os"), true);
    assert.equal(hwClasses.has("pc-7735hs-linux"), true);

    const nodes = new Set(topo.peers.map((p) => p.node));
    assert.equal(nodes.has("dan"), true);
    assert.equal(nodes.has("benjamin"), true);
    assert.equal(nodes.has("7735hs-609d34"), true);
    assert.equal(nodes.has("7735hs-mq-220"), true);

    assert.equal(defaultHealthPathForEngine("splash"), "/ready");
    assert.equal(defaultHealthPathForEngine("llama-server"), "/health");
    assert.equal(defaultHealthPathForEngine("ollama"), "/api/tags");
  });

  it("rejects topology JSON containing embedded secrets (ADR-0093)", () => {
    const dir = mkdtempSync(join(tmpdir(), "murakumo-fleet-test-"));
    try {
      const badPath = join(dir, "bad.json");
      writeFileSync(
        badPath,
        JSON.stringify({
          schemaVersion: 1,
          authToken: "must-not-live-in-json",
          peers: [
            {
              node: "7735hs-609d34",
              baseUrl: "http://127.0.0.1:8097",
              hardwareClass: "pc-7735hs-awai-os",
              engine: "llama-server",
              transport: "adb-forward-tunnel",
              models: ["qwen4-35b-a3b"],
              tier: "agent-batch",
              maxContext: 32768,
              enabled: true,
            },
          ],
        }),
      );
      assert.throws(() => loadFleetTopologyFile(badPath), /secrets must not be stored/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("validates router-service.mts --validate-only CLI against fleet-mixed-example.json", async () => {
    const { router, exitCode } = await startRouterService(["--config", EXAMPLE_FLEET_PATH, "--validate-only"], {});
    assert.equal(router, null);
    assert.equal(exitCode, 0);
  });

  it("rejects invalid peer config node IDs and non-leading-slash healthPath", () => {
    assert.throws(
      () =>
        validatePeerConfig({
          node: "Bad_Node",
          baseUrl: "http://127.0.0.1:8097",
          hardwareClass: "pc-7735hs-linux",
          engine: "llama-server",
          transport: "local",
          models: ["qwen4-35b-a3b"],
          tier: "agent-batch",
          maxContext: 32768,
          enabled: true,
        }),
      /Invalid node ID/,
    );
    assert.throws(
      () =>
        validatePeerConfig({
          node: "7735hs-609d34",
          baseUrl: "http://127.0.0.1:8097",
          hardwareClass: "pc-7735hs-linux",
          engine: "llama-server",
          transport: "local",
          healthPath: "health",
          models: ["qwen4-35b-a3b"],
          tier: "agent-batch",
          maxContext: 32768,
          enabled: true,
        }),
      /healthPath must start with/,
    );
  });
});

describe("heterogeneous fleet router integration", () => {
  it("probes /ready, /health, /api/tags, and /v1/models and serves backward-compatible GET /health", async () => {
    const token = "test-fleet-origin-token-0123456789abcdef";
    const tokenSha256 = createHash("sha256").update(token, "utf8").digest("hex");

    const macMini = await startMockBackend({
      node: "benjamin",
      healthPath: "/ready",
      healthBody: () => ({ status: 200, body: { ok: true, ready: true } }),
    });
    const pcAwai = await startMockBackend({
      node: "7735hs-609d34",
      healthPath: "/health",
      healthBody: () => ({ status: 200, body: { status: "ok" } }),
    });
    const pcLinuxOllamaTags = await startMockBackend({
      node: "7735hs-mq-220",
      healthPath: "/api/tags",
      healthBody: () => ({ status: 200, body: { models: [{ name: "qwen3-coder-14b-q4-k-m" }] } }),
    });
    const pcLinuxOllamaModels = await startMockBackend({
      node: "7735hs-k16",
      healthPath: "/v1/models",
      healthBody: () => ({ status: 200, body: { data: [{ id: "qwen3.5-9b-q4-k-m" }] } }),
    });

    const peers: BackendPeerConfig[] = [
      {
        node: "benjamin",
        baseUrl: macMini.url,
        hardwareClass: "mac-mini-m4",
        engine: "splash",
        transport: "ssh-tunnel",
        models: ["qwen4-35b-a3b"],
        tier: "interactive",
        maxContext: 65536,
        enabled: true,
      },
      {
        node: "7735hs-609d34",
        baseUrl: pcAwai.url,
        hardwareClass: "pc-7735hs-awai-os",
        engine: "llama-server",
        transport: "adb-forward-tunnel",
        models: ["qwen4-35b-a3b", "qwen3.8-27b-iq3-xxs"],
        tier: "agent-batch",
        maxContext: 32768,
        enabled: true,
      },
      {
        node: "7735hs-mq-220",
        baseUrl: pcLinuxOllamaTags.url,
        hardwareClass: "pc-7735hs-linux",
        engine: "ollama",
        transport: "direct-lan-http",
        models: ["qwen3-coder-14b-q4-k-m"],
        tier: "agent-batch",
        maxContext: 32768,
        enabled: true,
      },
      {
        node: "7735hs-k16",
        baseUrl: pcLinuxOllamaModels.url,
        hardwareClass: "pc-7735hs-linux",
        engine: "ollama",
        transport: "kekkai-http",
        healthPath: "/v1/models",
        models: ["qwen3.5-9b-q4-k-m"],
        tier: "agent-batch",
        maxContext: 32768,
        enabled: true,
      },
    ];

    const router = createFleetRouter({
      authTokenSha256: tokenSha256,
      peers,
      autoProbe: false,
    });

    try {
      const { url } = await router.start();

      assert.deepEqual(macMini.healthCalls, ["/ready"]);
      assert.deepEqual(pcAwai.healthCalls, ["/health"]);
      assert.deepEqual(pcLinuxOllamaTags.healthCalls, ["/api/tags"]);
      assert.deepEqual(pcLinuxOllamaModels.healthCalls, ["/v1/models"]);

      // Fail-closed 401 checks
      const noAuth = await fetch(`${url}/health`);
      assert.equal(noAuth.status, 401);
      const wrongAuth = await fetch(`${url}/health`, {
        headers: { authorization: "Bearer wrong-token-value" },
      });
      assert.equal(wrongAuth.status, 401);
      const basicAuth = await fetch(`${url}/health`, {
        headers: { authorization: `Basic ${Buffer.from(token).toString("base64")}` },
      });
      assert.equal(basicAuth.status, 401);

      // Valid GET /health backward-compatibility shape
      const healthResp = await fetch(`${url}/health`, {
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(healthResp.status, 200);
      const health = (await healthResp.json()) as {
        admission: string;
        peers: Record<
          string,
          {
            at: number;
            hardwareClass: string;
            engine: string;
            lanes: Record<string, { model: string; kind: string; ready: boolean; busy: boolean; context: number }>;
          }
        >;
      };

      assert.equal(health.admission, "node-owned");
      assert.equal(health.peers.benjamin?.hardwareClass, "mac-mini-m4");
      assert.equal(health.peers.benjamin?.engine, "splash");
      assert.equal(health.peers.benjamin?.lanes.text?.model, "qwen4-35b-a3b");
      assert.equal(health.peers.benjamin?.lanes.text?.ready, true);
      assert.equal(health.peers.benjamin?.lanes.text?.busy, false);
      assert.equal(health.peers.benjamin?.lanes.text?.context, 65536);
      assert.ok(Number.isFinite(health.peers.benjamin?.at) && health.peers.benjamin!.at > 0);

      assert.equal(health.peers["7735hs-609d34"]?.hardwareClass, "pc-7735hs-awai-os");
      assert.equal(health.peers["7735hs-609d34"]?.engine, "llama-server");
      assert.equal(
        health.peers["7735hs-609d34"]?.lanes["text:qwen4-35b-a3b"]?.ready,
        true,
      );
      assert.equal(
        health.peers["7735hs-609d34"]?.lanes["text:qwen3.8-27b-iq3-xxs"]?.ready,
        true,
      );

      assert.equal(health.peers["7735hs-mq-220"]?.hardwareClass, "pc-7735hs-linux");
      assert.equal(health.peers["7735hs-mq-220"]?.engine, "ollama");
      assert.equal(health.peers["7735hs-k16"]?.lanes.text?.model, "qwen3.5-9b-q4-k-m");

      // Mixed routing across /v1/chat/completions and /v1/responses + response headers
      const r1 = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: "qwen4-35b-a3b",
          messages: [{ role: "user", content: "ping 1" }],
        }),
      });
      assert.equal(r1.status, 200);
      assert.equal(r1.headers.get("x-murakumo-node"), "benjamin");
      assert.equal(r1.headers.get("x-murakumo-hardware-class"), "mac-mini-m4");

      const r2 = await fetch(`${url}/v1/responses`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: "qwen4-35b-a3b",
          input: "ping 2",
        }),
      });
      assert.equal(r2.status, 200);
      assert.equal(r2.headers.get("x-murakumo-node"), "7735hs-609d34");
      assert.equal(r2.headers.get("x-murakumo-hardware-class"), "pc-7735hs-awai-os");
      const r2Json = (await r2.json()) as { endpoint: string; served_by: string };
      assert.equal(r2Json.endpoint, "/v1/responses");
      assert.equal(r2Json.served_by, "7735hs-609d34");

      // Route model exclusive to 7735hs-mq-220
      const r3 = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: "qwen3-coder-14b-q4-k-m",
          messages: [{ role: "user", content: "hello ollama" }],
        }),
      });
      assert.equal(r3.status, 200);
      assert.equal(r3.headers.get("x-murakumo-node"), "7735hs-mq-220");
      assert.equal(r3.headers.get("x-murakumo-hardware-class"), "pc-7735hs-linux");
    } finally {
      await router.close();
      await Promise.all([
        macMini.close(),
        pcAwai.close(),
        pcLinuxOllamaTags.close(),
        pcLinuxOllamaModels.close(),
      ]);
    }
  });

  it("pins repeated requests via prefix-cache affinity (prompt_cache_key, system/developer prefix, tool names)", async () => {
    const token = "affinity-test-token-1234567890abcdef";
    const dan = await startMockBackend({
      node: "dan",
      healthPath: "/ready",
      healthBody: () => ({ status: 200, body: { ok: true } }),
    });
    const pc = await startMockBackend({
      node: "7735hs-609d34",
      healthPath: "/health",
      healthBody: () => ({ status: 200, body: { status: "ok" } }),
    });

    const router = createFleetRouter({
      authToken: token,
      autoProbe: false,
      peers: [
        {
          node: "dan",
          baseUrl: dan.url,
          hardwareClass: "mac-mini-m4",
          engine: "splash",
          transport: "local",
          models: ["qwen4-35b-a3b"],
          tier: "interactive",
          maxContext: 65536,
          enabled: true,
        },
        {
          node: "7735hs-609d34",
          baseUrl: pc.url,
          hardwareClass: "pc-7735hs-awai-os",
          engine: "llama-server",
          transport: "adb-forward-tunnel",
          models: ["qwen4-35b-a3b"],
          tier: "agent-batch",
          maxContext: 32768,
          enabled: true,
        },
      ],
    });

    try {
      const { url } = await router.start();

      // Same system prompt + tools -> must stick to the same node on follow-up turns even as user message changes.
      const basePayload = {
        model: "qwen4-35b-a3b",
        tools: [{ type: "function", function: { name: "read_file" } }],
      };

      const first = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          ...basePayload,
          messages: [
            { role: "developer", content: "You are a deterministic Murakumo agent." },
            { role: "user", content: "Turn 1" },
          ],
        }),
      });
      assert.equal(first.status, 200);
      const firstNode = first.headers.get("x-murakumo-node");
      assert.ok(firstNode === "dan" || firstNode === "7735hs-609d34");

      for (let i = 2; i <= 4; i++) {
        const next = await fetch(`${url}/v1/chat/completions`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({
            ...basePayload,
            messages: [
              { role: "developer", content: "You are a deterministic Murakumo agent." },
              { role: "user", content: `Turn ${i}` },
            ],
          }),
        });
        assert.equal(next.status, 200);
        assert.equal(next.headers.get("x-murakumo-node"), firstNode);
      }

      // Explicit prompt_cache_key affinity on /v1/responses
      const keyReq1 = await fetch(`${url}/v1/responses`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: "qwen4-35b-a3b",
          prompt_cache_key: "session-7735hs-warm-01",
          input: "first turn",
        }),
      });
      const keyNode = keyReq1.headers.get("x-murakumo-node");
      const keyReq2 = await fetch(`${url}/v1/responses`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: "qwen4-35b-a3b",
          prompt_cache_key: "session-7735hs-warm-01",
          input: "second turn",
        }),
      });
      assert.equal(keyReq2.headers.get("x-murakumo-node"), keyNode);

      // Verify affinity key distinguishes different tool names
      const kA = computePrefixAffinityKey("qwen4-35b-a3b", {
        messages: [{ role: "system", content: "same" }],
        tools: [{ type: "function", function: { name: "tool_a" } }],
      });
      const kB = computePrefixAffinityKey("qwen4-35b-a3b", {
        messages: [{ role: "system", content: "same" }],
        tools: [{ type: "function", function: { name: "tool_b" } }],
      });
      assert.notEqual(kA, kB);
    } finally {
      await router.close();
      await Promise.all([dan.close(), pc.close()]);
    }
  });

  it("returns 503 no_ready_capacity with retry-after: 5 on saturation or unknown model", async () => {
    const token = "saturation-token-abcdef0123456789";
    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((resolveGate) => {
      releaseSlow = resolveGate;
    });

    const slowPc = await startMockBackend({
      node: "7735hs-609d34",
      healthPath: "/health",
      healthBody: () => ({ status: 200, body: { status: "ok" } }),
      async onInference(_path, body, _req, res) {
        await slowGate;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ model: body.model, ok: true }));
      },
    });

    const router = createFleetRouter({
      authToken: token,
      autoProbe: false,
      peers: [
        {
          node: "7735hs-609d34",
          baseUrl: slowPc.url,
          hardwareClass: "pc-7735hs-awai-os",
          engine: "llama-server",
          transport: "adb-forward-tunnel",
          models: ["qwen4-35b-a3b"],
          tier: "agent-batch",
          maxContext: 32768,
          maxConcurrent: 1,
          enabled: true,
        },
      ],
    });

    try {
      const { url } = await router.start();

      // Unknown model -> immediate 503 no_ready_capacity + retry-after: 5
      const unknownModel = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "unserved-model", messages: [] }),
      });
      assert.equal(unknownModel.status, 503);
      assert.equal(unknownModel.headers.get("retry-after"), "5");
      assert.deepEqual(await unknownModel.json(), {
        error: "no_ready_capacity",
        executed: false,
        model: "unserved-model",
      });

      // Saturate the single slot
      const inflightPromise = fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "qwen4-35b-a3b", messages: [{ role: "user", content: "hold slot" }] }),
      });

      // Wait briefly until the first request has entered the backend
      await new Promise((r) => setTimeout(r, 40));

      const saturated = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "qwen4-35b-a3b", messages: [{ role: "user", content: "overflow" }] }),
      });
      assert.equal(saturated.status, 503);
      assert.equal(saturated.headers.get("retry-after"), "5");
      const satBody = (await saturated.json()) as { error: string; executed: boolean };
      assert.equal(satBody.error, "no_ready_capacity");
      assert.equal(satBody.executed, false);

      // Release slot and confirm first request succeeds
      releaseSlow();
      const firstResp = await inflightPromise;
      assert.equal(firstResp.status, 200);
      assert.equal(firstResp.headers.get("x-murakumo-node"), "7735hs-609d34");
    } finally {
      releaseSlow();
      await router.close();
      await slowPc.close();
    }
  });

  it("enforces silence-bounded replyTotalMs, streamIdleMs, and streamTotalMs limits", async () => {
    const token = "timeout-test-token-1234567890abcdef";
    const stalledBackend = await startMockBackend({
      node: "7735hs-mq-220",
      healthPath: "/health",
      healthBody: () => ({ status: 200, body: { status: "ok" } }),
      onInference(_path, body, req, res) {
        if (body.stream === true && body.mode === "slow-drip") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          let tick = 0;
          const drip = setInterval(() => {
            if (res.writableEnded) {
              clearInterval(drip);
              return;
            }
            tick++;
            res.write(`data: ${JSON.stringify({ delta: `drip-${tick}` })}\n\n`);
          }, 40);
          drip.unref();
          res.on("close", () => clearInterval(drip));
          req.on("close", () => clearInterval(drip));
          return;
        }
        if (body.stream === true) {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write(`data: ${JSON.stringify({ delta: "chunk-1" })}\n\n`);
          const keepAlive = setTimeout(() => {
            if (!res.writableEnded) res.end();
          }, 5000);
          keepAlive.unref();
          res.on("close", () => clearTimeout(keepAlive));
          req.on("close", () => clearTimeout(keepAlive));
          return;
        }
        const t = setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ ok: true }));
          }
        }, 5000);
        t.unref();
        res.on("close", () => clearTimeout(t));
        req.on("close", () => clearTimeout(t));
      },
    });

    const router = createFleetRouter({
      authToken: token,
      autoProbe: false,
      limits: {
        replyTotalMs: 120,
        streamIdleMs: 120,
        streamTotalMs: 220,
      },
      peers: [
        {
          node: "7735hs-mq-220",
          baseUrl: stalledBackend.url,
          hardwareClass: "pc-7735hs-linux",
          engine: "llama-server",
          transport: "direct-lan-http",
          models: ["qwen4-35b-a3b"],
          tier: "agent-batch",
          maxContext: 32768,
          enabled: true,
        },
      ],
    });

    try {
      const { url } = await router.start();

      // 1. replyTotalMs timeout -> 504 reply_timeout
      const replyResp = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "qwen4-35b-a3b", stream: false, messages: [] }),
      });
      assert.equal(replyResp.status, 504);
      assert.equal(replyResp.headers.get("x-murakumo-node"), "7735hs-mq-220");
      const replyJson = (await replyResp.json()) as { error: string };
      assert.equal(replyJson.error, "reply_timeout");

      // 2. streamIdleMs timeout -> terminates stalled stream promptly with error event
      const startedIdle = Date.now();
      const streamResp = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "qwen4-35b-a3b", stream: true, messages: [] }),
      });
      assert.equal(streamResp.status, 200);
      assert.equal(streamResp.headers.get("x-murakumo-hardware-class"), "pc-7735hs-linux");
      const streamText = await streamResp.text();
      assert.ok(Date.now() - startedIdle < 2000);
      assert.match(streamText, /chunk-1/);
      assert.match(streamText, /stream_idle_timeout/);

      // 3. streamTotalMs timeout -> terminates slow-dripping stream even though chunks keep arriving
      const startedTotal = Date.now();
      const dripResp = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "qwen4-35b-a3b", stream: true, mode: "slow-drip", messages: [] }),
      });
      assert.equal(dripResp.status, 200);
      const dripText = await dripResp.text();
      assert.ok(Date.now() - startedTotal < 2000);
      assert.match(dripText, /drip-1/);
      assert.match(dripText, /stream_total_timeout/);
    } finally {
      await router.close();
      await stalledBackend.close();
    }
  });

  it("handles llama-server busy/loading health responses and recovers on re-probe", async () => {
    const token = "probe-transition-token-1234567890abcd";
    let statusText = "no slot available";

    const pc = await startMockBackend({
      node: "7735hs-609d34",
      healthPath: "/health",
      healthBody: () => ({ status: 200, body: { status: statusText } }),
    });

    const router = createFleetRouter({
      authToken: token,
      autoProbe: false,
      peers: [
        {
          node: "7735hs-609d34",
          baseUrl: pc.url,
          hardwareClass: "pc-7735hs-awai-os",
          engine: "llama-server",
          transport: "adb-forward-tunnel",
          models: ["qwen4-35b-a3b"],
          tier: "agent-batch",
          maxContext: 32768,
          enabled: true,
        },
      ],
    });

    try {
      const { url } = await router.start();

      // Upstream reports "no slot available" -> healthy/live but busy -> 503 no_ready_capacity
      const h1 = await fetch(`${url}/health`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(h1.status, 200);
      const h1Json = (await h1.json()) as { peers: Record<string, { lanes: Record<string, { ready: boolean; busy: boolean }> }> };
      assert.equal(h1Json.peers["7735hs-609d34"]?.lanes.text?.ready, true);
      assert.equal(h1Json.peers["7735hs-609d34"]?.lanes.text?.busy, true);

      const busyReq = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "qwen4-35b-a3b", messages: [] }),
      });
      assert.equal(busyReq.status, 503);
      assert.equal(busyReq.headers.get("retry-after"), "5");

      // Upstream transitions to "ok" -> re-probe makes it routable
      statusText = "ok";
      await router.probeOnce();
      const okReq = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "qwen4-35b-a3b", messages: [{ role: "user", content: "ready now" }] }),
      });
      assert.equal(okReq.status, 200);
      assert.equal(okReq.headers.get("x-murakumo-node"), "7735hs-609d34");
    } finally {
      await router.close();
      await pc.close();
    }
  });
});

describe("7735HS hardware profile and VALIDATE_ONLY preflight evaluator", () => {
  it("encodes AMD Ryzen 7 7735HS Rembrandt specs in deploy/profiles/7735hs-node-profile.json", () => {
    const profile = load7735hsProfile(PROFILE_7735HS_PATH);
    assert.equal(profile.cpu.model, "AMD Ryzen 7 7735HS");
    assert.equal(profile.cpu.architecture, "Zen 3+");
    assert.equal(profile.cpu.cores, 8);
    assert.equal(profile.cpu.threads, 16);
    assert.deepEqual(profile.cpu.isaExtensions, ["AVX2", "FMA", "F16C"]);
    assert.equal(profile.gpu.model, "AMD Radeon 680M");
    assert.equal(profile.gpu.computeUnits, 12);
    assert.equal(profile.gpu.architecture, "RDNA2");
    assert.equal(profile.gpu.renderDevice, "/dev/dri/renderD128");
    assert.equal(profile.memory.totalGiB, 24);
    assert.equal(profile.memory.type, "LPDDR5");
    assert.equal(profile.inferenceDefaults.prefixCache.enabled, true);
    assert.ok(profile.inferenceDefaults.prefixCache.cliFlags.includes("--cache-reuse"));
    assert.equal(profile.inferenceDefaults.speculativeDecoding.enabled, true);

    const args = buildLlamaServerArgs(profile, { modelPath: "/data/models/model.gguf", alias: "qwen4-35b-a3b" });
    assert.ok(args.includes("--cache-reuse"));
    assert.ok(args.includes("-ngl"));
    assert.ok(args.includes("draft-mtp"));
    assert.equal(args[args.indexOf("--host") + 1], "127.0.0.1");
  });

  it("PASSES preflight on a post-relocate 7735HS node with Vulkan GPU, sufficient RAM, and disk", () => {
    const result = evaluate7735hsPreflight({
      mode: "VALIDATE_ONLY",
      nodeId: "7735hs-609d34",
      modelId: "qwen4-35b-a3b",
      contextTokens: 32768,
      parallelSlots: 1,
      vulkanVisible: true,
      renderDeviceAccessible: true,
      userGroups: ["render", "video"],
      ramFreeGiB: 23.8,
      ramTotalGiB: 24,
      diskFreeGiB: 220,
      diskTotalGiB: 466,
    });
    assert.equal(result.mode, "VALIDATE_ONLY");
    assert.equal(result.verdict, "PASS");
    assert.equal(result.preRelocateDataPartitionFlagged, false);
    assert.equal(result.checks.every((c) => c.status === "pass"), true);
  });

  it("FAILS closed when Vulkan GPU is missing unless allowCpuFallback is explicitly opted in", () => {
    const failResult = evaluate7735hsPreflight({
      modelId: "qwen3.8-27b-iq3-xxs",
      vulkanVisible: false,
      renderDeviceAccessible: false,
      userGroups: ["users"],
      ramFreeGiB: 20,
      diskFreeGiB: 100,
    });
    assert.equal(failResult.verdict, "FAIL");
    const gpuCheck = failResult.checks.find((c) => c.id === "vulkan_gpu");
    assert.equal(gpuCheck?.status, "fail");
    assert.equal(gpuCheck?.code, "VULKAN_GPU_UNAVAILABLE");

    const optInResult = evaluate7735hsPreflight({
      modelId: "qwen3.8-27b-iq3-xxs",
      vulkanVisible: false,
      renderDeviceAccessible: false,
      allowCpuFallback: true,
      ramFreeGiB: 20,
      diskFreeGiB: 100,
    });
    assert.equal(optInResult.verdict, "PASS");
    const optInGpuCheck = optInResult.checks.find((c) => c.id === "vulkan_gpu");
    assert.equal(optInGpuCheck?.status, "warn");
    assert.equal(optInGpuCheck?.code, "CPU_FALLBACK_OPT_IN");
  });

  it("REJECTS 20.1 GiB qwen4-35b-a3b on pre-relocate 16 GiB /data and recommends <= 14 GiB models or 4332-relocate", () => {
    const result = evaluate7735hsPreflight({
      nodeId: "7735hs-609d34",
      modelId: "qwen4-35b-a3b",
      vulkanVisible: true,
      renderDeviceAccessible: true,
      ramFreeGiB: 23.6,
      diskFreeGiB: 14.5,
      diskTotalGiB: 16,
      dataMountPath: "/data",
    });

    assert.equal(result.verdict, "FAIL");
    assert.equal(result.preRelocateDataPartitionFlagged, true);
    assert.equal(result.recommendedAction, "4332-relocate");
    assert.ok(result.eligibleModelsUnder14GiB.length > 0);
    assert.equal(
      result.eligibleModelsUnder14GiB.every((m) => m.sizeGiB <= 14),
      true,
    );
    const diskCheck = result.checks.find((c) => c.id === "disk_headroom");
    assert.equal(diskCheck?.status, "fail");
    assert.equal(diskCheck?.code, "PRE_RELOCATE_DATA_PARTITION_TOO_SMALL");
    assert.match(diskCheck?.message ?? "", /4332-relocate/);
    assert.match(diskCheck?.message ?? "", /<= 14 GiB/);

    // Meanwhile an eligible <= 14 GiB model fits on the same pre-relocate 16 GiB /data partition
    const eligibleResult = evaluate7735hsPreflight({
      nodeId: "7735hs-609d34",
      modelId: "qwen3-coder-14b-q4-k-m",
      vulkanVisible: true,
      renderDeviceAccessible: true,
      ramFreeGiB: 20,
      diskFreeGiB: 14.5,
      diskTotalGiB: 16,
      dataMountPath: "/data",
    });
    assert.equal(eligibleResult.verdict, "PASS");
    assert.equal(eligibleResult.preRelocateDataPartitionFlagged, false);
  });

  it("FAILS on insufficient RAM headroom and when prefix cache is disabled", () => {
    const lowRam = evaluate7735hsPreflight({
      modelId: "qwen4-35b-a3b",
      vulkanVisible: true,
      ramFreeGiB: 12.0,
      diskFreeGiB: 100,
    });
    assert.equal(lowRam.verdict, "FAIL");
    assert.equal(lowRam.checks.find((c) => c.id === "ram_headroom")?.code, "INSUFFICIENT_RAM_HEADROOM");

    const noPrefixCache = evaluate7735hsPreflight({
      modelId: "qwen3-coder-14b-q4-k-m",
      vulkanVisible: true,
      ramFreeGiB: 20,
      diskFreeGiB: 100,
      prefixCacheEnabled: false,
    });
    assert.equal(noPrefixCache.verdict, "FAIL");
    assert.equal(noPrefixCache.checks.find((c) => c.id === "rembrandt_tuning")?.code, "PREFIX_CACHE_DISABLED");
  });

  it("executes node-7735hs.mts CLI end-to-end in VALIDATE_ONLY mode", () => {
    const cliPath = resolve(TEST_DIR, "node-7735hs.mts");
    const stdout = execFileSync(
      process.execPath,
      [
        cliPath,
        "preflight",
        "--mode",
        "VALIDATE_ONLY",
        "--node-id",
        "7735hs-mq-220",
        "--model",
        "qwen3-coder-14b-q4-k-m",
        "--vulkan-visible",
        "true",
        "--render-device-accessible",
        "true",
        "--groups",
        "render,video",
        "--ram-free-gib",
        "20",
        "--disk-free-gib",
        "14.5",
        "--disk-total-gib",
        "16",
      ],
      { encoding: "utf8" },
    );
    const parsed = JSON.parse(stdout) as { verdict: string; mode: string; nodeId: string };
    assert.equal(parsed.mode, "VALIDATE_ONLY");
    assert.equal(parsed.verdict, "PASS");
    assert.equal(parsed.nodeId, "7735hs-mq-220");
  });
});

describe("Phase A Kekkai admission gate, signed netmap v2, and 2-tier isolation (ADR 0054)", () => {
  it("parses kekkai-tailnet.edn fail-closed and excludes non-authorized or expired nodes", () => {
    const rawEdn = [
      ";; comment matching kekkai-tailnet.edn.example",
      "{:admit :auto-on-mesh",
      " :nodes",
      ' {"dan" {:id "dan" :status "authorized" :did "did:key:zDan" :key-expiry 2000000000}',
      '  "7735hs-mq-220" {:id "7735hs-mq-220" :status "pending" :did "did:key:z7735hs"}',
      '  "judah" {:id "judah" :status "authorized" :key-expiry 1000}}}',
    ].join("\n");

    const parsed = parseKekkaiTailnetEdn(rawEdn);
    assert.equal(parsed.nodes.size, 3);
    assert.equal(parsed.nodes.get("dan")?.status, "authorized");
    assert.equal(parsed.nodes.get("7735hs-mq-220")?.status, "pending");

    const nowMs = 1_797_314_000 * 1000;
    const load = { valid: true, snapshot: parsed, error: null, loadedAtMs: nowMs };
    const cfg = { enabled: true, clockSkewSec: 300 };

    assert.equal(evaluateKekkaiGate("dan", load, cfg, nowMs).allowed, true);
    assert.equal(evaluateKekkaiGate("7735hs-mq-220", load, cfg, nowMs).allowed, false);
    assert.equal(evaluateKekkaiGate("7735hs-mq-220", load, cfg, nowMs).reason, "status_pending");
    assert.equal(evaluateKekkaiGate("judah", load, cfg, nowMs).allowed, false);
    assert.equal(evaluateKekkaiGate("judah", load, cfg, nowMs).reason, "key_expired");
    assert.equal(evaluateKekkaiGate("unlisted", load, cfg, nowMs).allowed, false);
    assert.equal(evaluateKekkaiGate("unlisted", load, cfg, nowMs).reason, "node_not_listed");

    assert.throws(() => parseKekkaiTailnetEdn("{:nodes {"), /Malformed EDN|Invalid/);
    assert.throws(
      () => parseKekkaiGateContent(rawEdn, { requireSignature: true }),
      /requireSignature=true/,
    );
  });

  it("verifies Ed25519 kekkai.netmap.signed.v2 envelopes and rejects tampered/wrong-authority payloads", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const other = generateKeyPairSync("ed25519");
    const spkiB64 = (publicKey.export({ type: "spki", format: "der" }) as Buffer).toString("base64");
    const otherSpkiB64 = (other.publicKey.export({ type: "spki", format: "der" }) as Buffer).toString("base64");

    const innerPayload = '{:version 7 :nodes {"dan" {:status "authorized" :key-expiry 2000000000} "7735hs-mq-220" {:status "authorized"}}}';
    const sigB64 = sign(null, Buffer.from(innerPayload, "utf8"), privateKey).toString("base64");

    const signedEnvelopeJson = JSON.stringify({
      schema: "kekkai.netmap.signed.v2",
      signedBy: spkiB64,
      payload: innerPayload,
      signature: sigB64,
    });

    const verified = verifySignedNetmapV2Envelope(signedEnvelopeJson, spkiB64);
    assert.equal(verified.signed, true);
    assert.equal(verified.format, "signed-netmap-v2");
    assert.equal(verified.nodes.get("7735hs-mq-220")?.status, "authorized");

    assert.throws(() => verifySignedNetmapV2Envelope(signedEnvelopeJson, otherSpkiB64), /Untrusted netmap authority/);

    const tampered = JSON.stringify({
      schema: "kekkai.netmap.signed.v2",
      signedBy: spkiB64,
      payload: innerPayload.replace("7735hs-mq-220", "evil-node"),
      signature: sigB64,
    });
    assert.throws(() => verifySignedNetmapV2Envelope(tampered, spkiB64), /Ed25519 signature mismatch/);
  });

  it("hot-reloads kekkai-tailnet.edn, enforces strict-interactive-default, and isolates tier-scoped prefix caches", async () => {
    const token = "phase-a-kekkai-tier-test-token-1234";
    const tmpDir = mkdtempSync(join(tmpdir(), "murakumo-kekkai-gate-"));
    const gateFile = join(tmpDir, "kekkai-tailnet.edn");

    let holdDan!: () => void;
    let danGate: Promise<void> | null = null;

    const dan = await startMockBackend({
      node: "dan",
      healthPath: "/ready",
      healthBody: () => ({ status: 200, body: { ok: true } }),
      async onInference(_path, body, _req, res) {
        if (danGate) {
          await danGate;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: "dan-resp", model: body.model, served_by: "dan" }));
      },
    });
    const pc = await startMockBackend({
      node: "7735hs-mq-220",
      healthPath: "/health",
      healthBody: () => ({ status: 200, body: { status: "ok" } }),
    });

    writeFileSync(
      gateFile,
      '{:nodes {"dan" {:status "authorized"} "7735hs-mq-220" {:status "pending"}}}\n',
      "utf8",
    );

    const router = createFleetRouter({
      authToken: token,
      autoProbe: false,
      defaultTierPolicy: "strict-interactive-default",
      kekkaiGate: { enabled: true, snapshotPath: gateFile, format: "edn" },
      peers: [
        {
          node: "dan",
          baseUrl: dan.url,
          hardwareClass: "mac-mini-m4",
          engine: "splash",
          transport: "local",
          models: ["qwen4-35b-a3b"],
          tier: "interactive",
          maxContext: 65536,
          maxConcurrent: 1,
          enabled: true,
        },
        {
          node: "7735hs-mq-220",
          baseUrl: pc.url,
          hardwareClass: "pc-7735hs-awai-os",
          engine: "llama-server",
          transport: "kekkai-http",
          models: ["qwen4-35b-a3b", "qwen3-8b-q4_k_m"],
          tier: "agent-batch",
          maxContext: 32768,
          maxConcurrent: 1,
          enabled: true,
        },
      ],
    });

    try {
      const { url } = await router.start();

      const h1Resp = await fetch(`${url}/health`, { headers: { authorization: `Bearer ${token}` } });
      const h1 = (await h1Resp.json()) as {
        kekkaiGate: { enabled: boolean; snapshotValid: boolean; authorizedCount: number; excludedNodes: Array<{ node: string; reason: string }> };
        peers: Record<string, { lanes: Record<string, { ready: boolean }> }>;
      };
      assert.equal(h1.kekkaiGate.enabled, true);
      assert.equal(h1.kekkaiGate.authorizedCount, 1);
      assert.equal(h1.kekkaiGate.excludedNodes[0]?.node, "7735hs-mq-220");
      assert.equal(h1.peers["7735hs-mq-220"]?.lanes["text:qwen3-8b-q4_k_m"]?.ready, false);

      writeFileSync(
        gateFile,
        '{:nodes {"dan" {:status "authorized"} "7735hs-mq-220" {:status "authorized"}}}\n',
        "utf8",
      );
      await router.probeOnce();

      const h2Resp = await fetch(`${url}/health`, { headers: { authorization: `Bearer ${token}` } });
      const h2 = (await h2Resp.json()) as typeof h1;
      assert.equal(h2.kekkaiGate.authorizedCount, 2);
      assert.equal(h2.peers["7735hs-mq-220"]?.lanes["text:qwen3-8b-q4_k_m"]?.ready, true);

      danGate = new Promise<void>((r) => {
        holdDan = r;
      });
      const busyInteractiveReq = fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "qwen4-35b-a3b", messages: [{ role: "user", content: "hold dan" }] }),
      });
      await new Promise((r) => setTimeout(r, 40));

      const spilledBlocked = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "qwen4-35b-a3b", messages: [{ role: "user", content: "must not spill" }] }),
      });
      assert.equal(spilledBlocked.status, 503);

      const batchResp = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "x-murakumo-tier": "agent-batch",
          "x-murakumo-prefix-key": "shared-cache-key",
        },
        body: JSON.stringify({ model: "qwen4-35b-a3b", messages: [{ role: "user", content: "batch ok" }] }),
      });
      assert.equal(batchResp.status, 200);
      assert.equal(batchResp.headers.get("x-murakumo-node"), "7735hs-mq-220");
      assert.equal(batchResp.headers.get("x-murakumo-tier"), "agent-batch");
      assert.equal(batchResp.headers.get("x-murakumo-prefix-affinity"), "miss");
      assert.equal(batchResp.headers.get("x-murakumo-kekkai-gate"), "authorized");

      const batchExclusive = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "x-murakumo-prefix-key": "shared-cache-key",
        },
        body: JSON.stringify({ model: "qwen3-8b-q4_k_m", messages: [{ role: "user", content: "exclusive batch" }] }),
      });
      assert.equal(batchExclusive.status, 200);
      assert.equal(batchExclusive.headers.get("x-murakumo-node"), "7735hs-mq-220");

      holdDan();
      const firstDan = await busyInteractiveReq;
      assert.equal(firstDan.status, 200);
      assert.equal(firstDan.headers.get("x-murakumo-tier"), "interactive");

      const i1 = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "x-murakumo-prefix-key": "shared-cache-key",
        },
        body: JSON.stringify({ model: "qwen4-35b-a3b", messages: [{ role: "user", content: "i1" }] }),
      });
      assert.equal(i1.status, 200);
      assert.equal(i1.headers.get("x-murakumo-node"), "dan");
      assert.equal(i1.headers.get("x-murakumo-prefix-affinity"), "miss");

      const i2 = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "x-murakumo-prefix-key": "shared-cache-key",
        },
        body: JSON.stringify({ model: "qwen4-35b-a3b", messages: [{ role: "user", content: "i2" }] }),
      });
      assert.equal(i2.status, 200);
      assert.equal(i2.headers.get("x-murakumo-node"), "dan");
      assert.equal(i2.headers.get("x-murakumo-prefix-affinity"), "hit");
    } finally {
      await router.close();
      await Promise.all([dan.close(), pc.close()]);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Phase A x-kekkai-peer header propagation & JSON peers netmap v2 compat", () => {
  it("sends x-kekkai-peer header on probe & inference requests for kekkai-http peers using JSON peers netmap", async () => {
    const token = "kekkai-peer-header-test-token-1234";
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const spkiB64 = (publicKey.export({ type: "spki", format: "der" }) as Buffer).toString("base64");

    const netmapPayload = JSON.stringify({
      selfId: "7735hs-mq-220",
      version: 1,
      peers: {
        dan: { status: "authorized", keyExpiry: 2_000_000_000 },
        "7735hs-mq-220": { status: "authorized", keyExpiry: 2_000_000_000 },
      },
      aclRules: [{ src: "dan", dst: "7735hs-mq-220", ports: [18235] }],
    });
    const sigB64 = sign(null, Buffer.from(netmapPayload, "utf8"), privateKey).toString("base64");
    const signedEnvelope = JSON.stringify({
      schema: "kekkai.netmap.signed.v2",
      signedBy: spkiB64,
      payload: netmapPayload,
      signature: sigB64,
    });

    const probePeers: Array<string | undefined> = [];
    const inferPeers: Array<string | undefined> = [];

    const mockBridge = createServer((req, res) => {
      void (async () => {
        const peerHdr = typeof req.headers["x-kekkai-peer"] === "string" ? req.headers["x-kekkai-peer"] : undefined;
        const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
        if (path === "/health") {
          probePeers.push(peerHdr);
          if (peerHdr !== "dan") {
            res.writeHead(403, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "kekkai_acl_denied" }));
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ status: "ok" }));
          return;
        }
        inferPeers.push(peerHdr);
        for await (const _chunk of req) {
          // drain
        }
        if (peerHdr !== "dan") {
          res.writeHead(403, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "kekkai_acl_denied" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: "bridge-ok", model: "qwen3-8b-q4_k_m" }));
      })();
    });
    await new Promise<void>((resolve) => mockBridge.listen(0, "127.0.0.1", resolve));
    const addr = mockBridge.address() as AddressInfo;

    const router = createFleetRouter({
      authToken: token,
      autoProbe: false,
      defaultTierPolicy: "strict-interactive-default",
      kekkaiGate: {
        enabled: true,
        selfNodeId: "dan",
        inlineSnapshot: signedEnvelope,
        format: "signed-netmap-v2",
        requireSignature: true,
        authoritySpki: spkiB64,
      },
      peers: [
        {
          node: "7735hs-mq-220",
          baseUrl: `http://127.0.0.1:${addr.port}`,
          hardwareClass: "pc-7735hs-awai-os",
          engine: "llama-server",
          transport: "kekkai-http",
          models: ["qwen3-8b-q4_k_m"],
          tier: "agent-batch",
          maxContext: 4096,
          enabled: true,
        },
      ],
    });

    try {
      const { url } = await router.start();
      assert.deepEqual(probePeers, ["dan"]);

      const r = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "qwen3-8b-q4_k_m", messages: [{ role: "user", content: "hi" }] }),
      });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("x-murakumo-node"), "7735hs-mq-220");
      assert.equal(r.headers.get("x-murakumo-kekkai-gate"), "authorized");
      assert.deepEqual(inferPeers, ["dan"]);
    } finally {
      await router.close();
      await new Promise<void>((resolve, reject) => mockBridge.close((e) => (e ? reject(e) : resolve())));
    }
  });
});

describe("router-service selfNodeId preservation", () => {
  it("preserves kekkaiGate.selfNodeId when loaded from fleet topology JSON", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "murakumo-svc-self-"));
    const cfgPath = join(tmpDir, "fleet.json");
    writeFileSync(
      cfgPath,
      JSON.stringify({
        schemaVersion: 1,
        routerId: "outer-router-id",
        kekkaiGate: { enabled: true, selfNodeId: "dan", inlineSnapshot: '{:nodes {"dan" {:status "authorized"}}}' },
        peers: [
          {
            node: "7735hs-mq-220",
            baseUrl: "http://127.0.0.1:18408",
            hardwareClass: "pc-7735hs-awai-os",
            engine: "llama-server",
            transport: "kekkai-http",
            models: ["qwen3-8b-q4_k_m"],
            tier: "agent-batch",
            maxContext: 4096,
            enabled: true,
          },
        ],
      }),
      "utf8",
    );
    try {
      const opts = buildRouterOptionsFromServiceCli(
        { configPath: cfgPath, validateOnly: true },
        { MURAKUMO_ROUTER_TOKEN: "tok" },
      );
      assert.equal(opts.kekkaiGate?.selfNodeId, "dan");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
