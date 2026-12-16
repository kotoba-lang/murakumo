import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import {
  DEVICE_USAGE_SCHEMA,
  mapUsageSnapshotToOsdkTelemetryParams,
  syncFleetNodeTelemetryOsdk,
  USAGE_REPORT_SCHEMA,
  verifySignedUsageReport,
  type DeviceUsageSnapshot,
  type SignedUsageReport,
  type TelemetrySyncAuditEntry,
} from "./telemetry-sync.mts";

function generateUsageReporterKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const spkiDer = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const publicKeyB64Url = spkiDer.subarray(spkiDer.length - 32).toString("base64url");
  return { privateKey, publicKeyB64Url };
}

function signTestUsageReport(
  privateKey: ReturnType<typeof generateKeyPairSync>["privateKey"],
  publicKeyB64Url: string,
  snapshot: DeviceUsageSnapshot,
): SignedUsageReport {
  const payload = JSON.stringify(snapshot);
  const message = Buffer.from(`${USAGE_REPORT_SCHEMA}\n${payload}`, "utf8");
  const signature = sign(null, message, privateKey).toString("base64url");
  return {
    schema: USAGE_REPORT_SCHEMA,
    payload,
    key: publicKeyB64Url,
    signature,
  };
}

const FIXED_NOW_MS = Date.parse("2026-12-16T07:10:00.000Z");
const TEST_ONTOLOGY_RID = "ri.ontology.main.ontology.awai-murakumo";
const TEST_OSDK_ENDPOINT = "http://127.0.0.1:19878";

function make7735hsAwaiOsSnapshot(overrides?: Partial<DeviceUsageSnapshot>): DeviceUsageSnapshot {
  return {
    schema: DEVICE_USAGE_SCHEMA,
    device: "7735hs-mq-220",
    kind: "7735hs-awai-os",
    "model-name": "AMD Ryzen 7 7735HS with Radeon Graphics",
    "observed-at-ms": FIXED_NOW_MS - 4_000,
    ram: { total: 32 * 1024 ** 3, used: 11 * 1024 ** 3 },
    "cpu-percent": 18,
    "gpu-percent": 42,
    disk: { free: 11.5 * 1024 ** 3, total: 16 * 1024 ** 3 },
    engine: "serving",
    loaded: {
      model: "qwen3-8b-q4_k_m",
      context: 32768,
      state: "idle",
      "since-ms": FIXED_NOW_MS - 3_600_000,
    },
    vulkan: {
      "render-node": true,
      driver: "/vendor/lib64/hw/vulkan.radeon.so",
      ready: true,
    },
    ...overrides,
  };
}

test("C2 telemetry sync: verifies Ed25519 usage-reporter report and runs strict VALIDATE_ONLY -> VALIDATE_AND_EXECUTE OSDK flow", async () => {
  const kp = generateUsageReporterKey();
  const snap = make7735hsAwaiOsSnapshot();
  const signed = signTestUsageReport(kp.privateKey, kp.publicKeyB64Url, snap);

  const calls: Array<{ url: string; body: Record<string, unknown>; authHeader: string | null }> = [];
  const audits: TelemetrySyncAuditEntry[] = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    const headers = init?.headers as Record<string, string> | undefined;
    calls.push({ url, body, authHeader: headers?.authorization ?? null });

    const mode = (body.options as { mode?: string } | undefined)?.mode;
    if (mode === "VALIDATE_ONLY") {
      return new Response(JSON.stringify({ validation: { result: "VALID" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        edits: { type: "edits", modifiedObjects: [{ primaryKey: "7735hs-mq-220" }] },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  // 1. VALIDATE_ONLY mode: exactly 1 call, zero execute mutation
  const dryRun = await syncFleetNodeTelemetryOsdk(
    signed,
    {
      gatewayBinding: "MURAKUMO_MINI_FLEET",
      transportKind: "kekkai-noise-ik",
      phiIsolationVerified: true,
    },
    {
      mode: "VALIDATE_ONLY",
      osdkEndpoint: TEST_OSDK_ENDPOINT,
      ontologyRid: TEST_ONTOLOGY_RID,
      authToken: "ephemeral-test-token-never-logged",
      expectedPublicKeyB64Url: kp.publicKeyB64Url,
      now: () => FIXED_NOW_MS,
      fetchImpl: mockFetch,
      onAudit: (entry) => audits.push(entry),
    },
  );

  assert.equal(calls.length, 1);
  assert.equal((calls[0]!.body.options as { mode: string }).mode, "VALIDATE_ONLY");
  assert.equal(dryRun.execution, null);
  assert.equal(dryRun.validation.result, "VALID");
  assert.equal(dryRun.parameters.objectToModifyParameter, "7735hs-mq-220");
  assert.equal(dryRun.parameters.hardwareClass, "pc-7735hs-awai-os");
  assert.equal(dryRun.parameters.osFamily, "awai-os");
  assert.equal(dryRun.parameters.gpuBackend, "vulkan");
  assert.equal(dryRun.parameters.vulkanVerified, true);
  assert.equal(dryRun.parameters.phiIsolationVerified, true);
  assert.equal(dryRun.parameters.readinessStatus, "live");
  assert.equal(dryRun.parameters.servedModelsJson, '["qwen3-8b-q4_k_m"]');
  assert.equal(dryRun.parameters.ramGib, 32);
  assert.equal(dryRun.parameters.userdataFreeGib, 11.5);
  assert.equal(dryRun.degradedReasons.length, 0);
  assert.equal(JSON.stringify(dryRun).includes("ephemeral-test-token"), false);
  assert.equal(JSON.stringify(audits).includes("ephemeral-test-token"), false);

  // 2. VALIDATE_AND_EXECUTE mode: strictly 2 calls in order VALIDATE_ONLY -> VALIDATE_AND_EXECUTE
  calls.length = 0;
  audits.length = 0;

  const execRes = await syncFleetNodeTelemetryOsdk(
    signed,
    {
      gatewayBinding: "MURAKUMO_MINI_FLEET",
      transportKind: "kekkai-noise-ik",
      phiIsolationVerified: true,
    },
    {
      mode: "VALIDATE_AND_EXECUTE",
      osdkEndpoint: TEST_OSDK_ENDPOINT,
      ontologyRid: TEST_ONTOLOGY_RID,
      expectedPublicKeyB64Url: kp.publicKeyB64Url,
      now: () => FIXED_NOW_MS,
      fetchImpl: mockFetch,
      onAudit: (entry) => audits.push(entry),
    },
  );

  assert.equal(calls.length, 2);
  assert.equal((calls[0]!.body.options as { mode: string }).mode, "VALIDATE_ONLY");
  assert.equal((calls[1]!.body.options as { mode: string }).mode, "VALIDATE_AND_EXECUTE");
  assert.equal(execRes.execution?.executed, true);
  assert.deepEqual(
    audits.map((a) => a.phase),
    ["validate", "execute"],
  );
});

test("C2 telemetry sync: aborts VALIDATE_AND_EXECUTE with zero mutation when VALIDATE_ONLY returns INVALID", async () => {
  const kp = generateUsageReporterKey();
  const signed = signTestUsageReport(kp.privateKey, kp.publicKeyB64Url, make7735hsAwaiOsSnapshot());
  const seenModes: string[] = [];

  const mockFetch: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { options?: { mode?: string } };
    seenModes.push(body.options?.mode ?? "unknown");
    return new Response(JSON.stringify({ validation: { result: "INVALID" } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  await assert.rejects(
    () =>
      syncFleetNodeTelemetryOsdk(
        signed,
        { gatewayBinding: "MURAKUMO_MINI_FLEET", phiIsolationVerified: true },
        {
          mode: "VALIDATE_AND_EXECUTE",
          osdkEndpoint: TEST_OSDK_ENDPOINT,
          ontologyRid: TEST_ONTOLOGY_RID,
          expectedPublicKeyB64Url: kp.publicKeyB64Url,
          now: () => FIXED_NOW_MS,
          fetchImpl: mockFetch,
        },
      ),
    /OSDK_VALIDATION_REJECTED/,
  );

  assert.deepEqual(seenModes, ["VALIDATE_ONLY"]);
});

test("C2 telemetry sync: maps Mac mini M4 Splash nodes and degrades 7735HS pre-relocate storage shortfall", () => {
  const macSnap: DeviceUsageSnapshot = {
    schema: DEVICE_USAGE_SCHEMA,
    device: "dan",
    kind: "mac",
    "model-name": "Mac16,10",
    "observed-at-ms": FIXED_NOW_MS,
    ram: { total: 16 * 1024 ** 3, used: 9 * 1024 ** 3 },
    "cpu-percent": 12,
    "gpu-percent": 31,
    disk: { free: 180 * 1024 ** 3, total: 256 * 1024 ** 3 },
    engine: "serving",
    loaded: {
      model: "qwen4-35b-a3b",
      context: 65536,
      state: "idle",
      "since-ms": FIXED_NOW_MS - 10_000,
    },
  };
  const macMapped = mapUsageSnapshotToOsdkTelemetryParams(macSnap, {
    gatewayBinding: "MURAKUMO_MINI_FLEET",
  });
  assert.equal(macMapped.parameters.hardwareClass, "mac-mini-m4");
  assert.equal(macMapped.parameters.osFamily, "macos");
  assert.equal(macMapped.parameters.gpuBackend, "metal");
  assert.equal(macMapped.parameters.engineKind, "splash");
  assert.equal(macMapped.parameters.readinessStatus, "live");
  assert.equal(macMapped.degradedReasons.length, 0);

  // Pre-relocate 7735HS (11.5 GiB free) attempting 24 GiB qwen4-35b-a3b -> degraded (or throws if strict)
  const smallDiskSnap = make7735hsAwaiOsSnapshot({
    loaded: {
      model: "qwen4-35b-a3b",
      context: 32768,
      state: "idle",
      "since-ms": FIXED_NOW_MS - 10_000,
    },
  });
  const degraded = mapUsageSnapshotToOsdkTelemetryParams(smallDiskSnap, {
    gatewayBinding: "MURAKUMO_MINI_FLEET",
    phiIsolationVerified: true,
  });
  assert.equal(degraded.parameters.readinessStatus, "degraded");
  assert.match(degraded.degradedReasons.join(","), /insufficient_userdata_storage/);

  assert.throws(
    () =>
      mapUsageSnapshotToOsdkTelemetryParams(smallDiskSnap, {
        gatewayBinding: "MURAKUMO_MINI_FLEET",
        phiIsolationVerified: true,
        strictLiveAdmission: true,
      }),
    /MURAKUMO_INSUFFICIENT_USERDATA_STORAGE/,
  );
});

test("Negative controls: fail-closed on PHI isolation missing, tampered signature, untrusted key, stale report, secrets, and non-loopback OSDK URL", async () => {
  const kp = generateUsageReporterKey();
  const otherKp = generateUsageReporterKey();
  const snap = make7735hsAwaiOsSnapshot();
  const signed = signTestUsageReport(kp.privateKey, kp.publicKeyB64Url, snap);

  // 1. Missing PHI isolation on pc-7735hs-awai-os
  assert.throws(
    () =>
      mapUsageSnapshotToOsdkTelemetryParams(snap, {
        gatewayBinding: "MURAKUMO_MINI_FLEET",
        phiIsolationVerified: false,
      }),
    /MURAKUMO_PHI_ISOLATION_REQUIRED/,
  );

  // 2. Tampered payload fails Ed25519 verification
  assert.throws(
    () =>
      verifySignedUsageReport(
        { ...signed, payload: signed.payload.replace("qwen3-8b-q4_k_m", "forged-model") },
        { nowMs: FIXED_NOW_MS },
      ),
    /USAGE_REPORT_SIGNATURE_MISMATCH/,
  );

  // 3. Untrusted public key fails pinned key check
  assert.throws(
    () =>
      verifySignedUsageReport(signed, {
        expectedPublicKeyB64Url: otherKp.publicKeyB64Url,
        nowMs: FIXED_NOW_MS,
      }),
    /USAGE_REPORT_UNTRUSTED_KEY/,
  );

  // 4. Stale report fails freshness gate
  assert.throws(
    () =>
      verifySignedUsageReport(signed, {
        nowMs: FIXED_NOW_MS + 300_000,
        maxReportAgeMs: 60_000,
      }),
    /USAGE_SNAPSHOT_STALE/,
  );

  // 5. Embedded secret key inside signed payload fails ADR-0093 guard
  const secretPayload = JSON.stringify({ ...snap, privateKey: "should-never-exist" });
  const secretSig = sign(
    null,
    Buffer.from(`${USAGE_REPORT_SCHEMA}\n${secretPayload}`, "utf8"),
    kp.privateKey,
  ).toString("base64url");
  assert.throws(
    () =>
      verifySignedUsageReport(
        { schema: USAGE_REPORT_SCHEMA, payload: secretPayload, key: kp.publicKeyB64Url, signature: secretSig },
        { nowMs: FIXED_NOW_MS },
      ),
    /ADR0093_FORBIDDEN_SECRET_FIELD/,
  );

  // 6. Non-loopback OSDK endpoint refused before network access
  await assert.rejects(
    () =>
      syncFleetNodeTelemetryOsdk(
        signed,
        { gatewayBinding: "MURAKUMO_MINI_FLEET", phiIsolationVerified: true },
        {
          mode: "VALIDATE_ONLY",
          osdkEndpoint: "https://remote.example.com",
          ontologyRid: TEST_ONTOLOGY_RID,
          now: () => FIXED_NOW_MS,
        },
      ),
    /OSDK_NON_LOOPBACK_REFUSED/,
  );
});
