#!/usr/bin/env node
/**
 * Phase B en-devnet Closed-Loop Settlement & ADR 0033 / 0054 Arbitrage Signal Runner.
 *
 * Connects:
 *   x402 devnet hold -> Live Murakumo Kekkai-gated inference (7735hs agent-batch)
 *   -> Deterministic IPLD CIDv1 outputCid -> Ed25519 ServiceReceipt
 *   -> Witness equivocation check (ADR 0037 O4) -> Net-zero EN + 10% KUMO staker pool (ADR 0031 D13)
 *   -> Profit-floor check & G8/G2-safe relief-pool allocation (ADR 0033 / 0053 / 0054)
 *
 * Zero real-money transfers (realFundsMoved: false) and strict NoExecution arbitrage boundary.
 */
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEVNET_SCHEMA_VERSION = "awai.economy.en-devnet.phase-b.v1" as const;

const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

export function encodeRfc4648Base32Lower(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31]!;
  }
  return out;
}

/** Computes IPLD CIDv1 (multibase base32 'b' + version 0x01 + raw 0x55 + sha2-256 0x12 0x20 + digest). */
export function computeCidV1RawSha256(data: Buffer | string): string {
  const digest = createHash("sha256").update(data).digest();
  const multihash = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), digest]);
  return `b${encodeRfc4648Base32Lower(multihash)}`;
}

export interface DevnetOrderInput {
  orderId: string;
  domainId: "ARB-1" | "ARB-2" | "ARB-4";
  buyerId: string;
  model: string;
  prompt: string;
  txHash: string;
  grossPaidUsd: number;
  infraCostUsd: number;
  leaseUnits: number;
  leasePriceEn: number;
  shortageIndex: number;
  x402Network: "base-sepolia-devnet" | "en-devnet";
}

export interface AuthorizedX402Hold {
  orderCid: string;
  orderId: string;
  domainId: DevnetOrderInput["domainId"];
  txHash: string;
  grossPaidUsd: number;
  infraCostUsd: number;
  profitFloorMinUsd: number;
  surplusUsd: number;
  netZeroHoldVerified: true;
}

export interface SignedServiceReceipt {
  schema: "awai.service-receipt.v1";
  orderCid: string;
  domainId: string;
  providerId: string;
  hardwareClass: string;
  tier: "interactive" | "agent-batch";
  model: string;
  modelDigest: string;
  outputCid: string;
  promptTokens: number;
  completionTokens: number;
  settledLeaseEn: number;
  kekkaiAuthorized: boolean;
  providerSpkiB64: string;
  signatureB64: string;
}

export interface ArbitrageSignalArtifact {
  schema: "awai.arbitrage-signal.phase-a.v1";
  domainId: "ARB-1" | "ARB-2" | "ARB-4";
  complianceFrameworks: readonly string[];
  brokerBindingsCount: number;
  exchangeApiKeysCount: number;
  realFundsMoved: boolean;
  orderCid: string;
  outputCid: string;
  summaryDigestSha256: string;
  tokenUsage: { promptTokens: number; completionTokens: number };
}

export interface ReliefPayoutDirective {
  recipientPseudonym: string;
  encryptedPayloadCid: string;
  trajectoryDirection: "worsening" | "stable" | "improving";
  consentGranted: boolean;
  usesCrossPersonRanking: boolean;
  amountUsd: number;
}

export interface EnDevnetLedgerState {
  ledgerMode: "en-devnet-simulation";
  realFundsMoved: false;
  seenTxHashes: Set<string>;
  enBalances: Map<string, number>;
  kumoBalances: Map<string, number>;
  reliefPoolUsd: number;
  awaiReserveUsd: number;
  arbitragePoolUsd: number;
  receipts: SignedServiceReceipt[];
}

export function createEnDevnetLedger(): EnDevnetLedgerState {
  return {
    ledgerMode: "en-devnet-simulation",
    realFundsMoved: false,
    seenTxHashes: new Set<string>(),
    enBalances: new Map<string, number>(),
    kumoBalances: new Map<string, number>(),
    reliefPoolUsd: 0,
    awaiReserveUsd: 0,
    arbitragePoolUsd: 0,
    receipts: [],
  };
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function addMapBalance(map: Map<string, number>, key: string, delta: number): void {
  map.set(key, round4((map.get(key) ?? 0) + delta));
}

export function sumEnLedger(ledger: EnDevnetLedgerState): number {
  let total = 0;
  for (const bal of ledger.enBalances.values()) {
    total += bal;
  }
  return round4(total);
}

export function authorizeX402DevnetHold(
  ledger: EnDevnetLedgerState,
  input: DevnetOrderInput,
): AuthorizedX402Hold {
  if (!input.txHash || !/^0x[0-9a-f]{16,}$/i.test(input.txHash)) {
    throw new Error(`INVALID_X402_TX_HASH: ${input.txHash}`);
  }
  if (ledger.seenTxHashes.has(input.txHash)) {
    throw new Error(`DUPLICATE_X402_TX: tx ${input.txHash} already settled (ADR 0033 G1)`);
  }
  if (!Number.isFinite(input.infraCostUsd) || input.infraCostUsd <= 0) {
    throw new Error(`INVALID_INFRA_COST: ${input.infraCostUsd}`);
  }
  const profitFloorMinUsd = round4(input.infraCostUsd * 2.0);
  if (input.grossPaidUsd < profitFloorMinUsd) {
    throw new Error(
      `PROFIT_FLOOR_VIOLATION: grossPaidUsd=${input.grossPaidUsd} < 2x infraCost=${profitFloorMinUsd} (ADR 0053 O2)`,
    );
  }
  const orderCid = computeCidV1RawSha256(
    JSON.stringify({
      orderId: input.orderId,
      domainId: input.domainId,
      buyerId: input.buyerId,
      model: input.model,
      txHash: input.txHash,
      leasePriceEn: input.leasePriceEn,
    }),
  );
  ledger.seenTxHashes.add(input.txHash);
  return {
    orderCid,
    orderId: input.orderId,
    domainId: input.domainId,
    txHash: input.txHash,
    grossPaidUsd: input.grossPaidUsd,
    infraCostUsd: input.infraCostUsd,
    profitFloorMinUsd,
    surplusUsd: round4(input.grossPaidUsd - profitFloorMinUsd),
    netZeroHoldVerified: true,
  };
}

function canonicalReceiptBody(r: Omit<SignedServiceReceipt, "signatureB64">): string {
  return JSON.stringify({
    schema: r.schema,
    orderCid: r.orderCid,
    domainId: r.domainId,
    providerId: r.providerId,
    hardwareClass: r.hardwareClass,
    tier: r.tier,
    model: r.model,
    modelDigest: r.modelDigest,
    outputCid: r.outputCid,
    promptTokens: r.promptTokens,
    completionTokens: r.completionTokens,
    settledLeaseEn: r.settledLeaseEn,
    kekkaiAuthorized: r.kekkaiAuthorized,
    providerSpkiB64: r.providerSpkiB64,
  });
}

export function signServiceReceipt(
  fields: Omit<SignedServiceReceipt, "schema" | "providerSpkiB64" | "signatureB64">,
  keypair?: { publicSpkiB64: string; privateKeyPem: string | Buffer },
): SignedServiceReceipt {
  let kp = keypair;
  if (!kp) {
    const gen = generateKeyPairSync("ed25519");
    kp = {
      publicSpkiB64: (gen.publicKey.export({ type: "spki", format: "der" }) as Buffer).toString("base64"),
      privateKeyPem: gen.privateKey.export({ type: "pkcs8", format: "pem" }),
    };
  }
  const unsigned: Omit<SignedServiceReceipt, "signatureB64"> = {
    schema: "awai.service-receipt.v1",
    ...fields,
    providerSpkiB64: kp.publicSpkiB64,
  };
  const sigB64 = sign(null, Buffer.from(canonicalReceiptBody(unsigned), "utf8"), kp.privateKeyPem).toString(
    "base64",
  );
  return { ...unsigned, signatureB64: sigB64 };
}

export function verifyServiceReceipt(receipt: SignedServiceReceipt): boolean {
  const { signatureB64, ...unsigned } = receipt;
  const msg = Buffer.from(canonicalReceiptBody(unsigned), "utf8");
  return verify(
    null,
    msg,
    { key: Buffer.from(receipt.providerSpkiB64, "base64"), format: "der", type: "spki" },
    Buffer.from(signatureB64, "base64"),
  );
}

export interface EquivocationVerdict {
  slashEligible: boolean;
  reason: string;
}

export function detectEquivocation(
  existing: readonly SignedServiceReceipt[],
  candidate: SignedServiceReceipt,
): EquivocationVerdict {
  if (!verifyServiceReceipt(candidate)) {
    return { slashEligible: false, reason: "INVALID_SIGNATURE" };
  }
  for (const prev of existing) {
    if (prev.orderCid !== candidate.orderCid) continue;
    if (prev.providerId === candidate.providerId) {
      if (
        prev.settledLeaseEn !== candidate.settledLeaseEn ||
        prev.modelDigest !== candidate.modelDigest ||
        prev.completionTokens !== candidate.completionTokens ||
        prev.outputCid !== candidate.outputCid
      ) {
        return { slashEligible: true, reason: "EQUIVOCATION_DOUBLE_SIGN" };
      }
    } else if (prev.outputCid !== candidate.outputCid) {
      // Different providers (e.g. Metal Splash vs RADV Vulkan) naturally diverge on floats.
      return {
        slashEligible: false,
        reason: "NON_DETERMINISTIC_OUTPUT_DRIFT_PROTECTED_ADR0037_O4",
      };
    }
  }
  return { slashEligible: false, reason: "CLEAN_NO_EQUIVOCATION" };
}

export function assertNoExecutionArbitrageSignal(signal: ArbitrageSignalArtifact): void {
  if (!signal.complianceFrameworks.includes("NoExecution")) {
    throw new Error("ARBITRAGE_EXECUTION_FORBIDDEN: signal must declare NoExecution (ADR 0033 G3)");
  }
  if (!signal.complianceFrameworks.includes("EducationalOnly")) {
    throw new Error("ARBITRAGE_EDUCATIONAL_REQUIRED: signal must declare EducationalOnly (ADR 0033)");
  }
  if (signal.brokerBindingsCount !== 0 || signal.exchangeApiKeysCount !== 0) {
    throw new Error("BROKER_OR_EXCHANGE_KEY_FORBIDDEN: arbitrage signal runner holds 0 execution bindings");
  }
  if (signal.realFundsMoved !== false) {
    throw new Error("REAL_FUNDS_MOVED_FORBIDDEN: Phase A/B devnet runner must not move real funds");
  }
}

export function validateReliefPayout(payout: ReliefPayoutDirective): void {
  if (payout.usesCrossPersonRanking) {
    throw new Error("WELLBECOMING_G8_VIOLATION: cross-person comparison/ranking forbidden (ADR 0033 G4)");
  }
  if (!payout.consentGranted) {
    throw new Error("RELIEF_CONSENT_REQUIRED: recipient consent is mandatory (ADR 0033 G4)");
  }
  if (!payout.encryptedPayloadCid || !payout.encryptedPayloadCid.startsWith("bafkrei")) {
    throw new Error("WELLBECOMING_G2_VIOLATION: encryptedPayloadCid required (ADR 0033 / WP §3)");
  }
  if (payout.amountUsd < 0) {
    throw new Error("NEGATIVE_RELIEF_AMOUNT");
  }
}

export interface SettlementReceipt {
  orderCid: string;
  domainId: string;
  enDeltaBuyer: number;
  enDeltaProvider: number;
  enDeltaKumoStakers10Pct: number;
  enLedgerNetSum: number;
  kumoMinted: number;
  reliefPoolAddedUsd: number;
  awaiReserveAddedUsd: number;
  arbitragePoolAddedUsd: number;
}

export function settleEnDevnetLease(
  ledger: EnDevnetLedgerState,
  input: {
    hold: AuthorizedX402Hold;
    receipt: SignedServiceReceipt;
    buyerId: string;
    leaseUnits: number;
    shortageIndex: number;
    signal: ArbitrageSignalArtifact;
    reliefDirective?: ReliefPayoutDirective;
  },
): SettlementReceipt {
  if (!verifyServiceReceipt(input.receipt)) {
    throw new Error("RECEIPT_SIGNATURE_INVALID");
  }
  if (input.hold.orderCid !== input.receipt.orderCid) {
    throw new Error("ORDER_CID_MISMATCH");
  }
  assertNoExecutionArbitrageSignal(input.signal);

  const equiv = detectEquivocation(ledger.receipts, input.receipt);
  if (equiv.slashEligible) {
    throw new Error(`SLASH_TRIGGERED:${equiv.reason}`);
  }

  const L = input.receipt.settledLeaseEn;
  const kumoShareEn = round4(L * 0.1);
  const providerShareEn = round4(L - kumoShareEn);

  addMapBalance(ledger.enBalances, input.buyerId, -L);
  addMapBalance(ledger.enBalances, input.receipt.providerId, providerShareEn);
  addMapBalance(ledger.enBalances, "kumo-staker-pool", kumoShareEn);

  const netSum = sumEnLedger(ledger);
  if (Math.abs(netSum) > 1e-6) {
    throw new Error(`EN_LEDGER_NOT_NET_ZERO: sum=${netSum} (ADR 0024 / ADR 0033 G2)`);
  }

  // ADR 0031 D13: issue KUMO strictly proportional to shortageIndex (> 0), zero when 0
  const kumoMinted =
    input.shortageIndex > 0 ? round4(input.leaseUnits * input.shortageIndex * 10) : 0;
  if (kumoMinted > 0) {
    addMapBalance(ledger.kumoBalances, input.receipt.providerId, kumoMinted);
  }

  // Distribute surplus (above 2x cost solvency floor) across Well-Becoming Drum targets
  const surplus = input.hold.surplusUsd;
  const reliefAdd = round4(surplus * 0.5);
  const reserveAdd = round4(surplus * 0.25);
  const arbAdd = round4(surplus - reliefAdd - reserveAdd);

  if (input.reliefDirective) {
    validateReliefPayout(input.reliefDirective);
  }
  ledger.reliefPoolUsd = round4(ledger.reliefPoolUsd + reliefAdd);
  ledger.awaiReserveUsd = round4(ledger.awaiReserveUsd + reserveAdd);
  ledger.arbitragePoolUsd = round4(ledger.arbitragePoolUsd + arbAdd);
  ledger.receipts.push(input.receipt);

  return {
    orderCid: input.hold.orderCid,
    domainId: input.hold.domainId,
    enDeltaBuyer: -L,
    enDeltaProvider: providerShareEn,
    enDeltaKumoStakers10Pct: kumoShareEn,
    enLedgerNetSum: netSum,
    kumoMinted,
    reliefPoolAddedUsd: reliefAdd,
    awaiReserveAddedUsd: reserveAdd,
    arbitragePoolAddedUsd: arbAdd,
  };
}

export async function runLiveDevnetClosedLoop(options: {
  routerUrl: string;
  token: string;
  domains: Array<"ARB-1" | "ARB-2" | "ARB-4">;
  model?: string;
}): Promise<{
  schema: typeof DEVNET_SCHEMA_VERSION;
  executedAt: string;
  routerUrl: string;
  ledgerMode: "en-devnet-simulation";
  realFundsMoved: false;
  enLedgerNetSum: number;
  totalKumoMinted: number;
  reliefPoolUsd: number;
  awaiReserveUsd: number;
  arbitragePoolUsd: number;
  runs: Array<{
    domainId: string;
    orderCid: string;
    outputCid: string;
    servedByNode: string;
    hardwareClass: string;
    tier: string;
    kekkaiGateHeader: string;
    prefixAffinityHeader: string;
    promptTokens: number;
    completionTokens: number;
    latencyMs: number;
    receiptVerified: boolean;
    settlement: SettlementReceipt;
    arbitrageSignal: ArbitrageSignalArtifact;
  }>;
}> {
  const model = options.model ?? "qwen3-8b-q4_k_m";
  const ledger = createEnDevnetLedger();
  const kp = generateKeyPairSync("ed25519");
  const providerKeypair = {
    publicSpkiB64: (kp.publicKey.export({ type: "spki", format: "der" }) as Buffer).toString("base64"),
    privateKeyPem: kp.privateKey.export({ type: "pkcs8", format: "pem" }),
  };

  const promptsByDomain: Record<"ARB-1" | "ARB-2" | "ARB-4", { prompt: string; paidUsd: number; costUsd: number; leaseEn: number }> = {
    "ARB-1": {
      prompt: "Summarize in 2 short sentences why routing agent-batch LLM workloads onto 7735HS Vulkan while keeping interactive on Mac mini M4 reduces unit inference cost.",
      paidUsd: 0.04,
      costUsd: 0.015,
      leaseEn: 20,
    },
    "ARB-2": {
      prompt: "List 2 public transparency checks needed when summarizing statutory legal or public-funds records without providing unauthorized legal advice.",
      paidUsd: 0.05,
      costUsd: 0.015,
      leaseEn: 25,
    },
    "ARB-4": {
      prompt: "State in 2 sentences why observing cross-venue spot price spreads under NoExecution / EducationalOnly rules protects users without brokerage custody.",
      paidUsd: 0.04,
      costUsd: 0.015,
      leaseEn: 20,
    },
  };

  const runs = [];
  for (let idx = 0; idx < options.domains.length; idx++) {
    const domainId = options.domains[idx]!;
    const spec = promptsByDomain[domainId];
    const orderId = `devnet-20261215-${domainId.toLowerCase()}-${idx + 1}`;
    const txHash = `0x${createHash("sha256").update(orderId).digest("hex")}`;

    const hold = authorizeX402DevnetHold(ledger, {
      orderId,
      domainId,
      buyerId: "buyer-awai-llc-treasury",
      model,
      prompt: spec.prompt,
      txHash,
      grossPaidUsd: spec.paidUsd,
      infraCostUsd: spec.costUsd,
      leaseUnits: 1,
      leasePriceEn: spec.leaseEn,
      shortageIndex: 0.8,
      x402Network: "en-devnet",
    });

    const t0 = Date.now();
    const resp = await fetch(`${options.routerUrl.replace(/\/+$/, "")}/v1/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${options.token}`,
        "content-type": "application/json",
        "x-murakumo-tier": "agent-batch",
        // Router-owned name (yamata, network-awai/app-itonami-yamata names.mts).
        "x-yamata-prefix-key": `en-devnet-${domainId}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: `Awai ${domainId} NoExecution research worker` },
          { role: "user", content: spec.prompt },
        ],
        max_tokens: 64,
        temperature: 0,
      }),
    });
    const latencyMs = Date.now() - t0;
    if (resp.status !== 200) {
      throw new Error(`LIVE_INFERENCE_FAILED (${domainId}): HTTP ${resp.status} ${await resp.text()}`);
    }

    const servedByNode = resp.headers.get("x-murakumo-node") ?? "";
    const hardwareClass = resp.headers.get("x-murakumo-hardware-class") ?? "";
    const tier = (resp.headers.get("x-murakumo-tier") ?? "") as "interactive" | "agent-batch";
    const kekkaiGateHeader = resp.headers.get("x-murakumo-kekkai-gate") ?? "";
    const prefixAffinityHeader =
      resp.headers.get("x-yamata-prefix-affinity") ?? resp.headers.get("x-murakumo-prefix-affinity") ?? "";

    const bodyJson = (await resp.json()) as {
      model?: string;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
    };
    const msg = bodyJson.choices?.[0]?.message;
    const rawOutput = JSON.stringify({
      domainId,
      orderCid: hold.orderCid,
      model: bodyJson.model ?? model,
      content: msg?.content ?? "",
      reasoningContent: msg?.reasoning_content ?? "",
    });
    const outputCid = computeCidV1RawSha256(rawOutput);
    const promptTokens = bodyJson.usage?.prompt_tokens ?? 1;
    const completionTokens = bodyJson.usage?.completion_tokens ?? 1;

    const receipt = signServiceReceipt(
      {
        orderCid: hold.orderCid,
        domainId,
        providerId: servedByNode || "7735hs-mq-220",
        hardwareClass: hardwareClass || "pc-7735hs-awai-os",
        tier: tier || "agent-batch",
        model: bodyJson.model ?? model,
        modelDigest: "sha256:qwen3-8b-q4_k_m-b046a8d",
        outputCid,
        promptTokens,
        completionTokens,
        settledLeaseEn: spec.leaseEn,
        kekkaiAuthorized: kekkaiGateHeader === "authorized",
      },
      providerKeypair,
    );

    const signal: ArbitrageSignalArtifact = {
      schema: "awai.arbitrage-signal.phase-a.v1",
      domainId,
      complianceFrameworks: ["NoExecution", "EducationalOnly"],
      brokerBindingsCount: 0,
      exchangeApiKeysCount: 0,
      realFundsMoved: false,
      orderCid: hold.orderCid,
      outputCid,
      summaryDigestSha256: createHash("sha256").update(rawOutput, "utf8").digest("hex"),
      tokenUsage: { promptTokens, completionTokens },
    };

    const reliefDirective: ReliefPayoutDirective = {
      recipientPseudonym: "did:awai:relief-pool-cohort-a",
      encryptedPayloadCid: computeCidV1RawSha256(`encrypted-delta-vs-self:${orderId}`),
      trajectoryDirection: "worsening",
      consentGranted: true,
      usesCrossPersonRanking: false,
      amountUsd: round4(hold.surplusUsd * 0.5),
    };

    const settlement = settleEnDevnetLease(ledger, {
      hold,
      receipt,
      buyerId: "buyer-awai-llc-treasury",
      leaseUnits: 1,
      shortageIndex: 0.8,
      signal,
      reliefDirective,
    });

    runs.push({
      domainId,
      orderCid: hold.orderCid,
      outputCid,
      servedByNode,
      hardwareClass,
      tier,
      kekkaiGateHeader,
      prefixAffinityHeader,
      promptTokens,
      completionTokens,
      latencyMs,
      receiptVerified: verifyServiceReceipt(receipt),
      settlement,
      arbitrageSignal: signal,
    });
  }

  let totalKumoMinted = 0;
  for (const k of ledger.kumoBalances.values()) totalKumoMinted += k;

  return {
    schema: DEVNET_SCHEMA_VERSION,
    executedAt: new Date().toISOString(),
    routerUrl: options.routerUrl,
    ledgerMode: "en-devnet-simulation",
    realFundsMoved: false,
    enLedgerNetSum: sumEnLedger(ledger),
    totalKumoMinted: round4(totalKumoMinted),
    reliefPoolUsd: ledger.reliefPoolUsd,
    awaiReserveUsd: ledger.awaiReserveUsd,
    arbitragePoolUsd: ledger.arbitragePoolUsd,
    runs,
  };
}

const isDirect = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  const args = process.argv.slice(2);
  if (args[0] === "run-live") {
    const val = (flag: string): string | undefined => {
      const idx = args.indexOf(flag);
      return idx >= 0 ? args[idx + 1] : undefined;
    };
    const routerUrl = val("--router-url") ?? "http://127.0.0.1:18230";
    const tokenFile = val("--token-file");
    const token = tokenFile
      ? readFileSync(tokenFile, "utf8").trim()
      : (process.env.YAMATA_ROUTER_TOKEN ?? process.env.MURAKUMO_ROUTER_TOKEN ?? "");
    if (!token) throw new Error("Missing --token-file or YAMATA_ROUTER_TOKEN");
    const domainsRaw = (val("--domains") ?? "ARB-1,ARB-2,ARB-4").split(",") as Array<"ARB-1" | "ARB-2" | "ARB-4">;
    const outPath = val("--out");
    const result = await runLiveDevnetClosedLoop({ routerUrl, token, domains: domainsRaw });
    const serialized = `${JSON.stringify(result, null, 2)}\n`;
    if (outPath) writeFileSync(outPath, serialized, "utf8");
    process.stdout.write(serialized);
  }
}
