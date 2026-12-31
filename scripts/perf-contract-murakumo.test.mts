/**
 * Unit & contract tests for scripts/perf-contract-murakumo.mts
 * (KOTOBA-1121 / AWAI-4729 §7.4).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  AUTHORITY_INVARIANTS,
  PERF_BOUNDS,
  PERF_CONTRACT_ID,
  PERF_CONTRACT_SCHEMA,
  UNMEASURED,
  createQueuedJobs,
  createSyntheticMurakumoFleet,
  dispatchRoutingBatch,
  evaluatePerfContractN10N,
  isProbeAnswerValid,
  runPerfContractMurakumo,
  type BatchDispatchCounters,
} from "./perf-contract-murakumo.mts";

const here = dirname(fileURLToPath(import.meta.url));
const cliPath = join(here, "perf-contract-murakumo.mts");

describe("perf-kotoba-murakumo-routing-batch — N/10N deterministic contract", () => {
  it("passes CLI --check --json with O(1) lookups, 1 fleet poll, >=2 headroom, and unmeasured timing", () => {
    const proc = spawnSync(process.execPath, [cliPath, "--check", "--json"], { encoding: "utf8" });
    assert.equal(proc.status, 0, proc.stderr || proc.stdout);
    const report = JSON.parse(proc.stdout);
    assert.equal(report.contractId, PERF_CONTRACT_ID);
    assert.equal(report.schema, PERF_CONTRACT_SCHEMA);
    assert.equal(report.ok, true);
    assert.deepEqual(report.authorityInvariants, AUTHORITY_INVARIANTS);

    assert.equal(report.scaleN.jobCount, 5);
    assert.equal(report.scaleN.fleetPolls, 1);
    assert.equal(report.scaleN.routingLookups, 5);
    assert.equal(report.scaleN.lookupsPerJob, 1);
    assert.equal(report.scaleN.fullFleetRescans, 0);
    assert.equal(report.scaleN.headroomNodesPreserved, 2);
    assert.equal(report.scaleN.headroomNodesTouched, 0);
    assert.equal(report.scaleN.externalFallbacksAttempted, 0);
    assert.equal(report.scaleN.wallClockMs, UNMEASURED);
    assert.equal(report.scaleN.liveWanLatencyMs, UNMEASURED);

    assert.equal(report.scale10N.jobCount, 50);
    assert.equal(report.scale10N.fleetPolls, 1);
    assert.equal(report.scale10N.routingLookups, 50);
    assert.equal(report.scale10N.lookupsPerJob, 1);
    assert.equal(report.scale10N.fullFleetRescans, 0);
    assert.equal(report.scale10N.headroomNodesPreserved, 2);
    assert.equal(report.scale10N.headroomNodesTouched, 0);
    assert.equal(report.evaluation.ratios.routingLookupsRatio, 10);
    assert.ok(report.evaluation.ratios.routingLookupsRatio <= PERF_BOUNDS.maxTenNRatio);
  });

  it("produces identical SHA-256 receipts across repeated runs", () => {
    const fleet = createSyntheticMurakumoFleet(8);
    const jobs = createQueuedJobs(50);
    let polls1 = 0;
    let polls2 = 0;
    const run1 = dispatchRoutingBatch(jobs, { pollSnapshot: () => { polls1 += 1; return fleet; } });
    const run2 = dispatchRoutingBatch(jobs, { pollSnapshot: () => { polls2 += 1; return fleet; } });
    assert.equal(polls1, 1);
    assert.equal(polls2, 1);
    assert.deepEqual(run1.receipts, run2.receipts);
  });

  it("fails closed when offline or probe answers are invalid, with zero external fallback", () => {
    assert.equal(isProbeAnswerValid("5"), true);
    assert.equal(isProbeAnswerValid("答えは5"), true);
    assert.equal(isProbeAnswerValid("0"), false);
    assert.equal(isProbeAnswerValid(""), false);
    assert.equal(isProbeAnswerValid("this answer is way too long"), false);

    const fleet = createSyntheticMurakumoFleet(8).map((n, i) => ({
      ...n,
      alive: i % 2 === 0,
      probeAnswer: i % 2 === 0 ? "0" : "5",
    }));
    const res = dispatchRoutingBatch(createQueuedJobs(5), { pollSnapshot: () => fleet });
    assert.equal(res.counters.dispatchedJobs, 0);
    assert.equal(res.counters.failClosedJobs, 5);
    assert.equal(res.counters.allFailClosed, true);
    assert.equal(res.counters.externalFallbacksAttempted, 0);
    assert.ok(res.receipts.every((r) => r.decision === "fail-closed" && r.externalEndpointsContacted.length === 0));
  });

  it("denies silent external fallback under Green-Cross policy", () => {
    const fleet = createSyntheticMurakumoFleet(8);
    let polls = 0;
    const res = dispatchRoutingBatch(
      createQueuedJobs(5),
      { pollSnapshot: () => { polls += 1; return fleet; } },
      { allowSilentExternalFallback: true },
    );
    assert.equal(polls, 0);
    assert.equal(res.counters.deniedJobs, 5);
    assert.equal(res.counters.dispatchedJobs, 0);
    assert.equal(res.counters.externalFallbacksAttempted, 0);
    assert.ok(res.receipts.every((r) => r.decision === "deny" && r.reason === "green-cross-silent-fallback-forbidden"));
  });

  it("preserves >= 2 headroom nodes untouched and fails closed when healthy pool drops too low", () => {
    const fleet = createSyntheticMurakumoFleet(8);
    const reservedIds = new Set(fleet.filter((n) => n.headroomReserved).map((n) => n.id));
    assert.equal(reservedIds.size, 2);

    const fullRun = dispatchRoutingBatch(createQueuedJobs(50), { pollSnapshot: () => fleet });
    assert.equal(fullRun.counters.dispatchedJobs, 50);
    assert.equal(fullRun.counters.headroomNodesPreserved, 2);
    assert.equal(fullRun.counters.headroomNodesTouched, 0);
    assert.ok(fullRun.receipts.every((r) => r.selectedNodeId !== null && !reservedIds.has(r.selectedNodeId)));

    // Only 2 healthy nodes (both reserved for headroom) -> fail closed, never steal headroom.
    const lowFleet = fleet.map((n, i) => ({
      ...n,
      reclaimableRamGiB: i < 2 ? 1.8 : 0.4,
      headroomReserved: false,
    }));
    const lowRun = dispatchRoutingBatch(createQueuedJobs(5), { pollSnapshot: () => lowFleet });
    assert.equal(lowRun.counters.dispatchedJobs, 0);
    assert.equal(lowRun.counters.headroomNodesPreserved, 2);
    assert.equal(lowRun.counters.headroomNodesTouched, 0);
    assert.ok(lowRun.receipts.every((r) => r.reason === "insufficient-headroom-fail-closed"));
  });

  it("rejects N+1 polling, superlinear lookups, headroom breach, external fallback, and coerced timings", () => {
    const base = runPerfContractMurakumo();
    const okN = base.scaleN;
    const ok10N = base.scale10N;
    const okOff = base.offline;

    const nPlusOnePoll = evaluatePerfContractN10N(okN, { ...ok10N, fleetPolls: 50, extraPerJobPolls: 49 }, okOff);
    assert.equal(nPlusOnePoll.ok, false);
    assert.ok(nPlusOnePoll.violations.some((v) => v.metric === "fleetPolls"));

    const rescan = evaluatePerfContractN10N(
      okN,
      { ...ok10N, routingLookups: 400, lookupsPerJob: 8, fullFleetRescans: 50 },
      okOff,
    );
    assert.equal(rescan.ok, false);
    assert.ok(rescan.violations.some((v) => v.metric === "lookupsPerJob"));
    assert.ok(rescan.violations.some((v) => v.metric === "fullFleetRescans"));
    assert.ok(rescan.violations.some((v) => v.metric === "routingLookupsRatio"));

    const headroomBreach = evaluatePerfContractN10N(
      okN,
      { ...ok10N, headroomNodesPreserved: 1, headroomNodesTouched: 1 },
      okOff,
    );
    assert.equal(headroomBreach.ok, false);
    assert.ok(headroomBreach.violations.some((v) => v.metric === "headroomNodesPreserved"));
    assert.ok(headroomBreach.violations.some((v) => v.metric === "headroomNodesTouched"));

    const fallback = evaluatePerfContractN10N(okN, ok10N, { ...okOff, externalFallbacksAttempted: 1 });
    assert.equal(fallback.ok, false);
    assert.ok(fallback.violations.some((v) => v.scale === "offline" && v.metric === "externalFallbacksAttempted"));

    const coercedZero = { ...okN, wallClockMs: 0 } as unknown as BatchDispatchCounters;
    const coercedEval = evaluatePerfContractN10N(coercedZero, ok10N, okOff);
    assert.equal(coercedEval.ok, false);
    assert.ok(coercedEval.violations.some((v) => v.metric === "wallClockMs"));

    const coercedPass = { ...ok10N, liveWanLatencyMs: "pass" } as unknown as BatchDispatchCounters;
    const coercedPassEval = evaluatePerfContractN10N(okN, coercedPass, okOff);
    assert.equal(coercedPassEval.ok, false);
    assert.ok(coercedPassEval.violations.some((v) => v.metric === "liveWanLatencyMs"));
  });
});
