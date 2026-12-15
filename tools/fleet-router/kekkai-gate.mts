/**
 * Fail-closed Kekkai tailnet admission gate for kotoba-lang/murakumo fleet-router.
 *
 * Implements the ADR 0004 / kekkai-tailnet.edn / kekkai.netmap.signed.v2 contract:
 *   - Parses kekkai-tailnet.edn (:nodes {"<id>" {:status "authorized" :key-expiry <sec>}})
 *   - Parses kekkai.tailnet.gate.v1 JSON snapshots
 *   - Verifies kekkai.netmap.signed.v2 EDN or JSON envelopes with Ed25519 SPKI authority pinning
 *   - Enforces fail-closed default deny on missing, unreadable, unverified, non-authorized, or expired peers
 */
import { createPublicKey, verify } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

export const PINNED_KEKKAI_AUTHORITY_SPKI =
  "MCowBQYDK2VwAyEAdBiYraXQvFNsc3NLpuPl3qsZ+72LnzwlHfA0Twr3iuQ=" as const;
export const DEFAULT_CLOCK_SKEW_SEC = 300;
export const SIGNED_NETMAP_V2_SCHEMA = "kekkai.netmap.signed.v2" as const;

export type KekkaiSnapshotFormat = "auto" | "edn" | "json" | "signed-netmap-v2";

export interface KekkaiGateConfig {
  enabled: boolean;
  selfNodeId?: string;
  snapshotPath?: string;
  inlineSnapshot?: string;
  format?: KekkaiSnapshotFormat;
  requireSignature?: boolean;
  authoritySpki?: string;
  maxStaleMs?: number;
  clockSkewSec?: number;
}

export interface KekkaiNodeEntry {
  nodeId: string;
  status: string;
  did?: string;
  keyExpirySec?: number;
  tailnetIp?: string;
  tags?: string[];
}

export interface KekkaiGateSnapshot {
  format: "edn" | "json" | "signed-netmap-v2";
  signed: boolean;
  signedBySpki?: string;
  version?: number;
  updatedAtMs?: number;
  nodes: Map<string, KekkaiNodeEntry>;
}

export interface KekkaiGateLoadResult {
  valid: boolean;
  snapshot: KekkaiGateSnapshot | null;
  error: string | null;
  loadedAtMs: number;
}

export interface KekkaiAdmissionVerdict {
  allowed: boolean;
  reason: string;
}

function stripEdnComments(raw: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  let inComment = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inComment) {
      if (ch === "\n") {
        inComment = false;
        out += ch;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === ";") {
      inComment = true;
      continue;
    }
    if (ch === '"') {
      inString = true;
    }
    out += ch;
  }
  return out;
}

function findMatchingDelimiter(text: string, openIdx: number, openChar: string, closeChar: string): number {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  throw new Error(`Malformed EDN: unclosed "${openChar}" starting at index ${openIdx}`);
}

function parseEdnStringLiteral(text: string, quoteIdx: number): { value: string; nextIdx: number } {
  if (text[quoteIdx] !== '"') {
    throw new Error(`Expected EDN string quote at index ${quoteIdx}`);
  }
  let out = "";
  let i = quoteIdx + 1;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\\") {
      const next = text[i + 1];
      if (next === undefined) {
        throw new Error("Unterminated escape in EDN string");
      }
      if (next === "n") out += "\n";
      else if (next === "r") out += "\r";
      else if (next === "t") out += "\t";
      else out += next;
      i += 2;
      continue;
    }
    if (ch === '"') {
      return { value: out, nextIdx: i + 1 };
    }
    out += ch;
    i++;
  }
  throw new Error("Unterminated EDN string literal");
}

function skipWs(text: string, idx: number): number {
  let i = idx;
  while (i < text.length && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r" || text[i] === ",")) {
    i++;
  }
  return i;
}

function extractEdnTopKeyString(mapBody: string, keyName: string): string | undefined {
  let i = 0;
  let depth = 0;
  while (i < mapBody.length) {
    i = skipWs(mapBody, i);
    if (i >= mapBody.length) break;
    const ch = mapBody[i]!;
    if (ch === '"') {
      const parsed = parseEdnStringLiteral(mapBody, i);
      i = parsed.nextIdx;
      continue;
    }
    if (ch === "{" || ch === "[" || ch === "(") {
      depth++;
      i++;
      continue;
    }
    if (ch === "}" || ch === "]" || ch === ")") {
      depth--;
      i++;
      continue;
    }
    if (depth === 0 && mapBody.startsWith(keyName, i)) {
      const after = mapBody[i + keyName.length];
      if (after === undefined || /[\s,}]/.test(after)) {
        const valIdx = skipWs(mapBody, i + keyName.length);
        if (mapBody[valIdx] === '"') {
          return parseEdnStringLiteral(mapBody, valIdx).value;
        }
      }
    }
    i++;
  }
  return undefined;
}

function extractEdnTopKeyNumber(mapBody: string, keyName: string): number | undefined {
  let i = 0;
  let depth = 0;
  while (i < mapBody.length) {
    i = skipWs(mapBody, i);
    if (i >= mapBody.length) break;
    const ch = mapBody[i]!;
    if (ch === '"') {
      i = parseEdnStringLiteral(mapBody, i).nextIdx;
      continue;
    }
    if (ch === "{" || ch === "[" || ch === "(") {
      depth++;
      i++;
      continue;
    }
    if (ch === "}" || ch === "]" || ch === ")") {
      depth--;
      i++;
      continue;
    }
    if (depth === 0 && mapBody.startsWith(keyName, i)) {
      const after = mapBody[i + keyName.length];
      if (after === undefined || /[\s,}]/.test(after)) {
        const valIdx = skipWs(mapBody, i + keyName.length);
        const match = /^-?\d+(?:\.\d+)?/.exec(mapBody.slice(valIdx));
        if (match) return Number(match[0]);
      }
    }
    i++;
  }
  return undefined;
}

function extractEdnTopKeyMap(mapBody: string, keyName: string): string | undefined {
  let i = 0;
  let depth = 0;
  while (i < mapBody.length) {
    i = skipWs(mapBody, i);
    if (i >= mapBody.length) break;
    const ch = mapBody[i]!;
    if (ch === '"') {
      i = parseEdnStringLiteral(mapBody, i).nextIdx;
      continue;
    }
    if (ch === "{" || ch === "[" || ch === "(") {
      depth++;
      i++;
      continue;
    }
    if (ch === "}" || ch === "]" || ch === ")") {
      depth--;
      i++;
      continue;
    }
    if (depth === 0 && mapBody.startsWith(keyName, i)) {
      const after = mapBody[i + keyName.length];
      if (after === undefined || /[\s,{]/.test(after)) {
        const valIdx = skipWs(mapBody, i + keyName.length);
        if (mapBody[valIdx] === "{") {
          const endIdx = findMatchingDelimiter(mapBody, valIdx, "{", "}");
          return mapBody.slice(valIdx, endIdx + 1);
        }
      }
    }
    i++;
  }
  return undefined;
}

function parseEdnStringKeyedNodeMap(nodesMapText: string): Map<string, KekkaiNodeEntry> {
  if (!nodesMapText.startsWith("{") || !nodesMapText.endsWith("}")) {
    throw new Error("Expected EDN :nodes map wrapped in braces.");
  }
  const inner = nodesMapText.slice(1, -1);
  const nodes = new Map<string, KekkaiNodeEntry>();
  let i = 0;

  while (i < inner.length) {
    i = skipWs(inner, i);
    if (i >= inner.length) break;
    let nodeId: string;
    if (inner[i] === '"') {
      const keyParsed = parseEdnStringLiteral(inner, i);
      nodeId = keyParsed.value;
      i = skipWs(inner, keyParsed.nextIdx);
    } else if (inner[i] === ":") {
      const m = /^:([a-zA-Z0-9._-]+)/.exec(inner.slice(i));
      if (!m) throw new Error(`Invalid EDN node key at offset ${i}`);
      nodeId = m[1]!;
      i = skipWs(inner, i + m[0].length);
    } else {
      throw new Error(`Unexpected token in EDN :nodes map at offset ${i}: "${inner.slice(i, i + 20)}"`);
    }

    if (inner[i] !== "{") {
      throw new Error(`Expected entry map for node "${nodeId}" in EDN :nodes map.`);
    }
    const endBrace = findMatchingDelimiter(inner, i, "{", "}");
    const entryMapBody = inner.slice(i + 1, endBrace);
    i = endBrace + 1;

    const status = extractEdnTopKeyString(entryMapBody, ":status");
    if (!status) {
      throw new Error(`Node "${nodeId}" entry is missing required :status field.`);
    }
    const did = extractEdnTopKeyString(entryMapBody, ":did");
    const tailnetIp =
      extractEdnTopKeyString(entryMapBody, ":tailnet-ip") ??
      extractEdnTopKeyString(entryMapBody, ":ip");
    const keyExpirySec =
      extractEdnTopKeyNumber(entryMapBody, ":key-expiry") ??
      extractEdnTopKeyNumber(entryMapBody, ":keyExpiry");

    nodes.set(nodeId, {
      nodeId,
      status,
      did,
      tailnetIp,
      keyExpirySec,
    });
  }

  return nodes;
}

export function parseKekkaiTailnetEdn(raw: string): KekkaiGateSnapshot {
  const cleaned = stripEdnComments(raw).trim();
  if (!cleaned.startsWith("{") || !cleaned.endsWith("}")) {
    throw new Error("Invalid kekkai-tailnet.edn: top-level EDN map required.");
  }
  const endIdx = findMatchingDelimiter(cleaned, 0, "{", "}");
  if (endIdx !== cleaned.length - 1) {
    throw new Error("Invalid kekkai-tailnet.edn: trailing tokens after root map.");
  }

  const rootBody = cleaned.slice(1, -1);
  const nodesMap = extractEdnTopKeyMap(rootBody, ":nodes");
  if (!nodesMap) {
    throw new Error("Invalid kekkai-tailnet.edn: missing required :nodes map.");
  }
  const updatedAtMs = extractEdnTopKeyNumber(rootBody, ":updated-at-ms");
  const version = extractEdnTopKeyNumber(rootBody, ":version");
  const nodes = parseEdnStringKeyedNodeMap(nodesMap);

  return {
    format: "edn",
    signed: false,
    version,
    updatedAtMs,
    nodes,
  };
}

function parseJsonGateObject(parsed: Record<string, unknown>, signed = false, signedBySpki?: string): KekkaiGateSnapshot {
  const rawNodes = parsed.nodes ?? parsed.peers;
  if (!rawNodes || typeof rawNodes !== "object" || Array.isArray(rawNodes)) {
    throw new Error('Kekkai JSON snapshot must include a "nodes" or "peers" object.');
  }
  const nodes = new Map<string, KekkaiNodeEntry>();
  for (const [nodeId, rawEntry] of Object.entries(rawNodes as Record<string, unknown>)) {
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
      throw new Error(`Invalid node entry for "${nodeId}"`);
    }
    const rec = rawEntry as Record<string, unknown>;
    const status = typeof rec.status === "string" ? rec.status : "";
    if (!status) {
      throw new Error(`Node "${nodeId}" is missing required "status" string.`);
    }
    const keyExpirySec =
      typeof rec.keyExpiry === "number"
        ? rec.keyExpiry
        : typeof rec.keyExpirySec === "number"
          ? rec.keyExpirySec
          : undefined;
    nodes.set(nodeId, {
      nodeId,
      status,
      did: typeof rec.did === "string" ? rec.did : undefined,
      tailnetIp: typeof rec.tailnetIp === "string" ? rec.tailnetIp : undefined,
      keyExpirySec,
      tags: Array.isArray(rec.tags) ? rec.tags.filter((t): t is string => typeof t === "string") : undefined,
    });
  }
  return {
    format: signed ? "signed-netmap-v2" : "json",
    signed,
    signedBySpki,
    version: typeof parsed.version === "number" ? parsed.version : undefined,
    updatedAtMs: typeof parsed.updatedAtMs === "number" ? parsed.updatedAtMs : undefined,
    nodes,
  };
}

export function verifySignedNetmapV2Envelope(
  raw: string,
  expectedAuthoritySpki: string = PINNED_KEKKAI_AUTHORITY_SPKI,
): KekkaiGateSnapshot {
  const trimmed = stripEdnComments(raw).trim();
  let schema: string | undefined;
  let signedBy: string | undefined;
  let payload: string | undefined;
  let signature: string | undefined;

  if (trimmed.startsWith("{") && trimmed.includes('"schema"') && !trimmed.includes(":schema")) {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    schema = typeof parsed.schema === "string" ? parsed.schema : undefined;
    signedBy =
      typeof parsed.signedBy === "string"
        ? parsed.signedBy
        : typeof parsed["signed-by"] === "string"
          ? (parsed["signed-by"] as string)
          : undefined;
    payload = typeof parsed.payload === "string" ? parsed.payload : undefined;
    signature = typeof parsed.signature === "string" ? parsed.signature : undefined;
  } else {
    if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
      throw new Error("Invalid signed netmap v2 envelope.");
    }
    const endIdx = findMatchingDelimiter(trimmed, 0, "{", "}");
    if (endIdx !== trimmed.length - 1) {
      throw new Error("Invalid signed netmap v2 envelope: trailing tokens.");
    }
    const body = trimmed.slice(1, -1);
    schema = extractEdnTopKeyString(body, ":schema");
    signedBy = extractEdnTopKeyString(body, ":signed-by");
    payload = extractEdnTopKeyString(body, ":payload");
    signature = extractEdnTopKeyString(body, ":signature");
  }

  if (schema !== SIGNED_NETMAP_V2_SCHEMA) {
    throw new Error(`Invalid netmap schema "${String(schema)}": expected ${SIGNED_NETMAP_V2_SCHEMA}`);
  }
  if (!signedBy || signedBy !== expectedAuthoritySpki) {
    throw new Error(`Untrusted netmap authority "${String(signedBy)}": does not match pinned SPKI.`);
  }
  if (!payload || !signature) {
    throw new Error("Signed netmap v2 envelope missing payload or signature.");
  }

  let verified = false;
  try {
    const pubKey = createPublicKey({
      key: Buffer.from(expectedAuthoritySpki, "base64"),
      format: "der",
      type: "spki",
    });
    verified = verify(
      null,
      Buffer.from(payload, "utf8"),
      pubKey,
      Buffer.from(signature, "base64"),
    );
  } catch (err) {
    throw new Error(
      `Ed25519 netmap verification failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!verified) {
    throw new Error("Ed25519 signature mismatch on signed netmap v2 payload.");
  }

  const trimmedPayload = stripEdnComments(payload).trim();
  if (trimmedPayload.startsWith("{") && (trimmedPayload.includes('"nodes"') || trimmedPayload.includes('"peers"'))) {
    const parsedPayload = JSON.parse(trimmedPayload) as Record<string, unknown>;
    return parseJsonGateObject(parsedPayload, true, signedBy);
  }
  const innerEdn = parseKekkaiTailnetEdn(trimmedPayload);
  return {
    ...innerEdn,
    format: "signed-netmap-v2",
    signed: true,
    signedBySpki: signedBy,
  };
}

export function parseKekkaiGateContent(
  raw: string,
  config: Pick<KekkaiGateConfig, "format" | "requireSignature" | "authoritySpki">,
): KekkaiGateSnapshot {
  const authoritySpki = config.authoritySpki ?? PINNED_KEKKAI_AUTHORITY_SPKI;
  const format = config.format ?? "auto";
  const trimmed = raw.trim();

  let snapshot: KekkaiGateSnapshot;
  if (
    format === "signed-netmap-v2" ||
    (format === "auto" && trimmed.includes(SIGNED_NETMAP_V2_SCHEMA))
  ) {
    snapshot = verifySignedNetmapV2Envelope(raw, authoritySpki);
  } else if (format === "edn" || (format === "auto" && trimmed.includes(":nodes"))) {
    snapshot = parseKekkaiTailnetEdn(raw);
  } else if (format === "json" || (format === "auto" && trimmed.startsWith("{"))) {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    snapshot = parseJsonGateObject(parsed, false);
  } else {
    throw new Error(`Unsupported or malformed kekkai gate snapshot (format=${format}).`);
  }

  if (config.requireSignature && !snapshot.signed) {
    throw new Error("Fail-closed: kekkaiGate.requireSignature=true rejected unsigned snapshot.");
  }
  return snapshot;
}

export function evaluateKekkaiGate(
  nodeId: string,
  loadResult: KekkaiGateLoadResult | null,
  config: KekkaiGateConfig | undefined,
  nowMs: number,
): KekkaiAdmissionVerdict {
  if (!config || !config.enabled) {
    return { allowed: true, reason: "gate_disabled" };
  }
  if (!loadResult || !loadResult.valid || !loadResult.snapshot) {
    return {
      allowed: false,
      reason: loadResult?.error ? `snapshot_invalid:${loadResult.error}` : "snapshot_unavailable",
    };
  }
  const snap = loadResult.snapshot;
  if (config.maxStaleMs !== undefined && snap.updatedAtMs !== undefined) {
    if (nowMs - snap.updatedAtMs > config.maxStaleMs) {
      return { allowed: false, reason: "snapshot_stale" };
    }
  }
  const entry = snap.nodes.get(nodeId);
  if (!entry) {
    return { allowed: false, reason: "node_not_listed" };
  }
  if (entry.status !== "authorized") {
    return { allowed: false, reason: `status_${entry.status}` };
  }
  const skewSec = config.clockSkewSec ?? DEFAULT_CLOCK_SKEW_SEC;
  if (entry.keyExpirySec !== undefined) {
    const nowSec = Math.floor(nowMs / 1000);
    if (nowSec > entry.keyExpirySec + skewSec) {
      return { allowed: false, reason: "key_expired" };
    }
  }
  return { allowed: true, reason: "authorized" };
}

export class KekkaiGateTracker {
  private readonly config: KekkaiGateConfig | undefined;
  private readonly now: () => number;
  private cachedMtimeKey: string | null = null;
  private cachedResult: KekkaiGateLoadResult | null = null;

  constructor(config: KekkaiGateConfig | undefined, now: () => number) {
    this.config = config;
    this.now = now;
  }

  isEnabled(): boolean {
    return this.config?.enabled === true;
  }

  getLoadResult(): KekkaiGateLoadResult {
    const ts = this.now();
    if (!this.config || !this.config.enabled) {
      return { valid: true, snapshot: null, error: null, loadedAtMs: ts };
    }

    if (this.config.inlineSnapshot !== undefined) {
      const key = `inline:${this.config.inlineSnapshot}`;
      if (this.cachedMtimeKey === key && this.cachedResult) {
        return this.cachedResult;
      }
      try {
        const snapshot = parseKekkaiGateContent(this.config.inlineSnapshot, this.config);
        this.cachedResult = { valid: true, snapshot, error: null, loadedAtMs: ts };
      } catch (err) {
        this.cachedResult = {
          valid: false,
          snapshot: null,
          error: err instanceof Error ? err.message : String(err),
          loadedAtMs: ts,
        };
      }
      this.cachedMtimeKey = key;
      return this.cachedResult;
    }

    if (!this.config.snapshotPath) {
      return {
        valid: false,
        snapshot: null,
        error: "kekkaiGate enabled without snapshotPath or inlineSnapshot",
        loadedAtMs: ts,
      };
    }

    try {
      const st = statSync(this.config.snapshotPath);
      const mtimeKey = `file:${st.mtimeMs}:${st.size}`;
      if (this.cachedMtimeKey === mtimeKey && this.cachedResult) {
        return this.cachedResult;
      }
      const raw = readFileSync(this.config.snapshotPath, "utf8");
      const snapshot = parseKekkaiGateContent(raw, this.config);
      this.cachedMtimeKey = mtimeKey;
      this.cachedResult = { valid: true, snapshot, error: null, loadedAtMs: ts };
      return this.cachedResult;
    } catch (err) {
      this.cachedMtimeKey = null;
      this.cachedResult = {
        valid: false,
        snapshot: null,
        error: err instanceof Error ? err.message : String(err),
        loadedAtMs: ts,
      };
      return this.cachedResult;
    }
  }

  evaluateNode(nodeId: string): KekkaiAdmissionVerdict {
    if (!this.config || !this.config.enabled) {
      return { allowed: true, reason: "gate_disabled" };
    }
    const loadResult = this.getLoadResult();
    return evaluateKekkaiGate(nodeId, loadResult, this.config, this.now());
  }
}
