/**
 * Typed heterogeneous fleet router for kotoba-lang/murakumo.
 *
 * Supports mixed Mac mini M4 (Splash) and AMD Ryzen 7 7735HS (Awai OS / Linux,
 * llama-server / Ollama) backends with:
 *   - Digit-prefixed node IDs matching /^[a-z0-9][a-z0-9-]{0,30}$/
 *   - Per-backend healthPath probing (/ready, /health, /api/tags, /v1/models)
 *   - Backward-compatible GET /health ({ admission: "node-owned", peers })
 *   - POST /v1/chat/completions and POST /v1/responses
 *   - Fail-closed Bearer SHA-256 timingSafeEqual 401 authentication
 *   - Prefix-cache affinity routing (prompt_cache_key, system/developer prefix, tool names)
 *   - Silence-bounded limits (streamIdleMs, streamTotalMs, replyTotalMs)
 *   - 503 no_ready_capacity with retry-after: 5
 *   - Response headers x-murakumo-node and x-murakumo-hardware-class
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  KekkaiGateTracker,
  PINNED_KEKKAI_AUTHORITY_SPKI,
  type KekkaiGateConfig,
} from "./kekkai-gate.mts";
import { isValidNodeId, NODE_ID_PATTERN, type HardwareClass } from "./node-7735hs.mts";

export { PINNED_KEKKAI_AUTHORITY_SPKI, type HardwareClass, type KekkaiGateConfig };
export type DefaultTierPolicy = "prefer-interactive" | "strict-interactive-default" | "any";

export type BackendEngine = "splash" | "llama-server" | "ollama";
export type BackendTransport =
  | "local"
  | "ssh-tunnel"
  | "direct-lan-http"
  | "adb-forward-tunnel"
  | "kekkai-http";
export type BackendTier = "interactive" | "agent-batch";

export interface BackendPeerConfig {
  node: string;
  baseUrl: string;
  hardwareClass: HardwareClass;
  engine: BackendEngine;
  transport: BackendTransport;
  healthPath?: string;
  models: string[];
  tier: BackendTier;
  maxContext: number;
  enabled: boolean;
  maxConcurrent?: number;
  laneName?: string;
  kind?: "text" | "image";
}

export interface FleetRouterLimits {
  streamIdleMs?: number;
  streamTotalMs?: number;
  replyTotalMs?: number;
  probeIntervalMs?: number;
  probeTimeoutMs?: number;
  staleAfterMs?: number;
  maxBodyBytes?: number;
  prefixAffinityTtlMs?: number;
  prefixAffinityMaxEntries?: number;
}

export interface FleetTopologyFile {
  schemaVersion: number;
  routerId?: string;
  host?: string;
  port?: number;
  defaultTierPolicy?: DefaultTierPolicy;
  kekkaiGate?: KekkaiGateConfig;
  limits?: FleetRouterLimits;
  peers: BackendPeerConfig[];
}

export interface FleetRouterOptions {
  routerId?: string;
  host?: string;
  port?: number;
  authToken?: string;
  authTokenSha256?: string;
  authTokenFile?: string;
  defaultTierPolicy?: DefaultTierPolicy;
  kekkaiGate?: KekkaiGateConfig;
  peers: BackendPeerConfig[];
  limits?: FleetRouterLimits;
  now?: () => number;
  fetchImpl?: typeof fetch;
  autoProbe?: boolean;
}

export interface PeerLaneHealth {
  model: string;
  kind: "text" | "image";
  ready: boolean;
  busy: boolean;
  context: number;
}

export interface PeerHealthReport {
  at: number;
  hardwareClass: HardwareClass;
  engine: BackendEngine;
  transport: BackendTransport;
  tier: BackendTier;
  lanes: Record<string, PeerLaneHealth>;
}

export interface KekkaiGateHealthSummary {
  enabled: boolean;
  snapshotValid: boolean;
  authorizedCount: number;
  excludedNodes: Array<{ node: string; reason: string }>;
}

export interface FleetHealthResponse {
  admission: "node-owned";
  router: string;
  defaultTierPolicy: DefaultTierPolicy;
  kekkaiGate: KekkaiGateHealthSummary;
  peers: Record<string, PeerHealthReport>;
}

export interface FleetRouter {
  readonly server: Server;
  readonly peers: ReadonlyArray<ResolvedPeerConfig>;
  start(): Promise<{ host: string; port: number; url: string }>;
  close(): Promise<void>;
  probeOnce(): Promise<void>;
  getHealthReport(): { statusCode: number; body: FleetHealthResponse };
}

export interface ResolvedPeerConfig extends Omit<BackendPeerConfig, "healthPath" | "maxConcurrent" | "laneName" | "kind"> {
  baseUrl: string;
  healthPath: string;
  maxConcurrent: number;
  laneName: string;
  kind: "text" | "image";
}

interface PeerRuntimeState {
  config: ResolvedPeerConfig;
  ready: boolean;
  upstreamBusy: boolean;
  inflight: number;
  lastHealthyAt: number;
  lastProbeAt: number;
  lastError: string | null;
}

interface AffinityEntry {
  node: string;
  updatedAt: number;
}

const VALID_HARDWARE_CLASSES = new Set<HardwareClass>([
  "mac-mini-m4",
  "pc-7735hs-awai-os",
  "pc-7735hs-linux",
]);

const VALID_ENGINES = new Set<BackendEngine>(["splash", "llama-server", "ollama"]);

const VALID_TRANSPORTS = new Set<BackendTransport>([
  "local",
  "ssh-tunnel",
  "direct-lan-http",
  "adb-forward-tunnel",
  "kekkai-http",
]);

const VALID_TIERS = new Set<BackendTier>(["interactive", "agent-batch"]);
const VALID_TIER_POLICIES = new Set<DefaultTierPolicy>([
  "prefer-interactive",
  "strict-interactive-default",
  "any",
]);

export function defaultHealthPathForEngine(engine: BackendEngine): string {
  switch (engine) {
    case "splash":
      return "/ready";
    case "llama-server":
      return "/health";
    case "ollama":
      return "/api/tags";
  }
}

function normalizePositiveInt(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`Invalid ${name}: expected positive safe integer, received ${String(value)}`);
  }
  return value;
}

export function validatePeerConfig(peer: BackendPeerConfig): ResolvedPeerConfig {
  if (!peer || typeof peer !== "object") {
    throw new Error("Peer configuration must be an object.");
  }
  if (!isValidNodeId(peer.node)) {
    throw new Error(`Invalid node ID "${String(peer.node)}": must match ${NODE_ID_PATTERN.source}`);
  }
  if (!VALID_HARDWARE_CLASSES.has(peer.hardwareClass)) {
    throw new Error(`Invalid hardwareClass "${String(peer.hardwareClass)}" for node "${peer.node}"`);
  }
  if (!VALID_ENGINES.has(peer.engine)) {
    throw new Error(`Invalid engine "${String(peer.engine)}" for node "${peer.node}"`);
  }
  if (!VALID_TRANSPORTS.has(peer.transport)) {
    throw new Error(`Invalid transport "${String(peer.transport)}" for node "${peer.node}"`);
  }
  if (!VALID_TIERS.has(peer.tier)) {
    throw new Error(`Invalid tier "${String(peer.tier)}" for node "${peer.node}"`);
  }
  if (typeof peer.enabled !== "boolean") {
    throw new Error(`Field "enabled" must be boolean for node "${peer.node}"`);
  }
  if (!Array.isArray(peer.models) || peer.models.length === 0 || peer.models.some((m) => typeof m !== "string" || m.trim() === "")) {
    throw new Error(`Field "models" must be a non-empty string array for node "${peer.node}"`);
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(peer.baseUrl);
  } catch {
    throw new Error(`Invalid baseUrl "${String(peer.baseUrl)}" for node "${peer.node}"`);
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error(`Unsupported baseUrl protocol "${parsedUrl.protocol}" for node "${peer.node}"`);
  }

  const maxContext = normalizePositiveInt(peer.maxContext, 0, `maxContext(${peer.node})`);
  const maxConcurrent = normalizePositiveInt(peer.maxConcurrent, 1, `maxConcurrent(${peer.node})`);
  const healthPath = peer.healthPath ?? defaultHealthPathForEngine(peer.engine);
  if (!healthPath.startsWith("/")) {
    throw new Error(`healthPath must start with "/" for node "${peer.node}", got "${healthPath}"`);
  }

  return {
    node: peer.node,
    baseUrl: peer.baseUrl.replace(/\/+$/, ""),
    hardwareClass: peer.hardwareClass,
    engine: peer.engine,
    transport: peer.transport,
    healthPath,
    models: Array.from(new Set(peer.models.map((m) => m.trim()))),
    tier: peer.tier,
    maxContext,
    enabled: peer.enabled,
    maxConcurrent,
    laneName: peer.laneName ?? "text",
    kind: peer.kind ?? "text",
  };
}

export function loadFleetTopologyFile(configPath: string): FleetTopologyFile {
  const raw = readFileSync(configPath, "utf8");
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  if (!parsed || typeof parsed !== "object") {
    throw new Error(`Fleet config at ${configPath} must be a JSON object.`);
  }
  if ("authToken" in parsed || "token" in parsed || "secret" in parsed || "apiKey" in parsed) {
    throw new Error(
      `Refusing to load fleet config ${configPath}: secrets must not be stored in topology JSON (ADR-0093). Provide token via env or token file.`,
    );
  }
  if (!Array.isArray(parsed.peers) || parsed.peers.length === 0) {
    throw new Error(`Fleet config at ${configPath} must include a non-empty "peers" array.`);
  }
  const seen = new Set<string>();
  const peers: BackendPeerConfig[] = [];
  for (const rawPeer of parsed.peers) {
    const resolved = validatePeerConfig(rawPeer as BackendPeerConfig);
    if (seen.has(resolved.node)) {
      throw new Error(`Duplicate peer node ID "${resolved.node}" in ${configPath}`);
    }
    seen.add(resolved.node);
    peers.push(resolved);
  }
  const defaultTierPolicy =
    typeof parsed.defaultTierPolicy === "string" &&
    VALID_TIER_POLICIES.has(parsed.defaultTierPolicy as DefaultTierPolicy)
      ? (parsed.defaultTierPolicy as DefaultTierPolicy)
      : undefined;
  if (parsed.defaultTierPolicy !== undefined && defaultTierPolicy === undefined) {
    throw new Error(
      `Invalid defaultTierPolicy "${String(parsed.defaultTierPolicy)}" in ${configPath}`,
    );
  }
  const kekkaiGate =
    parsed.kekkaiGate && typeof parsed.kekkaiGate === "object"
      ? (parsed.kekkaiGate as KekkaiGateConfig)
      : undefined;
  return {
    schemaVersion: typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : 1,
    routerId: typeof parsed.routerId === "string" ? parsed.routerId : undefined,
    host: typeof parsed.host === "string" ? parsed.host : undefined,
    port: typeof parsed.port === "number" ? parsed.port : undefined,
    defaultTierPolicy,
    kekkaiGate,
    limits: (parsed.limits as FleetRouterLimits | undefined) ?? undefined,
    peers,
  };
}

function resolveExpectedTokenDigest(options: FleetRouterOptions): Buffer {
  if (options.authTokenSha256 !== undefined) {
    const hex = options.authTokenSha256.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hex)) {
      throw new Error("authTokenSha256 must be a 64-character lowercase hex SHA-256 digest.");
    }
    return Buffer.from(hex, "hex");
  }

  let rawToken: string | undefined = options.authToken;
  if (rawToken === undefined && options.authTokenFile !== undefined) {
    rawToken = readFileSync(options.authTokenFile, "utf8").trim();
  }
  if (!rawToken || rawToken.trim().length === 0) {
    throw new Error(
      "Fail-closed: Fleet router requires authToken, authTokenSha256, or authTokenFile.",
    );
  }
  return createHash("sha256").update(rawToken.trim(), "utf8").digest();
}

export function verifyBearerTokenDigest(
  authorizationHeader: string | string[] | undefined,
  expectedDigest: Buffer,
): boolean {
  if (typeof authorizationHeader !== "string") return false;
  if (!authorizationHeader.startsWith("Bearer ")) return false;
  const presented = authorizationHeader.slice(7).trim();
  if (presented.length === 0) return false;
  const actualDigest = createHash("sha256").update(presented, "utf8").digest();
  if (actualDigest.length !== expectedDigest.length) return false;
  return timingSafeEqual(actualDigest, expectedDigest);
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (typeof item === "string") {
      parts.push(item);
    } else if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      if (typeof rec.text === "string") parts.push(rec.text);
      else if (typeof rec.input_text === "string") parts.push(rec.input_text);
    }
  }
  return parts.join("\n");
}

function extractLeadingSystemPrefix(body: Record<string, unknown>): string {
  const segments: string[] = [];

  if (typeof body.instructions === "string" && body.instructions.trim().length > 0) {
    segments.push(body.instructions.trim());
  }

  const candidateLists: unknown[] = [];
  if (Array.isArray(body.messages)) candidateLists.push(body.messages);
  if (Array.isArray(body.input)) candidateLists.push(body.input);

  for (const list of candidateLists) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry || typeof entry !== "object") break;
      const role = (entry as Record<string, unknown>).role;
      if (role !== "system" && role !== "developer") break;
      const text = extractTextFromContent((entry as Record<string, unknown>).content).trim();
      if (text.length > 0) segments.push(`${role}:${text}`);
    }
  }

  return segments.join("\n").slice(0, 4096);
}

function extractToolNames(body: Record<string, unknown>): string[] {
  if (!Array.isArray(body.tools)) return [];
  const names: string[] = [];
  for (const tool of body.tools) {
    if (!tool || typeof tool !== "object") continue;
    const rec = tool as Record<string, unknown>;
    if (typeof rec.name === "string" && rec.name.trim().length > 0) {
      names.push(rec.name.trim());
    } else if (rec.function && typeof rec.function === "object") {
      const fnName = (rec.function as Record<string, unknown>).name;
      if (typeof fnName === "string" && fnName.trim().length > 0) {
        names.push(fnName.trim());
      }
    }
  }
  return Array.from(new Set(names)).sort();
}

export function computePrefixAffinityKey(
  model: string,
  body: Record<string, unknown>,
  tierScope?: BackendTier | "any",
  explicitHeaderKey?: string,
): string | null {
  const headerKey = typeof explicitHeaderKey === "string" ? explicitHeaderKey.trim() : "";
  const bodyKey =
    typeof body.prompt_cache_key === "string" && body.prompt_cache_key.trim().length > 0
      ? body.prompt_cache_key.trim()
      : "";
  const explicitKey = headerKey || bodyKey;
  const systemPrefix = extractLeadingSystemPrefix(body);
  const toolNames = extractToolNames(body);

  if (explicitKey.length === 0 && systemPrefix.length === 0 && toolNames.length === 0) {
    return null;
  }

  return createHash("sha256")
    .update(
      JSON.stringify({
        tier: tierScope ?? "any",
        model,
        prompt_cache_key: explicitKey,
        system_prefix: systemPrefix,
        tools: toolNames,
      }),
      "utf8",
    )
    .digest("hex");
}

function interpretBackendHealth(
  engine: BackendEngine,
  statusCode: number,
  bodyText: string,
): { ready: boolean; busy: boolean; error: string | null } {
  if (statusCode < 200 || statusCode >= 300) {
    return { ready: false, busy: false, error: `HTTP ${statusCode}` };
  }

  const trimmed = bodyText.trim();
  if (trimmed.length === 0) {
    return { ready: true, busy: false, error: null };
  }

  let parsed: Record<string, unknown> | null = null;
  try {
    const val = JSON.parse(trimmed) as unknown;
    if (val && typeof val === "object" && !Array.isArray(val)) {
      parsed = val as Record<string, unknown>;
    }
  } catch {
    // Plain text "ok" or similar is valid for /health or /ready.
    if (/^(ok|ready)$/i.test(trimmed)) {
      return { ready: true, busy: false, error: null };
    }
    return { ready: engine !== "ollama", busy: false, error: null };
  }

  if (!parsed) {
    return { ready: true, busy: false, error: null };
  }

  if (engine === "splash") {
    if (parsed.ok === false || parsed.ready === false) {
      return { ready: false, busy: Boolean(parsed.busy), error: "splash not ready" };
    }
    const status = typeof parsed.status === "string" ? parsed.status.toLowerCase() : "";
    if (status === "loading" || status === "error" || status === "unhealthy") {
      return { ready: false, busy: false, error: `splash status=${status}` };
    }
    return { ready: true, busy: parsed.busy === true, error: null };
  }

  if (engine === "llama-server") {
    const status = typeof parsed.status === "string" ? parsed.status.toLowerCase() : "";
    if (status === "loading model" || status === "error") {
      return { ready: false, busy: false, error: `llama-server status=${status}` };
    }
    if (status === "no slot available") {
      return { ready: true, busy: true, error: null };
    }
    return { ready: true, busy: parsed.busy === true, error: null };
  }

  // ollama: /api/tags returns { models: [...] }, /v1/models returns { data: [...] }
  if (Array.isArray(parsed.models) || Array.isArray(parsed.data)) {
    return { ready: true, busy: false, error: null };
  }
  if (parsed.ok === false) {
    return { ready: false, busy: false, error: "ollama not ready" };
  }
  return { ready: true, busy: false, error: null };
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  if (res.headersSent || res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...(extraHeaders ?? {}),
  });
  res.end(body);
}

async function readRequestBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return await new Promise<Buffer>((resolveBuf, rejectBuf) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      rejectBuf(err);
    };

    req.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        fail(Object.assign(new Error("payload_too_large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolveBuf(Buffer.concat(chunks));
    });
    req.on("error", (err) => fail(err));
  });
}

export function createFleetRouter(options: FleetRouterOptions): FleetRouter {
  const expectedDigest = resolveExpectedTokenDigest(options);
  if (!Array.isArray(options.peers) || options.peers.length === 0) {
    throw new Error("createFleetRouter requires at least one peer.");
  }

  const seenNodes = new Set<string>();
  const resolvedPeers: ResolvedPeerConfig[] = options.peers.map((peer) => {
    const validated = validatePeerConfig(peer);
    if (seenNodes.has(validated.node)) {
      throw new Error(`Duplicate peer node ID "${validated.node}"`);
    }
    seenNodes.add(validated.node);
    return validated;
  });

  const limits = {
    streamIdleMs: normalizePositiveInt(options.limits?.streamIdleMs, 30_000, "streamIdleMs"),
    streamTotalMs: normalizePositiveInt(options.limits?.streamTotalMs, 300_000, "streamTotalMs"),
    replyTotalMs: normalizePositiveInt(options.limits?.replyTotalMs, 180_000, "replyTotalMs"),
    probeIntervalMs: normalizePositiveInt(options.limits?.probeIntervalMs, 5_000, "probeIntervalMs"),
    probeTimeoutMs: normalizePositiveInt(options.limits?.probeTimeoutMs, 4_000, "probeTimeoutMs"),
    staleAfterMs: normalizePositiveInt(options.limits?.staleAfterMs, 15_000, "staleAfterMs"),
    maxBodyBytes: normalizePositiveInt(options.limits?.maxBodyBytes, 8 * 1024 * 1024, "maxBodyBytes"),
    prefixAffinityTtlMs: normalizePositiveInt(
      options.limits?.prefixAffinityTtlMs,
      600_000,
      "prefixAffinityTtlMs",
    ),
    prefixAffinityMaxEntries: normalizePositiveInt(
      options.limits?.prefixAffinityMaxEntries,
      1024,
      "prefixAffinityMaxEntries",
    ),
  };

  const now = options.now ?? (() => Date.now());
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const routerId = options.routerId ?? "murakumo-fleet-router";
  const bindHost = options.host ?? "127.0.0.1";
  const bindPort = options.port ?? 0;
  const defaultTierPolicy: DefaultTierPolicy = options.defaultTierPolicy ?? "any";
  if (!VALID_TIER_POLICIES.has(defaultTierPolicy)) {
    throw new Error(`Invalid defaultTierPolicy "${String(defaultTierPolicy)}"`);
  }
  const kekkaiSelfNodeId = options.kekkaiGate?.selfNodeId?.trim() || routerId;
  const kekkaiTracker = new KekkaiGateTracker(options.kekkaiGate, now);

  const states = new Map<string, PeerRuntimeState>();
  for (const peer of resolvedPeers) {
    states.set(peer.node, {
      config: peer,
      ready: false,
      upstreamBusy: false,
      inflight: 0,
      lastHealthyAt: 0,
      lastProbeAt: 0,
      lastError: null,
    });
  }

  const affinity = new Map<string, AffinityEntry>();
  let rrCursor = 0;
  let probeTimer: ReturnType<typeof setInterval> | null = null;
  let probing = false;

  function recordAffinity(key: string | null, node: string): void {
    if (!key) return;
    if (affinity.has(key)) {
      affinity.delete(key);
    }
    affinity.set(key, { node, updatedAt: now() });
    while (affinity.size > limits.prefixAffinityMaxEntries) {
      const oldestKey = affinity.keys().next().value;
      if (oldestKey === undefined) break;
      affinity.delete(oldestKey);
    }
  }

  function lookupAffinity(key: string | null): string | null {
    if (!key) return null;
    const entry = affinity.get(key);
    if (!entry) return null;
    if (now() - entry.updatedAt > limits.prefixAffinityTtlMs) {
      affinity.delete(key);
      return null;
    }
    return entry.node;
  }

  function isKekkaiAllowed(nodeId: string): boolean {
    return kekkaiTracker.evaluateNode(nodeId).allowed;
  }

  function isFreshReady(state: PeerRuntimeState, ts: number): boolean {
    return (
      state.config.enabled &&
      isKekkaiAllowed(state.config.node) &&
      state.ready &&
      state.lastHealthyAt > 0 &&
      ts - state.lastHealthyAt <= limits.staleAfterMs
    );
  }

  function isBusy(state: PeerRuntimeState): boolean {
    return state.upstreamBusy || state.inflight >= state.config.maxConcurrent;
  }

  async function probePeer(state: PeerRuntimeState): Promise<void> {
    if (!state.config.enabled) {
      state.ready = false;
      state.upstreamBusy = false;
      state.lastProbeAt = now();
      state.lastError = "disabled";
      return;
    }
    const gateVerdict = kekkaiTracker.evaluateNode(state.config.node);
    if (!gateVerdict.allowed) {
      state.ready = false;
      state.upstreamBusy = false;
      state.lastProbeAt = now();
      state.lastError = `kekkai_excluded:${gateVerdict.reason}`;
      return;
    }
    const probeUrl = `${state.config.baseUrl}${state.config.healthPath}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("probe_timeout")), limits.probeTimeoutMs);
    try {
      const probeHeaders: Record<string, string> = {
        accept: "application/json, text/plain;q=0.9, */*;q=0.1",
      };
      if (state.config.transport === "kekkai-http") {
        probeHeaders["x-kekkai-peer"] = kekkaiSelfNodeId;
      }
      const resp = await fetchImpl(probeUrl, {
        method: "GET",
        headers: probeHeaders,
        signal: controller.signal,
      });
      const text = await resp.text();
      const verdict = interpretBackendHealth(state.config.engine, resp.status, text);
      const ts = now();
      state.lastProbeAt = ts;
      state.ready = verdict.ready;
      state.upstreamBusy = verdict.busy;
      state.lastError = verdict.error;
      if (verdict.ready) {
        state.lastHealthyAt = ts;
      }
    } catch (err) {
      state.lastProbeAt = now();
      state.ready = false;
      state.upstreamBusy = false;
      state.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
  }

  async function probeOnce(): Promise<void> {
    if (probing) return;
    probing = true;
    try {
      await Promise.allSettled(Array.from(states.values()).map((state) => probePeer(state)));
    } finally {
      probing = false;
    }
  }

  function getHealthReport(): { statusCode: number; body: FleetHealthResponse } {
    const ts = now();
    const peersOut: Record<string, PeerHealthReport> = {};
    const excludedNodes: Array<{ node: string; reason: string }> = [];
    const gateLoad = kekkaiTracker.getLoadResult();
    let authorizedCount = 0;
    let readyCount = 0;

    for (const [node, state] of states.entries()) {
      if (!state.config.enabled) continue;
      const verdict = kekkaiTracker.evaluateNode(node);
      if (verdict.allowed) {
        authorizedCount++;
      } else {
        excludedNodes.push({ node, reason: verdict.reason });
      }
      const freshReady = isFreshReady(state, ts);
      const busy = isBusy(state);
      if (freshReady) readyCount++;

      const lanes: Record<string, PeerLaneHealth> = {};
      if (state.config.models.length === 1) {
        lanes[state.config.laneName] = {
          model: state.config.models[0]!,
          kind: state.config.kind,
          ready: freshReady,
          busy,
          context: state.config.maxContext,
        };
      } else {
        for (const model of state.config.models) {
          lanes[`${state.config.laneName}:${model}`] = {
            model,
            kind: state.config.kind,
            ready: freshReady,
            busy,
            context: state.config.maxContext,
          };
        }
      }

      peersOut[node] = {
        at: state.lastHealthyAt,
        hardwareClass: state.config.hardwareClass,
        engine: state.config.engine,
        transport: state.config.transport,
        tier: state.config.tier,
        lanes,
      };
    }

    return {
      statusCode: readyCount > 0 ? 200 : 503,
      body: {
        admission: "node-owned",
        router: routerId,
        defaultTierPolicy,
        kekkaiGate: {
          enabled: kekkaiTracker.isEnabled(),
          snapshotValid: gateLoad.valid,
          authorizedCount,
          excludedNodes,
        },
        peers: peersOut,
      },
    };
  }

  function selectCandidate(
    model: string,
    affinityKey: string | null,
    preferredTier?: BackendTier,
    strictTier?: boolean,
  ): { state: PeerRuntimeState; affinityHit: boolean } | null {
    const ts = now();
    let candidates = Array.from(states.values()).filter(
      (state) =>
        isFreshReady(state, ts) &&
        !isBusy(state) &&
        state.config.models.includes(model),
    );

    if (candidates.length === 0) return null;

    if (preferredTier) {
      const tierMatches = candidates.filter((c) => c.config.tier === preferredTier);
      if (tierMatches.length > 0) {
        candidates = tierMatches;
      } else if (strictTier) {
        return null;
      }
    }

    const pinnedNode = lookupAffinity(affinityKey);
    if (pinnedNode) {
      const hit = candidates.find((c) => c.config.node === pinnedNode);
      if (hit) return { state: hit, affinityHit: true };
    }

    const picked = candidates[rrCursor % candidates.length]!;
    rrCursor = (rrCursor + 1) % 1_000_000_000;
    return { state: picked, affinityHit: false };
  }

  async function proxyInferenceRequest(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: "/v1/chat/completions" | "/v1/responses",
  ): Promise<void> {
    let rawBody: Buffer;
    try {
      rawBody = await readRequestBody(req, limits.maxBodyBytes);
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode ?? 400;
      sendJson(res, code, { error: code === 413 ? "payload_too_large" : "invalid_body" });
      return;
    }

    let parsedBody: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody.toString("utf8")) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        sendJson(res, 400, { error: "invalid_json" });
        return;
      }
      parsedBody = parsed as Record<string, unknown>;
    } catch {
      sendJson(res, 400, { error: "invalid_json" });
      return;
    }

    const model = typeof parsedBody.model === "string" ? parsedBody.model.trim() : "";
    if (!model) {
      sendJson(res, 400, { error: "missing_model" });
      return;
    }

    const tierHeader = req.headers["x-murakumo-tier"];
    const explicitTier =
      typeof tierHeader === "string" && VALID_TIERS.has(tierHeader as BackendTier)
        ? (tierHeader as BackendTier)
        : undefined;
    let preferredTier: BackendTier | undefined = explicitTier;
    let strictTier = req.headers["x-murakumo-tier-strict"] === "true";

    if (!explicitTier) {
      if (defaultTierPolicy === "strict-interactive-default") {
        const hasInteractiveAuthorizedForModel = resolvedPeers.some(
          (p) =>
            p.enabled &&
            p.tier === "interactive" &&
            p.models.includes(model) &&
            isKekkaiAllowed(p.node),
        );
        if (hasInteractiveAuthorizedForModel) {
          preferredTier = "interactive";
          strictTier = true;
        }
      } else if (defaultTierPolicy === "prefer-interactive") {
        preferredTier = "interactive";
      }
    }

    const prefixHeader =
      typeof req.headers["x-murakumo-prefix-key"] === "string"
        ? req.headers["x-murakumo-prefix-key"]
        : undefined;
    const affinityScope: BackendTier | "any" = preferredTier ?? "any";
    const affinityKey = computePrefixAffinityKey(model, parsedBody, affinityScope, prefixHeader);
    const selected = selectCandidate(model, affinityKey, preferredTier, strictTier);
    if (!selected) {
      sendJson(
        res,
        503,
        { error: "no_ready_capacity", executed: false, model },
        { "retry-after": "5" },
      );
      return;
    }
    const chosen = selected.state;
    const affinityStatus =
      affinityKey === null ? "none" : selected.affinityHit ? "hit" : "miss";

    chosen.inflight += 1;
    recordAffinity(affinityKey, chosen.config.node);

    const isRequestedStream = parsedBody.stream === true;
    const upstreamUrl = `${chosen.config.baseUrl}${pathname}`;
    const controller = new AbortController();
    let timeoutReason: "stream_idle_timeout" | "stream_total_timeout" | "reply_timeout" | null = null;

    const totalLimitMs = isRequestedStream ? limits.streamTotalMs : limits.replyTotalMs;
    const totalTimer = setTimeout(() => {
      timeoutReason = isRequestedStream ? "stream_total_timeout" : "reply_timeout";
      controller.abort(new Error(timeoutReason));
    }, totalLimitMs);

    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const resetIdleTimer = () => {
      if (idleTimer !== null) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        timeoutReason = "stream_idle_timeout";
        controller.abort(new Error("stream_idle_timeout"));
      }, limits.streamIdleMs);
    };
    if (isRequestedStream) {
      resetIdleTimer();
    }

    const onClientClose = () => {
      if (!res.writableEnded) {
        controller.abort(new Error("client_disconnected"));
      }
    };
    res.on("close", onClientClose);

    const murakumoHeaders: Record<string, string> = {
      "x-murakumo-node": chosen.config.node,
      "x-murakumo-hardware-class": chosen.config.hardwareClass,
      "x-murakumo-engine": chosen.config.engine,
      "x-murakumo-tier": chosen.config.tier,
      "x-murakumo-prefix-affinity": affinityStatus,
      "x-murakumo-kekkai-gate": kekkaiTracker.isEnabled() ? "authorized" : "disabled",
      "cache-control": "no-store",
    };

    try {
      const upstreamHeaders: Record<string, string> = {
        "content-type": "application/json",
        accept: isRequestedStream ? "text/event-stream, application/json" : "application/json",
      };
      if (chosen.config.transport === "kekkai-http") {
        upstreamHeaders["x-kekkai-peer"] = kekkaiSelfNodeId;
      }

      const upstreamResp = await fetchImpl(upstreamUrl, {
        method: "POST",
        headers: upstreamHeaders,
        body: rawBody,
        signal: controller.signal,
      });

      const contentType = upstreamResp.headers.get("content-type") ?? "application/json; charset=utf-8";
      const isStreamResponse = isRequestedStream || contentType.toLowerCase().includes("text/event-stream");

      if (isStreamResponse && upstreamResp.body) {
        resetIdleTimer();
        res.writeHead(upstreamResp.status, {
          "content-type": contentType,
          ...murakumoHeaders,
        });

        const reader = upstreamResp.body.getReader();
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            resetIdleTimer();
            if (value && value.byteLength > 0) {
              res.write(value);
            }
          }
          if (!res.writableEnded) {
            res.end();
          }
        } catch {
          try {
            await reader.cancel();
          } catch {
            // ignore reader cancel failure
          }
          if (!res.writableEnded) {
            if (timeoutReason) {
              res.write(`event: error\ndata: ${JSON.stringify({ error: timeoutReason, node: chosen.config.node })}\n\n`);
            }
            res.end();
          }
        } finally {
          reader.releaseLock();
        }
      } else {
        const respBuf = Buffer.from(await upstreamResp.arrayBuffer());
        res.writeHead(upstreamResp.status, {
          "content-type": contentType,
          "content-length": String(respBuf.byteLength),
          ...murakumoHeaders,
        });
        res.end(respBuf);
      }
    } catch (err) {
      if (!res.headersSent) {
        if (timeoutReason) {
          sendJson(
            res,
            504,
            { error: timeoutReason, node: chosen.config.node, hardwareClass: chosen.config.hardwareClass },
            murakumoHeaders,
          );
        } else {
          sendJson(
            res,
            502,
            {
              error: "upstream_failed",
              detail: err instanceof Error ? err.message : String(err),
              node: chosen.config.node,
              hardwareClass: chosen.config.hardwareClass,
            },
            murakumoHeaders,
          );
        }
      } else if (!res.writableEnded) {
        res.end();
      }
    } finally {
      clearTimeout(totalTimer);
      if (idleTimer !== null) clearTimeout(idleTimer);
      res.off("close", onClientClose);
      chosen.inflight = Math.max(0, chosen.inflight - 1);
    }
  }

  const server = createServer((req, res) => {
    void (async () => {
      if (!verifyBearerTokenDigest(req.headers.authorization, expectedDigest)) {
        sendJson(res, 401, { error: "unauthorized" }, { "www-authenticate": "Bearer" });
        return;
      }

      const rawUrl = req.url ?? "/";
      let pathname: string;
      try {
        pathname = new URL(rawUrl, "http://127.0.0.1").pathname;
      } catch {
        sendJson(res, 400, { error: "invalid_url" });
        return;
      }

      if (pathname === "/health") {
        if (req.method !== "GET") {
          sendJson(res, 405, { error: "method_not_allowed" });
          return;
        }
        const report = getHealthReport();
        sendJson(res, report.statusCode, report.body);
        return;
      }

      if (pathname === "/v1/chat/completions" || pathname === "/v1/responses") {
        if (req.method !== "POST") {
          sendJson(res, 405, { error: "method_not_allowed" });
          return;
        }
        await proxyInferenceRequest(req, res, pathname);
        return;
      }

      sendJson(res, 404, { error: "not_found" });
    })();
  });

  return {
    server,
    peers: resolvedPeers,
    async start(): Promise<{ host: string; port: number; url: string }> {
      await probeOnce();
      if (options.autoProbe !== false) {
        probeTimer = setInterval(() => {
          void probeOnce();
        }, limits.probeIntervalMs);
        probeTimer.unref();
      }
      await new Promise<void>((resolveListen, rejectListen) => {
        server.once("error", rejectListen);
        server.listen(bindPort, bindHost, () => {
          server.off("error", rejectListen);
          resolveListen();
        });
      });
      const addr = server.address() as AddressInfo;
      return {
        host: addr.address,
        port: addr.port,
        url: `http://${addr.address}:${addr.port}`,
      };
    },
    async close(): Promise<void> {
      if (probeTimer !== null) {
        clearInterval(probeTimer);
        probeTimer = null;
      }
      if (!server.listening) return;
      server.closeIdleConnections?.();
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => {
          if (err) rejectClose(err);
          else resolveClose();
        });
      });
    },
    probeOnce,
    getHealthReport,
  };
}
