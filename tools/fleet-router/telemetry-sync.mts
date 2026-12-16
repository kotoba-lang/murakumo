#!/usr/bin/env node
/**
 * ADR 0054 C2 — Usage Reporter -> cloud-murakumo `updateFleetNodeTelemetry` OSDK Sync Bridge.
 *
 * Bridges signed `awai.murakumo.device-usage-report.v1` snapshots (emitted by
 * `network-awai/awai-os` `apps/murakumo/node/usage-reporter.mts`) to the
 * `network-awai/cloud-murakumo` Palantir OSDK `update-fleet-node-telemetry` action
 * (`murakumo.fleet-node.telemetry.update` on `MurakumoFleetNode`).
 *
 * Security & Fail-Closed Guarantees:
 *   - Verifies Ed25519 signature over exact UTF-8 bytes `${REPORT_SCHEMA}\n${payload}`
 *     against raw 32-byte base64url public key (optional pinned key match).
 *   - Enforces payload size cap (<= 16 KiB) and timestamp freshness window.
 *   - Mirrors `cloud-murakumo/osdk/semantic-view.mts` fail-closed preflight rules:
 *     nodeId regex, gatewayBinding regex, PHI isolation (`pc-7735hs-awai-os` requires
 *     `phiIsolationVerified === true`), Vulkan verification for GPU-tier live nodes,
 *     and model storage footprint fit (`userdataFreeGib >= requiredStorageGib`).
 *   - Strict two-phase OSDK execution (`VALIDATE_ONLY` -> `VALIDATE_AND_EXECUTE`).
 *   - Loopback-only OSDK origin guard (`http://127.0.0.1:<port>`) and zero secret
 *     custody or secret emission in payloads, audit logs, or errors (ADR-0093).
 *
 * Pure typed Node 24+ TypeScript (.mts), zero external dependencies.
 */
import { createPublicKey, timingSafeEqual, verify } from "node:crypto";
import type { PeerHealthReport } from "./router.mts";

export const USAGE_REPORT_SCHEMA = "awai.murakumo.device-usage-report.v1" as const;
export const DEVICE_USAGE_SCHEMA = "awai.murakumo.device-usage.v1" as const;
export const MAX_USAGE_REPORT_BYTES = 16_384;
export const DEFAULT_MAX_REPORT_AGE_MS = 120_000;
export const DEFAULT_MAX_FUTURE_SKEW_MS = 5_000;

export const MURAKUMO_ONTOLOGY_API_NAME = "awai-murakumo" as const;
export const UPDATE_FLEET_NODE_TELEMETRY_ACTION = "update-fleet-node-telemetry" as const;
export const UPDATE_FLEET_NODE_TELEMETRY_NOUN_VERB = "murakumo.fleet-node.telemetry.update" as const;

export type UsageNodeKind = "mac" | "7735hs-awai-os" | "7735hs-linux";
export type UsageEngineStatus = "serving" | "loading" | "none" | "not-configured" | "unknown";

export interface LoadedModelUsage {
  model: string;
  context: number;
  state: "idle" | "busy";
  "since-ms": number;
}

export interface VulkanSnapshot {
  "render-node": boolean;
  driver: string | null;
  ready: boolean;
}

export interface DeviceUsageSnapshot {
  schema: typeof DEVICE_USAGE_SCHEMA;
  device: string;
  kind: UsageNodeKind;
  "model-name": string | null;
  "observed-at-ms": number;
  ram: { total: number | null; used: number | null };
  "cpu-percent": number | null;
  "gpu-percent": number | null;
  disk: { free: number | null; total: number | null };
  engine: UsageEngineStatus;
  loaded: LoadedModelUsage | null;
  vulkan?: VulkanSnapshot;
}

export interface SignedUsageReport {
  schema: typeof USAGE_REPORT_SCHEMA;
  payload: string;
  key: string;
  signature: string;
}

export type OsdkHardwareClass = "mac-mini-m4" | "pc-7735hs-awai-os" | "pc-7735hs-linux";
export type OsdkOsFamily = "macos" | "awai-os" | "linux";
export type OsdkGpuBackend = "metal" | "vulkan" | "cpu";
export type OsdkReadinessStatus = "declared" | "live" | "degraded" | "draining" | "drained";

export interface UpdateFleetNodeTelemetryParams {
  objectToModifyParameter: string;
  hardwareClass: OsdkHardwareClass;
  osFamily: OsdkOsFamily;
  gpuBackend: OsdkGpuBackend;
  ramGib: number;
  userdataFreeGib: number;
  engineKind: string;
  transportKind: string;
  servedModelsJson: string;
  phiIsolationVerified: boolean;
  vulkanVerified: boolean;
  readinessStatus: OsdkReadinessStatus;
  gatewayBinding: string;
  updatedAt: string;
}

export interface TelemetryMappingContext {
  gatewayBinding: string;
  transportKind?: "kekkai-noise-ik" | "cloudflare-vpc" | "direct-lan-http" | "ssh-tunnel" | "local";
  engineKindOverride?: string;
  phiIsolationVerified?: boolean;
  fallbackServedModels?: readonly string[];
  requiredModelGib?: number;
  peerHealth?: PeerHealthReport;
  /** If true, throws when a serving node fails live storage/Vulkan gates instead of degrading. */
  strictLiveAdmission?: boolean;
}

export interface VerifiedUsageReport {
  publicKeyB64Url: string;
  snapshot: DeviceUsageSnapshot;
  observedAtIso: string;
  ageMs: number;
}

export type TelemetrySyncMode = "VALIDATE_ONLY" | "VALIDATE_AND_EXECUTE";

export interface TelemetrySyncAuditEntry {
  phase: "validate" | "execute";
  actionApiName: typeof UPDATE_FLEET_NODE_TELEMETRY_ACTION;
  nounVerb: typeof UPDATE_FLEET_NODE_TELEMETRY_NOUN_VERB;
  nodeId: string;
  readinessStatus: OsdkReadinessStatus;
  result: string;
  recordedAt: string;
}

export interface TelemetrySyncOptions {
  mode: TelemetrySyncMode;
  osdkEndpoint: string;
  ontologyRid: string;
  authToken?: string;
  expectedPublicKeyB64Url?: string;
  maxReportAgeMs?: number;
  maxFutureSkewMs?: number;
  now?: () => number;
  fetchImpl?: typeof fetch;
  onAudit?: (entry: TelemetrySyncAuditEntry) => void;
}

export interface TelemetrySyncResult {
  mode: TelemetrySyncMode;
  ontologyApiName: typeof MURAKUMO_ONTOLOGY_API_NAME;
  actionApiName: typeof UPDATE_FLEET_NODE_TELEMETRY_ACTION;
  nounVerb: typeof UPDATE_FLEET_NODE_TELEMETRY_NOUN_VERB;
  nodeId: string;
  verifiedPublicKeyB64Url: string;
  parameters: UpdateFleetNodeTelemetryParams;
  validation: { result: string; raw: unknown };
  execution: { executed: boolean; raw: unknown } | null;
  degradedReasons: string[];
}

export const MURAKUMO_MODEL_MIN_STORAGE_GIB: Readonly<Record<string, number>> = Object.freeze({
  "qwen4-35b-a3b": 24,
  mishima: 18,
  "qwen3-vl-2b-instruct": 4,
  "qwen3.8-27b-uncensored": 20,
  "murakumo-edge": 8,
  "murakumo-27b": 20,
  "qwen3-8b-q4_k_m": 6,
});

export const DEFAULT_MODEL_MIN_STORAGE_GIB = 4;

const FLEET_NODE_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const GATEWAY_BINDING_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const ONTOLOGY_RID_RE = /^ri\.ontology\.[\w.-]+\.ontology\.[\w-]+$/;

// DER SubjectPublicKeyInfo prefix for raw 32-byte Ed25519 public key (RFC 8410)
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const FORBIDDEN_SECRET_KEYS = new Set([
  "privatekey",
  "seedphrase",
  "mnemonic",
  "walletsecret",
  "signingkey",
  "authorization",
  "bearertoken",
  "token",
  "secret",
  "password",
  "apikey",
]);

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function assertNoSecretKeys(obj: unknown, pathPrefix = ""): void {
  if (!obj || typeof obj !== "object") return;
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      assertNoSecretKeys(obj[i], `${pathPrefix}[${i}]`);
    }
    return;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const normalized = k.toLowerCase().replace(/[-_]/g, "");
    if (FORBIDDEN_SECRET_KEYS.has(normalized)) {
      throw new Error(`ADR0093_FORBIDDEN_SECRET_FIELD: ${pathPrefix ? `${pathPrefix}.` : ""}${k}`);
    }
    if (typeof v === "object" && v !== null) {
      assertNoSecretKeys(v, pathPrefix ? `${pathPrefix}.${k}` : k);
    }
  }
}

export function assertLoopbackOsdkOrigin(rawEndpoint: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawEndpoint);
  } catch {
    throw new Error("OSDK_INVALID_ENDPOINT_URL");
  }
  if (
    parsed.protocol !== "http:" ||
    parsed.hostname !== "127.0.0.1" ||
    !parsed.port ||
    parsed.username ||
    parsed.password ||
    parsed.hash
  ) {
    throw new Error("OSDK_NON_LOOPBACK_REFUSED");
  }
  const portNum = Number(parsed.port);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new Error("OSDK_INVALID_ENDPOINT_PORT");
  }
  return parsed.origin;
}

export function ed25519KeyFromBase64Url(rawKeyB64Url: string) {
  if (typeof rawKeyB64Url !== "string" || !/^[A-Za-z0-9_-]{43,44}$/.test(rawKeyB64Url)) {
    throw new Error("USAGE_REPORT_INVALID_PUBLIC_KEY_FORMAT");
  }
  const rawBytes = Buffer.from(rawKeyB64Url, "base64url");
  if (rawBytes.length !== 32) {
    throw new Error("USAGE_REPORT_INVALID_PUBLIC_KEY_LENGTH");
  }
  const spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, rawBytes]);
  return createPublicKey({ key: spkiDer, format: "der", type: "spki" });
}

/**
 * Verifies a signed `awai.murakumo.device-usage-report.v1` envelope emitted by
 * `apps/murakumo/node/usage-reporter.mts`.
 */
export function verifySignedUsageReport(
  report: SignedUsageReport,
  options?: {
    expectedPublicKeyB64Url?: string;
    nowMs?: number;
    maxReportAgeMs?: number;
    maxFutureSkewMs?: number;
  },
): VerifiedUsageReport {
  if (!report || typeof report !== "object") {
    throw new Error("USAGE_REPORT_INVALID_OBJECT");
  }
  if (report.schema !== USAGE_REPORT_SCHEMA) {
    throw new Error(`USAGE_REPORT_UNSUPPORTED_SCHEMA: ${String(report.schema)}`);
  }
  if (typeof report.payload !== "string" || report.payload.length === 0) {
    throw new Error("USAGE_REPORT_EMPTY_PAYLOAD");
  }
  if (Buffer.byteLength(report.payload, "utf8") > MAX_USAGE_REPORT_BYTES) {
    throw new Error("USAGE_REPORT_PAYLOAD_TOO_LARGE");
  }
  if (typeof report.signature !== "string" || report.signature.length === 0) {
    throw new Error("USAGE_REPORT_MISSING_SIGNATURE");
  }

  if (options?.expectedPublicKeyB64Url !== undefined) {
    const expectedBuf = Buffer.from(options.expectedPublicKeyB64Url, "utf8");
    const actualBuf = Buffer.from(report.key ?? "", "utf8");
    if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
      throw new Error("USAGE_REPORT_UNTRUSTED_KEY");
    }
  }

  const pubKey = ed25519KeyFromBase64Url(report.key);
  const sigBytes = Buffer.from(report.signature, "base64url");
  if (sigBytes.length !== 64) {
    throw new Error("USAGE_REPORT_INVALID_SIGNATURE_LENGTH");
  }
  const signedMessage = Buffer.from(`${USAGE_REPORT_SCHEMA}\n${report.payload}`, "utf8");
  const ok = verify(null, signedMessage, pubKey, sigBytes);
  if (!ok) {
    throw new Error("USAGE_REPORT_SIGNATURE_MISMATCH");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(report.payload);
  } catch {
    throw new Error("USAGE_REPORT_INVALID_JSON_PAYLOAD");
  }
  assertNoSecretKeys(parsed, "payload");

  const snap = parsed as DeviceUsageSnapshot;
  if (!snap || typeof snap !== "object" || snap.schema !== DEVICE_USAGE_SCHEMA) {
    throw new Error("USAGE_SNAPSHOT_INVALID_SCHEMA");
  }
  if (!FLEET_NODE_ID_RE.test(String(snap.device ?? ""))) {
    throw new Error("MURAKUMO_INVALID_NODE_ID");
  }
  if (snap.kind !== "mac" && snap.kind !== "7735hs-awai-os" && snap.kind !== "7735hs-linux") {
    throw new Error(`USAGE_SNAPSHOT_UNSUPPORTED_KIND: ${String(snap.kind)}`);
  }

  const observedAtMs = snap["observed-at-ms"];
  if (typeof observedAtMs !== "number" || !Number.isFinite(observedAtMs) || observedAtMs <= 0) {
    throw new Error("USAGE_SNAPSHOT_INVALID_OBSERVED_AT");
  }
  const nowMs = options?.nowMs ?? Date.now();
  const maxAgeMs = options?.maxReportAgeMs ?? DEFAULT_MAX_REPORT_AGE_MS;
  const maxFutureSkewMs = options?.maxFutureSkewMs ?? DEFAULT_MAX_FUTURE_SKEW_MS;
  const ageMs = nowMs - observedAtMs;
  if (ageMs > maxAgeMs) {
    throw new Error(`USAGE_SNAPSHOT_STALE: ageMs=${ageMs} > maxAgeMs=${maxAgeMs}`);
  }
  if (ageMs < -maxFutureSkewMs) {
    throw new Error(`USAGE_SNAPSHOT_FUTURE_SKEW: skewMs=${Math.abs(ageMs)} > maxFutureSkewMs=${maxFutureSkewMs}`);
  }

  return {
    publicKeyB64Url: report.key,
    snapshot: snap,
    observedAtIso: new Date(observedAtMs).toISOString(),
    ageMs,
  };
}

export function computeRequiredStorageGibForModels(
  models: readonly string[],
  requiredModelGib?: number,
): number {
  let summed = 0;
  for (const m of models) {
    summed += MURAKUMO_MODEL_MIN_STORAGE_GIB[m] ?? DEFAULT_MODEL_MIN_STORAGE_GIB;
  }
  const explicit =
    requiredModelGib !== undefined && Number.isFinite(requiredModelGib) && requiredModelGib > 0
      ? requiredModelGib
      : 0;
  return Math.max(summed, explicit);
}

/**
 * Translates a verified `DeviceUsageSnapshot` (plus optional router `PeerHealthReport`)
 * into a strictly validated `cloud-murakumo` `updateFleetNodeTelemetry` OSDK payload.
 */
export function mapUsageSnapshotToOsdkTelemetryParams(
  snapshot: DeviceUsageSnapshot,
  context: TelemetryMappingContext,
): { parameters: UpdateFleetNodeTelemetryParams; degradedReasons: string[] } {
  if (!FLEET_NODE_ID_RE.test(snapshot.device)) {
    throw new Error("MURAKUMO_INVALID_NODE_ID");
  }
  if (!GATEWAY_BINDING_RE.test(context.gatewayBinding)) {
    throw new Error("MURAKUMO_INVALID_GATEWAY_BINDING");
  }

  let hardwareClass: OsdkHardwareClass;
  let osFamily: OsdkOsFamily;
  let gpuBackend: OsdkGpuBackend;
  let defaultEngineKind: string;

  if (snapshot.kind === "mac") {
    hardwareClass = "mac-mini-m4";
    osFamily = "macos";
    gpuBackend = "metal";
    defaultEngineKind = "splash";
  } else if (snapshot.kind === "7735hs-awai-os") {
    hardwareClass = "pc-7735hs-awai-os";
    osFamily = "awai-os";
    gpuBackend = snapshot.vulkan?.ready ? "vulkan" : "cpu";
    defaultEngineKind = "llama-cpp";
  } else {
    hardwareClass = "pc-7735hs-linux";
    osFamily = "linux";
    gpuBackend = snapshot.vulkan?.ready ? "vulkan" : "cpu";
    defaultEngineKind = "llama-cpp";
  }

  const phiIsolationVerified = context.phiIsolationVerified === true;
  if (hardwareClass === "pc-7735hs-awai-os" && !phiIsolationVerified) {
    throw new Error("MURAKUMO_PHI_ISOLATION_REQUIRED");
  }

  const ramTotalBytes = snapshot.ram?.total;
  if (typeof ramTotalBytes !== "number" || !Number.isFinite(ramTotalBytes) || ramTotalBytes <= 0) {
    throw new Error("MURAKUMO_INVALID_RAM_GIB");
  }
  const diskFreeBytes = snapshot.disk?.free;
  if (typeof diskFreeBytes !== "number" || !Number.isFinite(diskFreeBytes) || diskFreeBytes < 0) {
    throw new Error("MURAKUMO_INVALID_USERDATA_FREE_GIB");
  }

  const ramGib = round2(ramTotalBytes / 1024 ** 3);
  const userdataFreeGib = round2(diskFreeBytes / 1024 ** 3);
  if (ramGib <= 0) {
    throw new Error("MURAKUMO_INVALID_RAM_GIB");
  }

  const vulkanVerified =
    snapshot.kind === "mac"
      ? false
      : Boolean(snapshot.vulkan?.ready && snapshot.vulkan?.["render-node"]);

  const modelSet = new Set<string>();
  if (snapshot.loaded?.model && snapshot.loaded.model !== "unrecognized") {
    modelSet.add(snapshot.loaded.model.trim());
  }
  if (context.peerHealth) {
    for (const lane of Object.values(context.peerHealth.lanes)) {
      if (lane.ready && lane.model.trim()) {
        modelSet.add(lane.model.trim());
      }
    }
  }
  if (modelSet.size === 0 && context.fallbackServedModels) {
    for (const m of context.fallbackServedModels) {
      if (m.trim()) modelSet.add(m.trim());
    }
  }
  const servedModels = [...modelSet].sort();
  const requiredStorageGib = computeRequiredStorageGibForModels(servedModels, context.requiredModelGib);

  const degradedReasons: string[] = [];
  let readinessStatus: OsdkReadinessStatus;

  if (snapshot.engine === "serving") {
    if (servedModels.length === 0) {
      degradedReasons.push("no_recognized_served_model");
    }
    if (userdataFreeGib < requiredStorageGib) {
      if (context.strictLiveAdmission) {
        throw new Error("MURAKUMO_INSUFFICIENT_USERDATA_STORAGE");
      }
      degradedReasons.push(
        `insufficient_userdata_storage:${userdataFreeGib}GiB<${requiredStorageGib}GiB`,
      );
    }
    const isVulkanGpuTier =
      (hardwareClass === "pc-7735hs-awai-os" || hardwareClass === "pc-7735hs-linux") &&
      gpuBackend !== "cpu";
    if (isVulkanGpuTier && !vulkanVerified) {
      if (context.strictLiveAdmission) {
        throw new Error("MURAKUMO_VULKAN_VERIFICATION_REQUIRED");
      }
      degradedReasons.push("vulkan_verification_required");
    }
    readinessStatus = degradedReasons.length === 0 ? "live" : "degraded";
  } else if (snapshot.engine === "loading") {
    degradedReasons.push("engine_loading");
    readinessStatus = "degraded";
  } else if (snapshot.engine === "none" || snapshot.engine === "not-configured") {
    readinessStatus = "declared";
  } else {
    degradedReasons.push("engine_unknown");
    readinessStatus = "degraded";
  }

  const parameters: UpdateFleetNodeTelemetryParams = {
    objectToModifyParameter: snapshot.device,
    hardwareClass,
    osFamily,
    gpuBackend,
    ramGib,
    userdataFreeGib,
    engineKind: context.engineKindOverride ?? defaultEngineKind,
    transportKind: context.transportKind ?? "kekkai-noise-ik",
    servedModelsJson: JSON.stringify(servedModels),
    phiIsolationVerified,
    vulkanVerified,
    readinessStatus,
    gatewayBinding: context.gatewayBinding,
    updatedAt: new Date(snapshot["observed-at-ms"]).toISOString(),
  };

  assertNoSecretKeys(parameters, "parameters");
  return { parameters, degradedReasons };
}

/**
 * Executes the strict two-phase Palantir OSDK `VALIDATE_ONLY -> VALIDATE_AND_EXECUTE`
 * sync for `update-fleet-node-telemetry` on `MurakumoFleetNode`.
 *
 * Never mutates when `mode === "VALIDATE_ONLY"` or when `VALIDATE_ONLY` fails.
 * Never logs or returns `authToken`.
 */
export async function syncFleetNodeTelemetryOsdk(
  report: SignedUsageReport,
  mappingContext: TelemetryMappingContext,
  options: TelemetrySyncOptions,
): Promise<TelemetrySyncResult> {
  if (options.mode !== "VALIDATE_ONLY" && options.mode !== "VALIDATE_AND_EXECUTE") {
    throw new Error(`OSDK_UNSUPPORTED_MODE: ${String(options.mode)}`);
  }
  const endpoint = assertLoopbackOsdkOrigin(options.osdkEndpoint);
  if (!ONTOLOGY_RID_RE.test(options.ontologyRid)) {
    throw new Error("OSDK_INVALID_ONTOLOGY");
  }

  const nowFn = options.now ?? Date.now;
  const verified = verifySignedUsageReport(report, {
    expectedPublicKeyB64Url: options.expectedPublicKeyB64Url,
    nowMs: nowFn(),
    maxReportAgeMs: options.maxReportAgeMs,
    maxFutureSkewMs: options.maxFutureSkewMs,
  });

  const { parameters, degradedReasons } = mapUsageSnapshotToOsdkTelemetryParams(
    verified.snapshot,
    mappingContext,
  );

  const transport = options.fetchImpl ?? fetch;
  const actionUrl = `${endpoint}/api/v2/ontologies/${encodeURIComponent(options.ontologyRid)}/actions/${UPDATE_FLEET_NODE_TELEMETRY_ACTION}/apply`;

  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (options.authToken) {
    headers.authorization = `Bearer ${options.authToken}`;
  }

  const callApply = async (body: Record<string, unknown>): Promise<unknown> => {
    const resp = await transport(actionUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (!resp.ok) {
      throw new Error(`OSDK_ACTION_HTTP_${resp.status}`);
    }
    return resp.json();
  };

  // Phase 1: Mandatory VALIDATE_ONLY dry-run
  const validationRaw = (await callApply({
    options: { mode: "VALIDATE_ONLY" },
    parameters,
  })) as { validation?: { result?: string }; result?: string };
  const validationStatus = validationRaw?.validation?.result ?? validationRaw?.result ?? "INVALID";

  options.onAudit?.({
    phase: "validate",
    actionApiName: UPDATE_FLEET_NODE_TELEMETRY_ACTION,
    nounVerb: UPDATE_FLEET_NODE_TELEMETRY_NOUN_VERB,
    nodeId: parameters.objectToModifyParameter,
    readinessStatus: parameters.readinessStatus,
    result: validationStatus,
    recordedAt: new Date(nowFn()).toISOString(),
  });

  if (validationStatus !== "VALID") {
    throw new Error(`OSDK_VALIDATION_REJECTED: ${validationStatus}`);
  }

  if (options.mode === "VALIDATE_ONLY") {
    return {
      mode: "VALIDATE_ONLY",
      ontologyApiName: MURAKUMO_ONTOLOGY_API_NAME,
      actionApiName: UPDATE_FLEET_NODE_TELEMETRY_ACTION,
      nounVerb: UPDATE_FLEET_NODE_TELEMETRY_NOUN_VERB,
      nodeId: parameters.objectToModifyParameter,
      verifiedPublicKeyB64Url: verified.publicKeyB64Url,
      parameters,
      validation: { result: validationStatus, raw: validationRaw },
      execution: null,
      degradedReasons,
    };
  }

  // Phase 2: VALIDATE_AND_EXECUTE (reachable ONLY after passing Phase 1)
  const executionRaw = await callApply({
    options: { mode: "VALIDATE_AND_EXECUTE", returnEdits: "ALL" },
    parameters,
  });

  options.onAudit?.({
    phase: "execute",
    actionApiName: UPDATE_FLEET_NODE_TELEMETRY_ACTION,
    nounVerb: UPDATE_FLEET_NODE_TELEMETRY_NOUN_VERB,
    nodeId: parameters.objectToModifyParameter,
    readinessStatus: parameters.readinessStatus,
    result: "EXECUTED",
    recordedAt: new Date(nowFn()).toISOString(),
  });

  return {
    mode: "VALIDATE_AND_EXECUTE",
    ontologyApiName: MURAKUMO_ONTOLOGY_API_NAME,
    actionApiName: UPDATE_FLEET_NODE_TELEMETRY_ACTION,
    nounVerb: UPDATE_FLEET_NODE_TELEMETRY_NOUN_VERB,
    nodeId: parameters.objectToModifyParameter,
    verifiedPublicKeyB64Url: verified.publicKeyB64Url,
    parameters,
    validation: { result: validationStatus, raw: validationRaw },
    execution: { executed: true, raw: executionRaw },
    degradedReasons,
  };
}
