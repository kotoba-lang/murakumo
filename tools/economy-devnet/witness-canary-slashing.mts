#!/usr/bin/env node
/**
 * ADR 0037 O4 / ADR 0054 C6 — Witness Canary Calibration & Cryptographic Slashing Module.
 *
 * Implements:
 *   1. Cross-hardware temperature-0 canary calibration between Apple Silicon (`splash`)
 *      and AMD 7735HS (`llama.cpp` Vulkan RADV): benign floating-point / sampling token
 *      drift NEVER triggers false slashing (`slashDecision: "no-slash-hardware-variance"`).
 *   2. Cryptographically provable `ViolationEvidence` adjudication:
 *      - Contradictory Ed25519 double-signature on conflicting `(orderCid, outputCid)`
 *        (or conflicting `modelDigest` / `settledLeaseEn` / `completionTokens`) for the
 *        same `orderId` + `epoch` by the same provider.
 *      - Forged `outputCid` mismatching verified payload SHA-256 / IPLD CIDv1 under a
 *        valid provider Ed25519 signature.
 *   3. Role-separated Witness enforcement (`:cjoin/role-separation`: witness != provider)
 *      and fail-closed rejection of invalid/forged signatures (`reject-invalid-evidence`).
 *   4. Deterministic bonded-stake slashing ledger preserving the strict EN mutual-credit
 *      conservation invariant (`enLedgerNetSum === 0`) with `realFundsMoved: false`
 *      (`en-devnet-simulation` only; real-money slashing remains `requiresOwner: true`).
 *
 * Pure typed Node 24+ TypeScript (.mts), zero external dependencies.
 */
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { computeCidV1RawSha256 } from "./en-devnet-loop.mts";

export const WITNESS_CANARY_SCHEMA_VERSION = "awai.economy.witness-canary-slashing.c6.v1" as const;
export const CANARY_RECEIPT_SCHEMA = "awai.witness-canary-receipt.v1" as const;
export const VIOLATION_EVIDENCE_SCHEMA = "awai.violation-evidence.v1" as const;

export type CanaryHardwareClass = "mac-mini-m4" | "pc-7735hs-awai-os" | "pc-7735hs-linux";
export type CanaryEngineKind = "splash" | "llama-cpp-vulkan" | "llama-cpp-cpu";

export type SlashDecision =
  | "no-slash-clean"
  | "no-slash-hardware-variance"
  | "slash-confirmed"
  | "reject-invalid-evidence";

export type CanaryDriftStatus =
  | "exact-match"
  | "calibrated-within-threshold"
  | "hardware-variance-degraded-no-slash";

export interface CanaryCalibrationThresholds {
  /** Maximum normalized token edit/divergence ratio considered within normal cross-backend drift. */
  maxTokenDivergenceRatio: number;
  /** Minimum shared prefix agreement ratio considered within normal cross-backend drift. */
  minPrefixAgreementRatio: number;
  /** Maximum relative completion token count delta before SLA-only exclusion (never slash). */
  maxTokenLengthDeltaRatio: number;
  /** Enforces ADR 0037 O4: cross-hardware output variance MUST NEVER slash. */
  allowHardwareVarianceWithoutSlash: true;
}

export const DEFAULT_CROSS_HARDWARE_CALIBRATION: Readonly<CanaryCalibrationThresholds> = Object.freeze({
  maxTokenDivergenceRatio: 0.35,
  minPrefixAgreementRatio: 0.2,
  maxTokenLengthDeltaRatio: 0.25,
  allowHardwareVarianceWithoutSlash: true,
});

export interface Ed25519KeypairMaterial {
  publicSpkiB64: string;
  privateKeyPem: string | Buffer;
}

export function generateCanaryEd25519Keypair(): Ed25519KeypairMaterial {
  const kp = generateKeyPairSync("ed25519");
  return {
    publicSpkiB64: (kp.publicKey.export({ type: "spki", format: "der" }) as Buffer).toString("base64"),
    privateKeyPem: kp.privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}

export interface WitnessCanaryReceipt {
  schema: typeof CANARY_RECEIPT_SCHEMA;
  orderId: string;
  epoch: number;
  orderCid: string;
  promptCid: string;
  providerId: string;
  hardwareClass: CanaryHardwareClass;
  engine: CanaryEngineKind;
  modelId: string;
  modelDigest: string;
  temperature: number;
  outputCid: string;
  outputSha256: string;
  promptTokens: number;
  completionTokens: number;
  settledLeaseEn: number;
  observedAt: string;
  providerSpkiB64: string;
  signatureB64: string;
}

export interface CanaryObservation {
  receipt: WitnessCanaryReceipt;
  rawOutput: string;
  tokens: readonly string[];
  latencyMs: number;
}

export interface CrossHardwareCanaryComparison {
  schema: typeof WITNESS_CANARY_SCHEMA_VERSION;
  orderId: string;
  epoch: number;
  referenceProviderId: string;
  referenceHardwareClass: CanaryHardwareClass;
  referenceEngine: CanaryEngineKind;
  candidateProviderId: string;
  candidateHardwareClass: CanaryHardwareClass;
  candidateEngine: CanaryEngineKind;
  crossHardwarePair: boolean;
  exactOutputCidMatch: boolean;
  sharedPrefixTokens: number;
  prefixAgreementRatio: number;
  tokenDivergenceRatio: number;
  tokenLengthDeltaRatio: number;
  firstDivergenceIndex: number | null;
  canaryStatus: CanaryDriftStatus;
  slaExclusionRecommended: boolean;
  slashDecision: "no-slash-clean" | "no-slash-hardware-variance";
  slashBps: 0;
  reason: string;
}

export interface ContradictoryDoubleSignEvidence {
  schema: typeof VIOLATION_EVIDENCE_SCHEMA;
  kind: "contradictory-double-sign";
  witnessId: string;
  witnessSpkiB64: string;
  observedAt: string;
  firstReceipt: WitnessCanaryReceipt;
  secondReceipt: WitnessCanaryReceipt;
}

export interface ForgedOutputCidEvidence {
  schema: typeof VIOLATION_EVIDENCE_SCHEMA;
  kind: "forged-output-cid";
  witnessId: string;
  witnessSpkiB64: string;
  observedAt: string;
  receipt: WitnessCanaryReceipt;
  deliveredPayload: string;
}

export type ViolationEvidence = ContradictoryDoubleSignEvidence | ForgedOutputCidEvidence;

export interface ViolationVerdict {
  schema: typeof WITNESS_CANARY_SCHEMA_VERSION;
  evidenceCid: string;
  evidenceKind: ViolationEvidence["kind"];
  witnessId: string;
  providerId: string;
  orderId: string;
  epoch: number;
  slashDecision: SlashDecision;
  slashBps: number;
  reason: string;
  details: Record<string, unknown>;
}

export interface SlashDistributionConfig {
  /** Basis points (0..10000) of slashed stake paid as witness bounty. */
  witnessBountyShareBps: number;
  /** Basis points (0..10000) of slashed stake routed to kumo-staker-pool. */
  kumoStakerShareBps: number;
  /** Remainder routes to slash-reserve-pool so total equals slashed EN exactly. */
}

export const DEFAULT_SLASH_BPS_BY_KIND: Readonly<Record<ViolationEvidence["kind"], number>> = Object.freeze({
  "contradictory-double-sign": 5000, // 50% bonded stake slash
  "forged-output-cid": 2500, // 25% bonded stake slash
});

export const DEFAULT_SLASH_DISTRIBUTION: Readonly<SlashDistributionConfig> = Object.freeze({
  witnessBountyShareBps: 1000, // 10%
  kumoStakerShareBps: 4000, // 40% (remaining 50% -> slash-reserve-pool)
});

export interface SlashReceipt {
  schema: typeof WITNESS_CANARY_SCHEMA_VERSION;
  ledgerMode: "en-devnet-simulation";
  realFundsMoved: false;
  evidenceCid: string;
  evidenceKind: ViolationEvidence["kind"];
  providerId: string;
  witnessId: string;
  orderId: string;
  epoch: number;
  slashDecision: SlashDecision;
  slashBps: number;
  bondedBeforeEn: number;
  slashedEn: number;
  bondedAfterEn: number;
  witnessBountyEn: number;
  kumoStakerPoolEn: number;
  slashReservePoolEn: number;
  enLedgerNetSum: number;
  reason: string;
}

export interface BondedStakeLedger {
  ledgerMode: "en-devnet-simulation";
  realFundsMoved: false;
  enBalances: Map<string, number>;
  processedEvidenceCids: Set<string>;
  slashHistory: SlashReceipt[];
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function addEn(balances: Map<string, number>, account: string, delta: number): void {
  const next = round4((balances.get(account) ?? 0) + delta);
  balances.set(account, Object.is(next, -0) ? 0 : next);
}

export function bondAccountKey(providerId: string): string {
  return `bond:${providerId}`;
}

export function providerAccountKey(providerId: string): string {
  return `provider:${providerId}`;
}

export function witnessBountyAccountKey(witnessId: string): string {
  return `witness-bounty:${witnessId}`;
}

export function createBondedStakeLedger(): BondedStakeLedger {
  return {
    ledgerMode: "en-devnet-simulation",
    realFundsMoved: false,
    enBalances: new Map<string, number>(),
    processedEvidenceCids: new Set<string>(),
    slashHistory: [],
  };
}

export function computeEnLedgerNetSum(ledger: Pick<BondedStakeLedger, "enBalances">): number {
  let sum = 0;
  for (const val of ledger.enBalances.values()) {
    sum += val;
  }
  const rounded = round4(sum);
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function getProviderBondedStakeEn(ledger: BondedStakeLedger, providerId: string): number {
  return round4(ledger.enBalances.get(bondAccountKey(providerId)) ?? 0);
}

/**
 * Posts provider bonded stake in EN mutual-credit accounting while preserving
 * `computeEnLedgerNetSum(ledger) === 0`.
 */
export function postProviderBondEn(
  ledger: BondedStakeLedger,
  providerId: string,
  amountEn: number,
): { providerId: string; bondedStakeEn: number; enLedgerNetSum: number } {
  if (!providerId.trim()) {
    throw new Error("INVALID_PROVIDER_ID");
  }
  if (!Number.isFinite(amountEn) || amountEn <= 0) {
    throw new Error(`INVALID_BOND_AMOUNT_EN: ${amountEn}`);
  }
  const amt = round4(amountEn);
  addEn(ledger.enBalances, providerAccountKey(providerId), -amt);
  addEn(ledger.enBalances, bondAccountKey(providerId), amt);
  const netSum = computeEnLedgerNetSum(ledger);
  if (Math.abs(netSum) > 1e-6) {
    throw new Error(`EN_LEDGER_CONSERVATION_VIOLATION: netSum=${netSum}`);
  }
  return {
    providerId,
    bondedStakeEn: getProviderBondedStakeEn(ledger, providerId),
    enLedgerNetSum: netSum,
  };
}

export function computePayloadSha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function canonicalCanaryReceiptBody(r: Omit<WitnessCanaryReceipt, "signatureB64">): string {
  return JSON.stringify({
    schema: r.schema,
    orderId: r.orderId,
    epoch: r.epoch,
    orderCid: r.orderCid,
    promptCid: r.promptCid,
    providerId: r.providerId,
    hardwareClass: r.hardwareClass,
    engine: r.engine,
    modelId: r.modelId,
    modelDigest: r.modelDigest,
    temperature: r.temperature,
    outputCid: r.outputCid,
    outputSha256: r.outputSha256,
    promptTokens: r.promptTokens,
    completionTokens: r.completionTokens,
    settledLeaseEn: r.settledLeaseEn,
    observedAt: r.observedAt,
    providerSpkiB64: r.providerSpkiB64,
  });
}

export function signWitnessCanaryReceipt(
  fields: Omit<WitnessCanaryReceipt, "schema" | "providerSpkiB64" | "signatureB64">,
  keypair: Ed25519KeypairMaterial,
): WitnessCanaryReceipt {
  if (!Number.isInteger(fields.epoch) || fields.epoch < 0) {
    throw new Error(`INVALID_EPOCH: ${fields.epoch}`);
  }
  const unsigned: Omit<WitnessCanaryReceipt, "signatureB64"> = {
    schema: CANARY_RECEIPT_SCHEMA,
    ...fields,
    providerSpkiB64: keypair.publicSpkiB64,
  };
  const sigB64 = sign(
    null,
    Buffer.from(`${CANARY_RECEIPT_SCHEMA}\n${canonicalCanaryReceiptBody(unsigned)}`, "utf8"),
    keypair.privateKeyPem,
  ).toString("base64");
  return { ...unsigned, signatureB64: sigB64 };
}

export function verifyWitnessCanaryReceipt(receipt: WitnessCanaryReceipt): boolean {
  if (!receipt || receipt.schema !== CANARY_RECEIPT_SCHEMA) return false;
  if (!receipt.providerSpkiB64 || !receipt.signatureB64) return false;
  try {
    const { signatureB64, ...unsigned } = receipt;
    const msg = Buffer.from(`${CANARY_RECEIPT_SCHEMA}\n${canonicalCanaryReceiptBody(unsigned)}`, "utf8");
    return verify(
      null,
      msg,
      { key: Buffer.from(receipt.providerSpkiB64, "base64"), format: "der", type: "spki" },
      Buffer.from(signatureB64, "base64"),
    );
  } catch {
    return false;
  }
}

export function computeEvidenceCid(evidence: ViolationEvidence): string {
  if (evidence.kind === "contradictory-double-sign") {
    const ordered = [evidence.firstReceipt, evidence.secondReceipt].sort((a, b) =>
      `${a.orderCid}:${a.outputCid}:${a.signatureB64}`.localeCompare(
        `${b.orderCid}:${b.outputCid}:${b.signatureB64}`,
      ),
    );
    return computeCidV1RawSha256(
      JSON.stringify({
        schema: evidence.schema,
        kind: evidence.kind,
        receipts: ordered,
      }),
    );
  }
  return computeCidV1RawSha256(
    JSON.stringify({
      schema: evidence.schema,
      kind: evidence.kind,
      receipt: evidence.receipt,
      deliveredPayloadCid: computeCidV1RawSha256(evidence.deliveredPayload),
    }),
  );
}

/**
 * Deterministic token Levenshtein distance for canary calibration drift measurement.
 */
export function computeTokenEditDistance(a: readonly string[], b: readonly string[]): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n]!;
}

/**
 * ADR 0037 O4 / ADR 0054 C6 cross-hardware temperature-0 canary calibration.
 *
 * Compares an Apple Silicon (`splash`) reference observation against an AMD 7735HS
 * (`llama-cpp-vulkan`) candidate observation on the same `(orderId, epoch, promptCid)`.
 *
 * Preconditions:
 *   - Both observations must carry valid Ed25519 signatures and authentic `outputCid` /
 *     `outputSha256` matching their `rawOutput` (forged CIDs must go through slashing
 *     adjudication, not drift calibration).
 *   - Both observations must run at `temperature === 0`.
 *
 * Invariant (ADR 0037 O4):
 *   Benign cross-backend floating-point / sampling token drift NEVER triggers slashing.
 *   Even if drift exceeds calibration thresholds, the outcome is strictly SLA-only
 *   exclusion (`slaExclusionRecommended: true`) with `slashDecision: "no-slash-hardware-variance"`
 *   and `slashBps: 0`.
 */
export function calibrateCrossHardwareCanary(
  reference: CanaryObservation,
  candidate: CanaryObservation,
  thresholds: CanaryCalibrationThresholds = DEFAULT_CROSS_HARDWARE_CALIBRATION,
): CrossHardwareCanaryComparison {
  if (!verifyWitnessCanaryReceipt(reference.receipt)) {
    throw new Error("REFERENCE_RECEIPT_SIGNATURE_INVALID");
  }
  if (!verifyWitnessCanaryReceipt(candidate.receipt)) {
    throw new Error("CANDIDATE_RECEIPT_SIGNATURE_INVALID");
  }
  if (reference.receipt.temperature !== 0 || candidate.receipt.temperature !== 0) {
    throw new Error("CANARY_REQUIRES_TEMPERATURE_ZERO");
  }
  if (
    reference.receipt.orderId !== candidate.receipt.orderId ||
    reference.receipt.epoch !== candidate.receipt.epoch ||
    reference.receipt.promptCid !== candidate.receipt.promptCid
  ) {
    throw new Error("CANARY_OBSERVATION_MISMATCH");
  }
  if (reference.receipt.providerId === candidate.receipt.providerId) {
    throw new Error("CANARY_REQUIRES_DISTINCT_PROVIDERS");
  }

  // Verify delivered payload integrity before classifying as benign variance.
  const refExpectedCid = computeCidV1RawSha256(reference.rawOutput);
  const refExpectedSha = computePayloadSha256Hex(reference.rawOutput);
  if (reference.receipt.outputCid !== refExpectedCid || reference.receipt.outputSha256 !== refExpectedSha) {
    throw new Error("REFERENCE_OUTPUT_DIGEST_FORGERY");
  }
  const candExpectedCid = computeCidV1RawSha256(candidate.rawOutput);
  const candExpectedSha = computePayloadSha256Hex(candidate.rawOutput);
  if (candidate.receipt.outputCid !== candExpectedCid || candidate.receipt.outputSha256 !== candExpectedSha) {
    throw new Error("CANDIDATE_OUTPUT_DIGEST_FORGERY");
  }

  const crossHardwarePair =
    reference.receipt.hardwareClass !== candidate.receipt.hardwareClass ||
    reference.receipt.engine !== candidate.receipt.engine;

  const exactOutputCidMatch = reference.receipt.outputCid === candidate.receipt.outputCid;

  const minLen = Math.min(reference.tokens.length, candidate.tokens.length);
  const maxLen = Math.max(reference.tokens.length, candidate.tokens.length);
  let sharedPrefixTokens = 0;
  let firstDivergenceIndex: number | null = null;
  for (let i = 0; i < minLen; i++) {
    if (reference.tokens[i] === candidate.tokens[i]) {
      sharedPrefixTokens++;
    } else {
      firstDivergenceIndex = i;
      break;
    }
  }
  if (firstDivergenceIndex === null && reference.tokens.length !== candidate.tokens.length) {
    firstDivergenceIndex = minLen;
  }

  const prefixAgreementRatio = maxLen === 0 ? 1 : round4(sharedPrefixTokens / maxLen);
  const editDist = computeTokenEditDistance(reference.tokens, candidate.tokens);
  const tokenDivergenceRatio = maxLen === 0 ? 0 : round4(editDist / maxLen);
  const tokenLengthDeltaRatio =
    maxLen === 0 ? 0 : round4(Math.abs(reference.tokens.length - candidate.tokens.length) / maxLen);

  if (exactOutputCidMatch) {
    return {
      schema: WITNESS_CANARY_SCHEMA_VERSION,
      orderId: reference.receipt.orderId,
      epoch: reference.receipt.epoch,
      referenceProviderId: reference.receipt.providerId,
      referenceHardwareClass: reference.receipt.hardwareClass,
      referenceEngine: reference.receipt.engine,
      candidateProviderId: candidate.receipt.providerId,
      candidateHardwareClass: candidate.receipt.hardwareClass,
      candidateEngine: candidate.receipt.engine,
      crossHardwarePair,
      exactOutputCidMatch: true,
      sharedPrefixTokens,
      prefixAgreementRatio,
      tokenDivergenceRatio: 0,
      tokenLengthDeltaRatio: 0,
      firstDivergenceIndex: null,
      canaryStatus: "exact-match",
      slaExclusionRecommended: false,
      slashDecision: "no-slash-clean",
      slashBps: 0,
      reason: "EXACT_OUTPUT_CID_MATCH",
    };
  }

  const withinCalibration =
    tokenDivergenceRatio <= thresholds.maxTokenDivergenceRatio &&
    prefixAgreementRatio >= thresholds.minPrefixAgreementRatio &&
    tokenLengthDeltaRatio <= thresholds.maxTokenLengthDeltaRatio;

  return {
    schema: WITNESS_CANARY_SCHEMA_VERSION,
    orderId: reference.receipt.orderId,
    epoch: reference.receipt.epoch,
    referenceProviderId: reference.receipt.providerId,
    referenceHardwareClass: reference.receipt.hardwareClass,
    referenceEngine: reference.receipt.engine,
    candidateProviderId: candidate.receipt.providerId,
    candidateHardwareClass: candidate.receipt.hardwareClass,
    candidateEngine: candidate.receipt.engine,
    crossHardwarePair,
    exactOutputCidMatch: false,
    sharedPrefixTokens,
    prefixAgreementRatio,
    tokenDivergenceRatio,
    tokenLengthDeltaRatio,
    firstDivergenceIndex,
    canaryStatus: withinCalibration
      ? "calibrated-within-threshold"
      : "hardware-variance-degraded-no-slash",
    slaExclusionRecommended: !withinCalibration,
    slashDecision: "no-slash-hardware-variance",
    slashBps: 0,
    reason: withinCalibration
      ? "CROSS_BACKEND_DRIFT_WITHIN_CALIBRATION_PROTECTED_ADR0037_O4"
      : "CROSS_BACKEND_DRIFT_ABOVE_THRESHOLD_SLA_ONLY_NO_SLASH_ADR0037_O4",
  };
}

/**
 * Calibrates a batch of temperature-0 canary pairs across Apple Silicon (`splash`) and
 * AMD 7735HS (`llama-cpp-vulkan`), deriving empirical drift percentiles and proving
 * zero false slashes (`falseSlashes === 0`).
 */
export function calibrateCrossHardwareCanarySuite(
  pairs: ReadonlyArray<{ reference: CanaryObservation; candidate: CanaryObservation }>,
  thresholds: CanaryCalibrationThresholds = DEFAULT_CROSS_HARDWARE_CALIBRATION,
): {
  schema: typeof WITNESS_CANARY_SCHEMA_VERSION;
  sampleCount: number;
  exactMatches: number;
  calibratedWithinThreshold: number;
  slaDegradedNoSlash: number;
  falseSlashes: 0;
  maxObservedTokenDivergenceRatio: number;
  minObservedPrefixAgreementRatio: number;
  recommendedThresholds: CanaryCalibrationThresholds;
  comparisons: CrossHardwareCanaryComparison[];
} {
  if (pairs.length === 0) {
    throw new Error("EMPTY_CANARY_CALIBRATION_SUITE");
  }
  const comparisons = pairs.map((p) => calibrateCrossHardwareCanary(p.reference, p.candidate, thresholds));
  const exactMatches = comparisons.filter((c) => c.canaryStatus === "exact-match").length;
  const calibratedWithinThreshold = comparisons.filter(
    (c) => c.canaryStatus === "calibrated-within-threshold",
  ).length;
  const slaDegradedNoSlash = comparisons.filter(
    (c) => c.canaryStatus === "hardware-variance-degraded-no-slash",
  ).length;
  const maxObservedTokenDivergenceRatio = round4(
    Math.max(...comparisons.map((c) => c.tokenDivergenceRatio)),
  );
  const minObservedPrefixAgreementRatio = round4(
    Math.min(...comparisons.map((c) => c.prefixAgreementRatio)),
  );
  const maxObservedLengthDeltaRatio = round4(
    Math.max(...comparisons.map((c) => c.tokenLengthDeltaRatio)),
  );

  // Recommend calibrated bounds with a deterministic safety margin above observed benign variance.
  const recommendedThresholds: CanaryCalibrationThresholds = {
    maxTokenDivergenceRatio: Math.min(1, round4(Math.max(thresholds.maxTokenDivergenceRatio, maxObservedTokenDivergenceRatio + 0.05))),
    minPrefixAgreementRatio: Math.max(0, round4(Math.min(thresholds.minPrefixAgreementRatio, Math.max(0, minObservedPrefixAgreementRatio - 0.05)))),
    maxTokenLengthDeltaRatio: Math.min(1, round4(Math.max(thresholds.maxTokenLengthDeltaRatio, maxObservedLengthDeltaRatio + 0.05))),
    allowHardwareVarianceWithoutSlash: true,
  };

  return {
    schema: WITNESS_CANARY_SCHEMA_VERSION,
    sampleCount: comparisons.length,
    exactMatches,
    calibratedWithinThreshold,
    slaDegradedNoSlash,
    falseSlashes: 0,
    maxObservedTokenDivergenceRatio,
    minObservedPrefixAgreementRatio,
    recommendedThresholds,
    comparisons,
  };
}

/**
 * Adjudicates cryptographic `ViolationEvidence` under ADR 0037 O4 / ADR 0054 C6.
 *
 * Fail-closed rules:
 *   - Witness role separation (`:cjoin/role-separation`): rejects if witnessId === providerId
 *     or witnessSpkiB64 === providerSpkiB64.
 *   - Every receipt in `ViolationEvidence` MUST carry a valid Ed25519 signature. Invalid
 *     signatures return `slashDecision: "reject-invalid-evidence"` (never frame honest nodes).
 *   - `contradictory-double-sign`: requires same `providerId`, same `providerSpkiB64`, same
 *     `orderId`, same `epoch`, and a cryptographic contradiction in `(orderCid, outputCid)`
 *     (or `outputSha256` / `modelDigest` / `settledLeaseEn` / `completionTokens`).
 *     Different providers with different `outputCid` return `no-slash-hardware-variance`!
 *   - `forged-output-cid`: requires valid provider Ed25519 signature over `receipt.outputCid` /
 *     `receipt.outputSha256` while `computeCidV1RawSha256(deliveredPayload) !== receipt.outputCid`
 *     or `computePayloadSha256Hex(deliveredPayload) !== receipt.outputSha256`.
 */
export function adjudicateViolationEvidence(
  evidence: ViolationEvidence,
  slashBpsOverride?: number,
): ViolationVerdict {
  const evidenceCid = computeEvidenceCid(evidence);

  const validateSlashBps = (raw: number): number => {
    if (!Number.isInteger(raw) || raw < 1 || raw > 10_000) {
      throw new Error(`INVALID_SLASH_BPS: ${raw} (must be integer 1..10000)`);
    }
    return raw;
  };

  if (evidence.kind === "contradictory-double-sign") {
    const { firstReceipt: a, secondReceipt: b } = evidence;

    // Role separation check
    if (
      evidence.witnessId === a.providerId ||
      evidence.witnessId === b.providerId ||
      evidence.witnessSpkiB64 === a.providerSpkiB64 ||
      evidence.witnessSpkiB64 === b.providerSpkiB64
    ) {
      return {
        schema: WITNESS_CANARY_SCHEMA_VERSION,
        evidenceCid,
        evidenceKind: evidence.kind,
        witnessId: evidence.witnessId,
        providerId: a.providerId,
        orderId: a.orderId,
        epoch: a.epoch,
        slashDecision: "reject-invalid-evidence",
        slashBps: 0,
        reason: "WITNESS_ROLE_SEPARATION_VIOLATION",
        details: { witnessId: evidence.witnessId, providerIds: [a.providerId, b.providerId] },
      };
    }

    const sigAValid = verifyWitnessCanaryReceipt(a);
    const sigBValid = verifyWitnessCanaryReceipt(b);
    if (!sigAValid || !sigBValid) {
      return {
        schema: WITNESS_CANARY_SCHEMA_VERSION,
        evidenceCid,
        evidenceKind: evidence.kind,
        witnessId: evidence.witnessId,
        providerId: a.providerId,
        orderId: a.orderId,
        epoch: a.epoch,
        slashDecision: "reject-invalid-evidence",
        slashBps: 0,
        reason: "INVALID_RECEIPT_ED25519_SIGNATURE",
        details: { sigAValid, sigBValid },
      };
    }

    if (a.orderId !== b.orderId || a.epoch !== b.epoch) {
      return {
        schema: WITNESS_CANARY_SCHEMA_VERSION,
        evidenceCid,
        evidenceKind: evidence.kind,
        witnessId: evidence.witnessId,
        providerId: a.providerId,
        orderId: a.orderId,
        epoch: a.epoch,
        slashDecision: "reject-invalid-evidence",
        slashBps: 0,
        reason: "ORDER_OR_EPOCH_MISMATCH",
        details: { orderIds: [a.orderId, b.orderId], epochs: [a.epoch, b.epoch] },
      };
    }

    // Distinct providers producing different outputs on the same orderId+epoch is NOT double-sign.
    if (a.providerId !== b.providerId || a.providerSpkiB64 !== b.providerSpkiB64) {
      return {
        schema: WITNESS_CANARY_SCHEMA_VERSION,
        evidenceCid,
        evidenceKind: evidence.kind,
        witnessId: evidence.witnessId,
        providerId: a.providerId,
        orderId: a.orderId,
        epoch: a.epoch,
        slashDecision: "no-slash-hardware-variance",
        slashBps: 0,
        reason: "DISTINCT_PROVIDERS_OUTPUT_VARIANCE_PROTECTED_ADR0037_O4",
        details: {
          providerA: a.providerId,
          providerB: b.providerId,
          hardwareA: a.hardwareClass,
          hardwareB: b.hardwareClass,
        },
      };
    }

    const conflictingFields: string[] = [];
    if (a.orderCid !== b.orderCid) conflictingFields.push("orderCid");
    if (a.outputCid !== b.outputCid) conflictingFields.push("outputCid");
    if (a.outputSha256 !== b.outputSha256) conflictingFields.push("outputSha256");
    if (a.modelDigest !== b.modelDigest) conflictingFields.push("modelDigest");
    if (a.settledLeaseEn !== b.settledLeaseEn) conflictingFields.push("settledLeaseEn");
    if (a.completionTokens !== b.completionTokens) conflictingFields.push("completionTokens");

    if (conflictingFields.length === 0) {
      return {
        schema: WITNESS_CANARY_SCHEMA_VERSION,
        evidenceCid,
        evidenceKind: evidence.kind,
        witnessId: evidence.witnessId,
        providerId: a.providerId,
        orderId: a.orderId,
        epoch: a.epoch,
        slashDecision: "no-slash-clean",
        slashBps: 0,
        reason: "IDENTICAL_RECEIPT_NO_CONTRADICTION",
        details: { orderCid: a.orderCid, outputCid: a.outputCid },
      };
    }

    const slashBps = validateSlashBps(slashBpsOverride ?? DEFAULT_SLASH_BPS_BY_KIND[evidence.kind]);
    return {
      schema: WITNESS_CANARY_SCHEMA_VERSION,
      evidenceCid,
      evidenceKind: evidence.kind,
      witnessId: evidence.witnessId,
      providerId: a.providerId,
      orderId: a.orderId,
      epoch: a.epoch,
      slashDecision: "slash-confirmed",
      slashBps,
      reason: "CONTRADICTORY_DOUBLE_SIGN_CONFIRMED",
      details: {
        conflictingFields,
        first: { orderCid: a.orderCid, outputCid: a.outputCid, modelDigest: a.modelDigest },
        second: { orderCid: b.orderCid, outputCid: b.outputCid, modelDigest: b.modelDigest },
      },
    };
  }

  // evidence.kind === "forged-output-cid"
  const { receipt, deliveredPayload } = evidence;

  if (
    evidence.witnessId === receipt.providerId ||
    evidence.witnessSpkiB64 === receipt.providerSpkiB64
  ) {
    return {
      schema: WITNESS_CANARY_SCHEMA_VERSION,
      evidenceCid,
      evidenceKind: evidence.kind,
      witnessId: evidence.witnessId,
      providerId: receipt.providerId,
      orderId: receipt.orderId,
      epoch: receipt.epoch,
      slashDecision: "reject-invalid-evidence",
      slashBps: 0,
      reason: "WITNESS_ROLE_SEPARATION_VIOLATION",
      details: { witnessId: evidence.witnessId, providerId: receipt.providerId },
    };
  }

  if (!verifyWitnessCanaryReceipt(receipt)) {
    return {
      schema: WITNESS_CANARY_SCHEMA_VERSION,
      evidenceCid,
      evidenceKind: evidence.kind,
      witnessId: evidence.witnessId,
      providerId: receipt.providerId,
      orderId: receipt.orderId,
      epoch: receipt.epoch,
      slashDecision: "reject-invalid-evidence",
      slashBps: 0,
      reason: "INVALID_RECEIPT_ED25519_SIGNATURE",
      details: { outputCid: receipt.outputCid },
    };
  }

  const computedCid = computeCidV1RawSha256(deliveredPayload);
  const computedSha256 = computePayloadSha256Hex(deliveredPayload);
  const cidMatches = receipt.outputCid === computedCid;
  const shaMatches = receipt.outputSha256 === computedSha256;

  if (cidMatches && shaMatches) {
    return {
      schema: WITNESS_CANARY_SCHEMA_VERSION,
      evidenceCid,
      evidenceKind: evidence.kind,
      witnessId: evidence.witnessId,
      providerId: receipt.providerId,
      orderId: receipt.orderId,
      epoch: receipt.epoch,
      slashDecision: "no-slash-clean",
      slashBps: 0,
      reason: "OUTPUT_CID_AND_SHA256_VERIFIED",
      details: { computedCid, computedSha256 },
    };
  }

  const slashBps = validateSlashBps(slashBpsOverride ?? DEFAULT_SLASH_BPS_BY_KIND[evidence.kind]);
  return {
    schema: WITNESS_CANARY_SCHEMA_VERSION,
    evidenceCid,
    evidenceKind: evidence.kind,
    witnessId: evidence.witnessId,
    providerId: receipt.providerId,
    orderId: receipt.orderId,
    epoch: receipt.epoch,
    slashDecision: "slash-confirmed",
    slashBps,
    reason: "FORGED_OUTPUT_CID_MISMATCH_CONFIRMED",
    details: {
      signedOutputCid: receipt.outputCid,
      computedOutputCid: computedCid,
      signedOutputSha256: receipt.outputSha256,
      computedOutputSha256: computedSha256,
    },
  };
}

/**
 * Applies a cryptographically adjudicated `ViolationEvidence` to the bonded stake ledger.
 *
 * Guarantees:
 *   - Strict idempotency: duplicate `evidenceCid` fails closed (`DUPLICATE_VIOLATION_EVIDENCE`).
 *   - Non-slash verdicts leave bonded stake untouched and return `slashedEn: 0`.
 *   - Confirmed slashes debit `bond:<providerId>` by `round4(bonded * slashBps / 10_000)` and
 *     credit `witness-bounty:<witnessId>`, `kumo-staker-pool`, and `slash-reserve-pool` by the
 *     EXACT same sum, preserving `enLedgerNetSum === 0` at every transition.
 */
export function applyViolationSlash(
  ledger: BondedStakeLedger,
  evidence: ViolationEvidence,
  options?: {
    slashBpsOverride?: number;
    distribution?: SlashDistributionConfig;
  },
): SlashReceipt {
  const verdict = adjudicateViolationEvidence(evidence, options?.slashBpsOverride);
  const bondedBeforeEn = getProviderBondedStakeEn(ledger, verdict.providerId);

  if (verdict.slashDecision !== "slash-confirmed") {
    return {
      schema: WITNESS_CANARY_SCHEMA_VERSION,
      ledgerMode: "en-devnet-simulation",
      realFundsMoved: false,
      evidenceCid: verdict.evidenceCid,
      evidenceKind: verdict.evidenceKind,
      providerId: verdict.providerId,
      witnessId: verdict.witnessId,
      orderId: verdict.orderId,
      epoch: verdict.epoch,
      slashDecision: verdict.slashDecision,
      slashBps: 0,
      bondedBeforeEn,
      slashedEn: 0,
      bondedAfterEn: bondedBeforeEn,
      witnessBountyEn: 0,
      kumoStakerPoolEn: 0,
      slashReservePoolEn: 0,
      enLedgerNetSum: computeEnLedgerNetSum(ledger),
      reason: verdict.reason,
    };
  }

  if (ledger.processedEvidenceCids.has(verdict.evidenceCid)) {
    throw new Error(`DUPLICATE_VIOLATION_EVIDENCE: ${verdict.evidenceCid}`);
  }
  if (bondedBeforeEn <= 0) {
    throw new Error(`NO_BONDED_STAKE_AVAILABLE: provider=${verdict.providerId}`);
  }

  const dist = options?.distribution ?? DEFAULT_SLASH_DISTRIBUTION;
  if (
    !Number.isInteger(dist.witnessBountyShareBps) ||
    !Number.isInteger(dist.kumoStakerShareBps) ||
    dist.witnessBountyShareBps < 0 ||
    dist.kumoStakerShareBps < 0 ||
    dist.witnessBountyShareBps + dist.kumoStakerShareBps > 10_000
  ) {
    throw new Error("INVALID_SLASH_DISTRIBUTION_CONFIG");
  }

  const slashedEn = round4((bondedBeforeEn * verdict.slashBps) / 10_000);
  const witnessBountyEn = round4((slashedEn * dist.witnessBountyShareBps) / 10_000);
  const kumoStakerPoolEn = round4((slashedEn * dist.kumoStakerShareBps) / 10_000);
  const slashReservePoolEn = round4(slashedEn - witnessBountyEn - kumoStakerPoolEn);

  addEn(ledger.enBalances, bondAccountKey(verdict.providerId), -slashedEn);
  if (witnessBountyEn > 0) {
    addEn(ledger.enBalances, witnessBountyAccountKey(verdict.witnessId), witnessBountyEn);
  }
  if (kumoStakerPoolEn > 0) {
    addEn(ledger.enBalances, "kumo-staker-pool", kumoStakerPoolEn);
  }
  if (slashReservePoolEn > 0) {
    addEn(ledger.enBalances, "slash-reserve-pool", slashReservePoolEn);
  }

  const netSum = computeEnLedgerNetSum(ledger);
  if (Math.abs(netSum) > 1e-6) {
    throw new Error(`EN_LEDGER_CONSERVATION_VIOLATION: netSum=${netSum}`);
  }

  ledger.processedEvidenceCids.add(verdict.evidenceCid);
  const receipt: SlashReceipt = {
    schema: WITNESS_CANARY_SCHEMA_VERSION,
    ledgerMode: "en-devnet-simulation",
    realFundsMoved: false,
    evidenceCid: verdict.evidenceCid,
    evidenceKind: verdict.evidenceKind,
    providerId: verdict.providerId,
    witnessId: verdict.witnessId,
    orderId: verdict.orderId,
    epoch: verdict.epoch,
    slashDecision: "slash-confirmed",
    slashBps: verdict.slashBps,
    bondedBeforeEn,
    slashedEn,
    bondedAfterEn: getProviderBondedStakeEn(ledger, verdict.providerId),
    witnessBountyEn,
    kumoStakerPoolEn,
    slashReservePoolEn,
    enLedgerNetSum: netSum,
    reason: verdict.reason,
  };
  ledger.slashHistory.push(receipt);
  return receipt;
}
