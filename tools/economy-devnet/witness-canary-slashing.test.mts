import assert from "node:assert/strict";
import test from "node:test";
import { computeCidV1RawSha256 } from "./en-devnet-loop.mts";
import {
  adjudicateViolationEvidence,
  applyViolationSlash,
  calibrateCrossHardwareCanary,
  calibrateCrossHardwareCanarySuite,
  computeEnLedgerNetSum,
  computePayloadSha256Hex,
  createBondedStakeLedger,
  DEFAULT_CROSS_HARDWARE_CALIBRATION,
  generateCanaryEd25519Keypair,
  getProviderBondedStakeEn,
  postProviderBondEn,
  signWitnessCanaryReceipt,
  verifyWitnessCanaryReceipt,
  VIOLATION_EVIDENCE_SCHEMA,
  type CanaryObservation,
  type ContradictoryDoubleSignEvidence,
  type ForgedOutputCidEvidence,
} from "./witness-canary-slashing.mts";

function makeObservation(opts: {
  orderId: string;
  epoch: number;
  promptCid: string;
  providerId: string;
  hardwareClass: "mac-mini-m4" | "pc-7735hs-awai-os" | "pc-7735hs-linux";
  engine: "splash" | "llama-cpp-vulkan" | "llama-cpp-cpu";
  rawOutput: string;
  tokens: string[];
  keypair: ReturnType<typeof generateCanaryEd25519Keypair>;
  temperature?: number;
  overrideOutputCid?: string;
  overrideOrderCid?: string;
  modelDigest?: string;
  settledLeaseEn?: number;
}): CanaryObservation {
  const orderCid =
    opts.overrideOrderCid ??
    computeCidV1RawSha256(JSON.stringify({ orderId: opts.orderId, epoch: opts.epoch, promptCid: opts.promptCid }));
  const receipt = signWitnessCanaryReceipt(
    {
      orderId: opts.orderId,
      epoch: opts.epoch,
      orderCid,
      promptCid: opts.promptCid,
      providerId: opts.providerId,
      hardwareClass: opts.hardwareClass,
      engine: opts.engine,
      modelId: "qwen3-8b-q4_k_m",
      modelDigest: opts.modelDigest ?? "sha256:qwen3-8b-q4_k_m-b046a8d",
      temperature: opts.temperature ?? 0,
      outputCid: opts.overrideOutputCid ?? computeCidV1RawSha256(opts.rawOutput),
      outputSha256: computePayloadSha256Hex(opts.rawOutput),
      promptTokens: 32,
      completionTokens: opts.tokens.length,
      settledLeaseEn: opts.settledLeaseEn ?? 20,
      observedAt: "2026-12-16T07:05:00.000Z",
    },
    opts.keypair,
  );
  return {
    receipt,
    rawOutput: opts.rawOutput,
    tokens: opts.tokens,
    latencyMs: opts.hardwareClass === "mac-mini-m4" ? 410 : 1850,
  };
}

test("ADR 0037 O4 / C6: Apple Silicon splash vs AMD 7735HS Vulkan temperature-0 benign drift NEVER triggers slashing", () => {
  const macKp = generateCanaryEd25519Keypair();
  const amdKp = generateCanaryEd25519Keypair();
  const promptCid = computeCidV1RawSha256("canary-prompt-t0-001");

  // 1. Exact token match across backends -> no-slash-clean
  const exactText = "Deterministic canary output for Awai ledger verification.";
  const exactTokens = exactText.split(" ");
  const refExact = makeObservation({
    orderId: "canary-1",
    epoch: 101,
    promptCid,
    providerId: "dan",
    hardwareClass: "mac-mini-m4",
    engine: "splash",
    rawOutput: exactText,
    tokens: exactTokens,
    keypair: macKp,
  });
  const candExact = makeObservation({
    orderId: "canary-1",
    epoch: 101,
    promptCid,
    providerId: "7735hs-mq-220",
    hardwareClass: "pc-7735hs-awai-os",
    engine: "llama-cpp-vulkan",
    rawOutput: exactText,
    tokens: exactTokens,
    keypair: amdKp,
  });

  const exactRes = calibrateCrossHardwareCanary(refExact, candExact);
  assert.equal(exactRes.crossHardwarePair, true);
  assert.equal(exactRes.exactOutputCidMatch, true);
  assert.equal(exactRes.canaryStatus, "exact-match");
  assert.equal(exactRes.slaExclusionRecommended, false);
  assert.equal(exactRes.slashDecision, "no-slash-clean");
  assert.equal(exactRes.slashBps, 0);

  // 2. Benign floating-point / quantization token drift within threshold -> no-slash-hardware-variance
  const refDriftTokens = ["Awai", "routes", "agent-batch", "jobs", "to", "7735HS", "Vulkan", "nodes", "at", "lower", "cost."];
  const candDriftTokens = ["Awai", "routes", "agent-batch", "jobs", "to", "7735HS", "Vulkan", "nodes", "for", "lower", "cost."];
  const refDrift = makeObservation({
    orderId: "canary-2",
    epoch: 102,
    promptCid,
    providerId: "dan",
    hardwareClass: "mac-mini-m4",
    engine: "splash",
    rawOutput: refDriftTokens.join(" "),
    tokens: refDriftTokens,
    keypair: macKp,
  });
  const candDrift = makeObservation({
    orderId: "canary-2",
    epoch: 102,
    promptCid,
    providerId: "7735hs-mq-220",
    hardwareClass: "pc-7735hs-awai-os",
    engine: "llama-cpp-vulkan",
    rawOutput: candDriftTokens.join(" "),
    tokens: candDriftTokens,
    keypair: amdKp,
  });

  const driftRes = calibrateCrossHardwareCanary(refDrift, candDrift);
  assert.equal(driftRes.crossHardwarePair, true);
  assert.equal(driftRes.exactOutputCidMatch, false);
  assert.equal(driftRes.firstDivergenceIndex, 8);
  assert.equal(driftRes.canaryStatus, "calibrated-within-threshold");
  assert.equal(driftRes.slaExclusionRecommended, false);
  assert.equal(driftRes.slashDecision, "no-slash-hardware-variance");
  assert.equal(driftRes.slashBps, 0);

  // 3. Heavy cross-backend divergence above threshold -> SLA exclusion only, STILL no-slash-hardware-variance!
  const refHeavyTokens = ["One", "two", "three", "four", "five", "six", "seven", "eight"];
  const candHeavyTokens = ["One", "alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa"];
  const refHeavy = makeObservation({
    orderId: "canary-3",
    epoch: 103,
    promptCid,
    providerId: "dan",
    hardwareClass: "mac-mini-m4",
    engine: "splash",
    rawOutput: refHeavyTokens.join(" "),
    tokens: refHeavyTokens,
    keypair: macKp,
  });
  const candHeavy = makeObservation({
    orderId: "canary-3",
    epoch: 103,
    promptCid,
    providerId: "7735hs-mq-220",
    hardwareClass: "pc-7735hs-awai-os",
    engine: "llama-cpp-vulkan",
    rawOutput: candHeavyTokens.join(" "),
    tokens: candHeavyTokens,
    keypair: amdKp,
  });

  const heavyRes = calibrateCrossHardwareCanary(refHeavy, candHeavy);
  assert.equal(heavyRes.canaryStatus, "hardware-variance-degraded-no-slash");
  assert.equal(heavyRes.slaExclusionRecommended, true);
  assert.equal(heavyRes.slashDecision, "no-slash-hardware-variance");
  assert.equal(heavyRes.slashBps, 0);

  // 4. Full suite calibration proves falseSlashes === 0
  const suite = calibrateCrossHardwareCanarySuite(
    [
      { reference: refExact, candidate: candExact },
      { reference: refDrift, candidate: candDrift },
      { reference: refHeavy, candidate: candHeavy },
    ],
    DEFAULT_CROSS_HARDWARE_CALIBRATION,
  );
  assert.equal(suite.sampleCount, 3);
  assert.equal(suite.exactMatches, 1);
  assert.equal(suite.calibratedWithinThreshold, 1);
  assert.equal(suite.slaDegradedNoSlash, 1);
  assert.equal(suite.falseSlashes, 0);
  assert.equal(suite.recommendedThresholds.allowHardwareVarianceWithoutSlash, true);
});

test("ADR 0037 O4 / C6: canary calibration fails closed on non-zero temperature or forged outputCid", () => {
  const macKp = generateCanaryEd25519Keypair();
  const amdKp = generateCanaryEd25519Keypair();
  const promptCid = computeCidV1RawSha256("canary-fail-closed");

  const refT0 = makeObservation({
    orderId: "canary-t1",
    epoch: 10,
    promptCid,
    providerId: "dan",
    hardwareClass: "mac-mini-m4",
    engine: "splash",
    rawOutput: "hello world",
    tokens: ["hello", "world"],
    keypair: macKp,
    temperature: 0,
  });
  const candNonZeroT = makeObservation({
    orderId: "canary-t1",
    epoch: 10,
    promptCid,
    providerId: "7735hs-mq-220",
    hardwareClass: "pc-7735hs-awai-os",
    engine: "llama-cpp-vulkan",
    rawOutput: "hello world",
    tokens: ["hello", "world"],
    keypair: amdKp,
    temperature: 0.7,
  });
  assert.throws(() => calibrateCrossHardwareCanary(refT0, candNonZeroT), /CANARY_REQUIRES_TEMPERATURE_ZERO/);

  const candForgedCid = makeObservation({
    orderId: "canary-t1",
    epoch: 10,
    promptCid,
    providerId: "7735hs-mq-220",
    hardwareClass: "pc-7735hs-awai-os",
    engine: "llama-cpp-vulkan",
    rawOutput: "hello world",
    tokens: ["hello", "world"],
    keypair: amdKp,
    overrideOutputCid: computeCidV1RawSha256("completely-different-forged-output"),
  });
  assert.throws(() => calibrateCrossHardwareCanary(refT0, candForgedCid), /CANDIDATE_OUTPUT_DIGEST_FORGERY/);
});

test("ADR 0054 C6: contradictory Ed25519 double-signature on conflicting (orderCid, outputCid) slashes bonded stake with enLedgerNetSum === 0", () => {
  const ledger = createBondedStakeLedger();
  const providerKp = generateCanaryEd25519Keypair();
  const witnessKp = generateCanaryEd25519Keypair();
  const promptCid = computeCidV1RawSha256("order-prompt-double-sign");

  const bond = postProviderBondEn(ledger, "7735hs-mq-220", 1_000);
  assert.equal(bond.bondedStakeEn, 1_000);
  assert.equal(bond.enLedgerNetSum, 0);

  const first = makeObservation({
    orderId: "ord-c6-double-sign",
    epoch: 42,
    promptCid,
    providerId: "7735hs-mq-220",
    hardwareClass: "pc-7735hs-awai-os",
    engine: "llama-cpp-vulkan",
    rawOutput: "output variant A",
    tokens: ["output", "variant", "A"],
    keypair: providerKp,
    overrideOrderCid: computeCidV1RawSha256("ord-cid-A"),
  });
  const second = makeObservation({
    orderId: "ord-c6-double-sign",
    epoch: 42,
    promptCid,
    providerId: "7735hs-mq-220",
    hardwareClass: "pc-7735hs-awai-os",
    engine: "llama-cpp-vulkan",
    rawOutput: "output variant B",
    tokens: ["output", "variant", "B"],
    keypair: providerKp,
    overrideOrderCid: computeCidV1RawSha256("ord-cid-B"),
  });

  const evidence: ContradictoryDoubleSignEvidence = {
    schema: VIOLATION_EVIDENCE_SCHEMA,
    kind: "contradictory-double-sign",
    witnessId: "witness-dan-01",
    witnessSpkiB64: witnessKp.publicSpkiB64,
    observedAt: "2026-12-16T07:06:00.000Z",
    firstReceipt: first.receipt,
    secondReceipt: second.receipt,
  };

  const slash = applyViolationSlash(ledger, evidence);
  assert.equal(slash.slashDecision, "slash-confirmed");
  assert.equal(slash.slashBps, 5000);
  assert.equal(slash.bondedBeforeEn, 1_000);
  assert.equal(slash.slashedEn, 500);
  assert.equal(slash.bondedAfterEn, 500);
  assert.equal(slash.witnessBountyEn, 50);
  assert.equal(slash.kumoStakerPoolEn, 200);
  assert.equal(slash.slashReservePoolEn, 250);
  assert.equal(slash.enLedgerNetSum, 0);
  assert.equal(slash.realFundsMoved, false);
  assert.equal(computeEnLedgerNetSum(ledger), 0);
  assert.equal(getProviderBondedStakeEn(ledger, "7735hs-mq-220"), 500);

  // Replay protection: same evidence cannot double-slash
  assert.throws(() => applyViolationSlash(ledger, evidence), /DUPLICATE_VIOLATION_EVIDENCE/);
  assert.equal(computeEnLedgerNetSum(ledger), 0);
});

test("ADR 0054 C6: forged outputCid mismatching verified payload SHA-256/CIDv1 deterministically slashes bonded stake with enLedgerNetSum === 0", () => {
  const ledger = createBondedStakeLedger();
  const providerKp = generateCanaryEd25519Keypair();
  const witnessKp = generateCanaryEd25519Keypair();
  const promptCid = computeCidV1RawSha256("order-prompt-forged-cid");

  postProviderBondEn(ledger, "7735hs-609d34", 400);

  const deliveredPayload = "actual delivered inference bytes from node";
  const forgedObs = makeObservation({
    orderId: "ord-c6-forged-cid",
    epoch: 77,
    promptCid,
    providerId: "7735hs-609d34",
    hardwareClass: "pc-7735hs-awai-os",
    engine: "llama-cpp-vulkan",
    rawOutput: deliveredPayload,
    tokens: ["actual", "delivered", "inference"],
    keypair: providerKp,
    overrideOutputCid: computeCidV1RawSha256("fake-claimed-output-bytes"),
  });
  assert.equal(verifyWitnessCanaryReceipt(forgedObs.receipt), true);

  const evidence: ForgedOutputCidEvidence = {
    schema: VIOLATION_EVIDENCE_SCHEMA,
    kind: "forged-output-cid",
    witnessId: "witness-benjamin-02",
    witnessSpkiB64: witnessKp.publicSpkiB64,
    observedAt: "2026-12-16T07:07:00.000Z",
    receipt: forgedObs.receipt,
    deliveredPayload,
  };

  const slash = applyViolationSlash(ledger, evidence);
  assert.equal(slash.slashDecision, "slash-confirmed");
  assert.equal(slash.slashBps, 2500);
  assert.equal(slash.bondedBeforeEn, 400);
  assert.equal(slash.slashedEn, 100);
  assert.equal(slash.bondedAfterEn, 300);
  assert.equal(slash.witnessBountyEn, 10);
  assert.equal(slash.kumoStakerPoolEn, 40);
  assert.equal(slash.slashReservePoolEn, 50);
  assert.equal(slash.enLedgerNetSum, 0);
  assert.equal(computeEnLedgerNetSum(ledger), 0);
});

test("Negative controls: rejects forged signatures, enforces Witness role separation, and protects distinct-provider drift", () => {
  const ledger = createBondedStakeLedger();
  const macKp = generateCanaryEd25519Keypair();
  const amdKp = generateCanaryEd25519Keypair();
  const witnessKp = generateCanaryEd25519Keypair();
  const promptCid = computeCidV1RawSha256("neg-controls");

  postProviderBondEn(ledger, "7735hs-mq-220", 800);

  const macObs = makeObservation({
    orderId: "ord-neg-1",
    epoch: 5,
    promptCid,
    providerId: "dan",
    hardwareClass: "mac-mini-m4",
    engine: "splash",
    rawOutput: "mac metal output",
    tokens: ["mac", "metal", "output"],
    keypair: macKp,
  });
  const amdObs = makeObservation({
    orderId: "ord-neg-1",
    epoch: 5,
    promptCid,
    providerId: "7735hs-mq-220",
    hardwareClass: "pc-7735hs-awai-os",
    engine: "llama-cpp-vulkan",
    rawOutput: "amd vulkan output drift",
    tokens: ["amd", "vulkan", "output", "drift"],
    keypair: amdKp,
  });

  // 1. Distinct providers submitted as double-sign -> protected (no-slash-hardware-variance)
  const crossProviderRes = applyViolationSlash(ledger, {
    schema: VIOLATION_EVIDENCE_SCHEMA,
    kind: "contradictory-double-sign",
    witnessId: "witness-g0",
    witnessSpkiB64: witnessKp.publicSpkiB64,
    observedAt: "2026-12-16T07:08:00.000Z",
    firstReceipt: macObs.receipt,
    secondReceipt: amdObs.receipt,
  });
  assert.equal(crossProviderRes.slashDecision, "no-slash-hardware-variance");
  assert.equal(crossProviderRes.slashedEn, 0);
  assert.equal(getProviderBondedStakeEn(ledger, "7735hs-mq-220"), 800);

  // 2. Tampered Ed25519 signature attempting to frame honest provider -> reject-invalid-evidence
  const tamperedReceipt = { ...amdObs.receipt, outputCid: computeCidV1RawSha256("tampered-by-attacker") };
  const frameVerdict = adjudicateViolationEvidence({
    schema: VIOLATION_EVIDENCE_SCHEMA,
    kind: "forged-output-cid",
    witnessId: "witness-g0",
    witnessSpkiB64: witnessKp.publicSpkiB64,
    observedAt: "2026-12-16T07:08:01.000Z",
    receipt: tamperedReceipt,
    deliveredPayload: amdObs.rawOutput,
  });
  assert.equal(frameVerdict.slashDecision, "reject-invalid-evidence");
  assert.equal(frameVerdict.reason, "INVALID_RECEIPT_ED25519_SIGNATURE");
  assert.equal(frameVerdict.slashBps, 0);

  // 3. Witness role separation (:cjoin/role-separation) rejects self-witnessing
  const selfWitnessVerdict = adjudicateViolationEvidence({
    schema: VIOLATION_EVIDENCE_SCHEMA,
    kind: "forged-output-cid",
    witnessId: "7735hs-mq-220",
    witnessSpkiB64: amdKp.publicSpkiB64,
    observedAt: "2026-12-16T07:08:02.000Z",
    receipt: amdObs.receipt,
    deliveredPayload: "other payload",
  });
  assert.equal(selfWitnessVerdict.slashDecision, "reject-invalid-evidence");
  assert.equal(selfWitnessVerdict.reason, "WITNESS_ROLE_SEPARATION_VIOLATION");

  // 4. Honest payload matching signed outputCid -> no-slash-clean
  const cleanRes = applyViolationSlash(ledger, {
    schema: VIOLATION_EVIDENCE_SCHEMA,
    kind: "forged-output-cid",
    witnessId: "witness-g0",
    witnessSpkiB64: witnessKp.publicSpkiB64,
    observedAt: "2026-12-16T07:08:03.000Z",
    receipt: amdObs.receipt,
    deliveredPayload: amdObs.rawOutput,
  });
  assert.equal(cleanRes.slashDecision, "no-slash-clean");
  assert.equal(cleanRes.slashedEn, 0);
  assert.equal(computeEnLedgerNetSum(ledger), 0);
});
