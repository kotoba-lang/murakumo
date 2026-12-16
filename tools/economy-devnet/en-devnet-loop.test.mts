import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import {
  assertNoExecutionArbitrageSignal,
  authorizeX402DevnetHold,
  computeCidV1RawSha256,
  createEnDevnetLedger,
  detectEquivocation,
  runLiveDevnetClosedLoop,
  settleEnDevnetLease,
  signServiceReceipt,
  sumEnLedger,
  validateReliefPayout,
} from "./en-devnet-loop.mts";

test("Happy path: full en-devnet closed loop for ARB-1, ARB-2, ARB-4 maintains net-zero EN, 10% KUMO take rate, and real CIDv1", async () => {
  const srv = createServer((req, res) => {
    void (async () => {
      assert.equal(req.headers["x-murakumo-tier"], "agent-batch");
      assert.match(String(req.headers["x-yamata-prefix-key"]), /^en-devnet-/);
      for await (const _chunk of req) {
        // drain
      }
      res.writeHead(200, {
        "content-type": "application/json",
        "x-murakumo-node": "7735hs-mq-220",
        "x-murakumo-hardware-class": "pc-7735hs-awai-os",
        "x-murakumo-tier": "agent-batch",
        "x-murakumo-kekkai-gate": "authorized",
        "x-yamata-prefix-affinity": "miss",
      });
      res.end(
        JSON.stringify({
          model: "qwen3-8b-q4_k_m",
          usage: { prompt_tokens: 42, completion_tokens: 24 },
          choices: [{ message: { role: "assistant", content: "Deterministic NoExecution signal." } }],
        }),
      );
    })();
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const port = (srv.address() as AddressInfo).port;

  try {
    const out = await runLiveDevnetClosedLoop({
      routerUrl: `http://127.0.0.1:${port}`,
      token: "mock-devnet-token",
      domains: ["ARB-1", "ARB-2", "ARB-4"],
    });

    assert.equal(out.ledgerMode, "en-devnet-simulation");
    assert.equal(out.realFundsMoved, false);
    assert.equal(out.enLedgerNetSum, 0);
    assert.equal(out.runs.length, 3);
    assert.ok(out.totalKumoMinted > 0);
    assert.ok(out.reliefPoolUsd > 0);

    for (const run of out.runs) {
      assert.equal(run.servedByNode, "7735hs-mq-220");
      assert.equal(run.kekkaiGateHeader, "authorized");
      assert.equal(run.receiptVerified, true);
      assert.match(run.orderCid, /^bafkrei/);
      assert.match(run.outputCid, /^bafkrei/);
      assert.equal(run.settlement.enLedgerNetSum, 0);
      assert.equal(
        run.settlement.enDeltaKumoStakers10Pct,
        Math.round(-run.settlement.enDeltaBuyer * 0.1 * 10_000) / 10_000,
      );
    }
  } finally {
    await new Promise<void>((resolve, reject) => srv.close((e) => (e ? reject(e) : resolve())));
  }
});

test("Negative control 1 (ADR 0033 G1 & ADR 0053 O2): rejects duplicate x402 txHash and price below 2x cost floor", () => {
  const ledger = createEnDevnetLedger();
  const baseOrder = {
    orderId: "ord-1",
    domainId: "ARB-1" as const,
    buyerId: "buyer-1",
    model: "qwen3-8b-q4_k_m",
    prompt: "p",
    txHash: "0xabcdef1234567890abcdef1234567890",
    grossPaidUsd: 0.04,
    infraCostUsd: 0.015,
    leaseUnits: 1,
    leasePriceEn: 20,
    shortageIndex: 0.5,
    x402Network: "en-devnet" as const,
  };
  authorizeX402DevnetHold(ledger, baseOrder);
  assert.throws(() => authorizeX402DevnetHold(ledger, baseOrder), /DUPLICATE_X402_TX/);

  assert.throws(
    () =>
      authorizeX402DevnetHold(ledger, {
        ...baseOrder,
        orderId: "ord-2",
        txHash: "0x11111111111111111111111111111111",
        grossPaidUsd: 0.02, // < 2 * 0.015 = 0.03
      }),
    /PROFIT_FLOOR_VIOLATION/,
  );
});

test("Negative control 2 (ADR 0033 G3): refuses execution or broker keys inside arbitrage signals", () => {
  assert.throws(
    () =>
      assertNoExecutionArbitrageSignal({
        schema: "awai.arbitrage-signal.phase-a.v1",
        domainId: "ARB-4",
        complianceFrameworks: ["AutoExecute", "EducationalOnly"],
        brokerBindingsCount: 0,
        exchangeApiKeysCount: 0,
        realFundsMoved: false,
        orderCid: "bafkreiaaa",
        outputCid: "bafkreibbb",
        summaryDigestSha256: "deadbeef",
        tokenUsage: { promptTokens: 1, completionTokens: 1 },
      }),
    /ARBITRAGE_EXECUTION_FORBIDDEN/,
  );

  assert.throws(
    () =>
      assertNoExecutionArbitrageSignal({
        schema: "awai.arbitrage-signal.phase-a.v1",
        domainId: "ARB-4",
        complianceFrameworks: ["NoExecution", "EducationalOnly"],
        brokerBindingsCount: 1,
        exchangeApiKeysCount: 0,
        realFundsMoved: false,
        orderCid: "bafkreiaaa",
        outputCid: "bafkreibbb",
        summaryDigestSha256: "deadbeef",
        tokenUsage: { promptTokens: 1, completionTokens: 1 },
      }),
    /BROKER_OR_EXCHANGE_KEY_FORBIDDEN/,
  );
});

test("Negative control 3 (ADR 0033 G4 & WP §3): refuses cross-person ranking (G8) and unconsented relief payouts", () => {
  assert.throws(
    () =>
      validateReliefPayout({
        recipientPseudonym: "did:awai:u1",
        encryptedPayloadCid: computeCidV1RawSha256("traj"),
        trajectoryDirection: "worsening",
        consentGranted: true,
        usesCrossPersonRanking: true,
        amountUsd: 1.0,
      }),
    /WELLBECOMING_G8_VIOLATION/,
  );
  assert.throws(
    () =>
      validateReliefPayout({
        recipientPseudonym: "did:awai:u1",
        encryptedPayloadCid: computeCidV1RawSha256("traj"),
        trajectoryDirection: "worsening",
        consentGranted: false,
        usesCrossPersonRanking: false,
        amountUsd: 1.0,
      }),
    /RELIEF_CONSENT_REQUIRED/,
  );
});

test("Negative control 4 (ADR 0037 O4 & ADR 0031 D13): detects double-sign equivocation, protects Metal/Vulkan output drift, and mints 0 KUMO when shortage=0", () => {
  const ledger = createEnDevnetLedger();
  const orderCid = computeCidV1RawSha256("ord-equiv-test");
  const kpRaw = generateKeyPairSync("ed25519");
  const kp = {
    publicSpkiB64: (kpRaw.publicKey.export({ type: "spki", format: "der" }) as Buffer).toString("base64"),
    privateKeyPem: kpRaw.privateKey.export({ type: "pkcs8", format: "pem" }),
  };

  const r1 = signServiceReceipt(
    {
      orderCid,
      domainId: "ARB-1",
      providerId: "7735hs-mq-220",
      hardwareClass: "pc-7735hs-awai-os",
      tier: "agent-batch",
      model: "qwen3-8b-q4_k_m",
      modelDigest: "sha256:abc",
      outputCid: computeCidV1RawSha256("out-vulkan"),
      promptTokens: 10,
      completionTokens: 20,
      settledLeaseEn: 10,
      kekkaiAuthorized: true,
    },
    kp,
  );
  // Different provider (Mac mini Metal) producing slightly different outputCid is PROTECTED (no slash)
  const metalReceipt = signServiceReceipt({
    orderCid,
    domainId: "ARB-1",
    providerId: "dan",
    hardwareClass: "mac-mini-m4",
    tier: "interactive",
    model: "qwen3-8b-q4_k_m",
    modelDigest: "sha256:abc",
    outputCid: computeCidV1RawSha256("out-metal-drift"),
    promptTokens: 10,
    completionTokens: 21,
    settledLeaseEn: 10,
    kekkaiAuthorized: true,
  });
  const driftVerdict = detectEquivocation([r1], metalReceipt);
  assert.equal(driftVerdict.slashEligible, false);
  assert.match(driftVerdict.reason, /NON_DETERMINISTIC_OUTPUT_DRIFT_PROTECTED/);

  // Same provider signing conflicting settledLeaseEn IS slashable equivocation
  const conflicting = signServiceReceipt({ ...r1, settledLeaseEn: 99 }, kp);
  const slashVerdict = detectEquivocation([r1], conflicting);
  assert.equal(slashVerdict.slashEligible, true);
  assert.equal(slashVerdict.reason, "EQUIVOCATION_DOUBLE_SIGN");

  // shortageIndex = 0 mints 0 KUMO while keeping 10% EN lease fee + net-zero EN sum
  const hold = authorizeX402DevnetHold(ledger, {
    orderId: "ord-zero-shortage",
    domainId: "ARB-2",
    buyerId: "buyer-1",
    model: "qwen3-8b-q4_k_m",
    prompt: "p",
    txHash: "0x99999999999999999999999999999999",
    grossPaidUsd: 0.05,
    infraCostUsd: 0.02,
    leaseUnits: 1,
    leasePriceEn: 30,
    shortageIndex: 0,
    x402Network: "en-devnet",
  });
  const sReceipt = signServiceReceipt({ ...r1, orderCid: hold.orderCid, settledLeaseEn: 30 }, kp);
  const settlement = settleEnDevnetLease(ledger, {
    hold,
    receipt: sReceipt,
    buyerId: "buyer-1",
    leaseUnits: 1,
    shortageIndex: 0,
    signal: {
      schema: "awai.arbitrage-signal.phase-a.v1",
      domainId: "ARB-2",
      complianceFrameworks: ["NoExecution", "EducationalOnly"],
      brokerBindingsCount: 0,
      exchangeApiKeysCount: 0,
      realFundsMoved: false,
      orderCid: hold.orderCid,
      outputCid: sReceipt.outputCid,
      summaryDigestSha256: "abc",
      tokenUsage: { promptTokens: 10, completionTokens: 20 },
    },
  });
  assert.equal(settlement.kumoMinted, 0);
  assert.equal(settlement.enDeltaKumoStakers10Pct, 3);
  assert.equal(sumEnLedger(ledger), 0);
});
