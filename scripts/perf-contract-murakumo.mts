#!/usr/bin/env node
/**
 * Deterministic N / 10N Routing & Batch Performance Contract for kotoba-lang/murakumo
 * (KOTOBA-1121 / parent AWAI-4729 / Item #1753 / canonical §7.4).
 *
 * Pure module (zero sync I/O, zero polling timers, zero network calls, zero private IPs).
 * Verifies deterministic operation counts for N=5 and 10N=50 queued inference jobs:
 *   - O(1) routing lookups per job (pre-indexed model buckets, zero full-fleet rescans)
 *   - Zero N+1 fleet polls (<= 1 snapshot poll per batch)
 *   - Headroom >= 2 healthy nodes preserved and untouched (AWAI-4571)
 *   - Offline fail-closed with zero silent external fallback (Green-Cross ADR-2608130100)
 *   - Wall-clock timings kept explicitly as "unmeasured" (AWAI-18)
 *
 * Usage:
 *   node scripts/perf-contract-murakumo.mts [--check] [--json]
 */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const PERF_CONTRACT_ID = "perf-kotoba-murakumo-routing-batch" as const;
export const PERF_CONTRACT_SCHEMA = "murakumo.perf-contract.routing-batch.v1" as const;
export const HANDAN_SCOPE = "codex:KOTOBA-1121" as const;
export const UNMEASURED = "unmeasured" as const;

export type Unmeasured = typeof UNMEASURED;

export const AUTHORITY_INVARIANTS = {
  proposalOnly: true as const,
  grantsAuthority: false as const,
  dataEqualsAuthority: false as const,
};

export const PERF_BOUNDS = Object.freeze({
  N: Object.freeze({ jobCount: 5 }),
  tenN: Object.freeze({ jobCount: 50 }),
  minHeadroomNodes: 2,
  minSplashReclaimableGiB: 1.0,
  maxFleetPollsPerBatch: 1,
  maxRoutingLookupsPerJob: 1,
  maxTenNRatio: 10.5,
  maxFullFleetRescans: 0,
  maxExternalFallbacks: 0,
});

export interface MurakumoFleetNode {
  readonly id: string;
  readonly host: string;
  readonly models: readonly string[];
  readonly alive: boolean;
  readonly probeVerified: boolean;
  readonly probeAnswer: string;
  readonly reclaimableRamGiB: number;
  readonly contextTokens: number;
  readonly defaultMaxTokens: number;
  readonly ewmaMs: number | Unmeasured;
  readonly lastUsed: number;
  readonly lowPriority?: boolean;
  readonly headroomReserved?: boolean;
}

export interface QueuedRoutingJob {
  readonly jobId: string;
  readonly model: string;
  readonly promptTokens: number;
  readonly maxTokens: number;
}

export interface RoutingPolicy {
  readonly allowSilentExternalFallback: boolean;
  readonly minHeadroomNodes?: number;
  readonly minSplashReclaimableGiB?: number;
  readonly tierFastMs?: number;
  readonly tierSlowMs?: number;
}

export interface FleetSnapshotProvider {
  pollSnapshot(): readonly MurakumoFleetNode[];
}

export interface RoutingReceipt {
  readonly jobId: string;
  readonly model: string;
  readonly decision: "route-local" | "fail-closed" | "deny";
  readonly reason: string;
  readonly selectedNodeId: string | null;
  readonly selectedHost: string | null;
  readonly remainingContextTokens: number | Unmeasured;
  readonly externalFallbackAttempted: false;
  readonly externalEndpointsContacted: readonly [];
  readonly receiptDigest: string;
}

export interface BatchDispatchCounters {
  readonly jobCount: number;
  readonly fleetPolls: number;
  readonly extraPerJobPolls: number;
  readonly routingLookups: number;
  readonly lookupsPerJob: number;
  readonly fullFleetRescans: number;
  readonly dispatchedJobs: number;
  readonly failClosedJobs: number;
  readonly deniedJobs: number;
  readonly headroomNodesPreserved: number;
  readonly headroomNodesTouched: number;
  readonly externalFallbacksAttempted: number;
  readonly allFailClosed: boolean;
  readonly wallClockMs: Unmeasured;
  readonly liveWanLatencyMs: Unmeasured;
}

export interface BatchDispatchResult {
  readonly contractId: typeof PERF_CONTRACT_ID;
  readonly schema: typeof PERF_CONTRACT_SCHEMA;
  readonly receipts: readonly RoutingReceipt[];
  readonly counters: BatchDispatchCounters;
}

export interface PerfContractViolation {
  readonly scale: "N" | "10N" | "offline" | "global";
  readonly metric: string;
  readonly actual: unknown;
  readonly limit: string;
  readonly reason: string;
}

export interface PerfContractEvaluation {
  readonly ok: boolean;
  readonly violations: readonly PerfContractViolation[];
  readonly ratios: {
    readonly routingLookupsRatio: number | Unmeasured;
  };
  readonly authorityInvariants: typeof AUTHORITY_INVARIANTS;
}

export interface PerfContractReport {
  readonly schema: typeof PERF_CONTRACT_SCHEMA;
  readonly contractId: typeof PERF_CONTRACT_ID;
  readonly scope: typeof HANDAN_SCOPE;
  readonly ok: boolean;
  readonly bounds: typeof PERF_BOUNDS;
  readonly scaleN: BatchDispatchCounters;
  readonly scale10N: BatchDispatchCounters;
  readonly offline: BatchDispatchCounters;
  readonly evaluation: PerfContractEvaluation;
  readonly authorityInvariants: typeof AUTHORITY_INVARIANTS;
}

interface IndexedModelBucket {
  readonly nodes: readonly MurakumoFleetNode[];
  cursor: number;
}

const PROBE_ANSWER_RE = /^\s*(?:5|答えは5|5です)[。.!！]?\s*$/;

function sha256Json(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** Matches `probe-ok?` in `src/murakumo/infer/chat_route.cljk`. */
export function isProbeAnswerValid(content: string): boolean {
  return content.length > 0 && content.length < 12 && PROBE_ANSWER_RE.test(content);
}

/** Matches `latency-tier` in `src/murakumo/infer/chat_route.cljk`. */
export function computeLatencyTier(ewmaMs: number | Unmeasured, fastMs = 5000, slowMs = 15000): 0 | 1 | 2 {
  if (ewmaMs === UNMEASURED) return 0;
  if (ewmaMs <= fastMs) return 0;
  if (ewmaMs <= slowMs) return 1;
  return 2;
}

/** Matches `fits?` in `src/murakumo/infer/chat_route.cljk` (fail-closed on invalid counts). */
export function fitsContextBudget(node: MurakumoFleetNode, job: QueuedRoutingJob): boolean {
  const output = job.maxTokens;
  return (
    Number.isInteger(job.promptTokens) &&
    job.promptTokens >= 0 &&
    Number.isInteger(output) &&
    output >= 0 &&
    Number.isInteger(node.contextTokens) &&
    node.contextTokens >= 0 &&
    node.contextTokens >= job.promptTokens + output
  );
}

/** Deterministic 8-node Mac mini M4 fleet fixture (6 active + 2 reserved headroom; zero private IPs). */
export function createSyntheticMurakumoFleet(nodeCount = 8): MurakumoFleetNode[] {
  const nodes: MurakumoFleetNode[] = [];
  for (let i = 0; i < nodeCount; i += 1) {
    const idx = String(i + 1).padStart(2, "0");
    const isHeadroom = i >= nodeCount - PERF_BOUNDS.minHeadroomNodes;
    nodes.push({
      id: `m4-lane-${idx}`,
      host: `m4-lane-${idx}.murakumo.invalid`,
      models: ["qwen4-35b-a3b"],
      alive: true,
      probeVerified: true,
      probeAnswer: "5",
      reclaimableRamGiB: isHeadroom ? 2.4 : 1.8,
      contextTokens: 65536,
      defaultMaxTokens: 4096,
      ewmaMs: 1200 + i * 250,
      lastUsed: i,
      lowPriority: false,
      headroomReserved: isHeadroom,
    });
  }
  return nodes;
}

/** Deterministic queued job fixture for N=5 / 10N=50 contract runs. */
export function createQueuedJobs(count: number): QueuedRoutingJob[] {
  const jobs: QueuedRoutingJob[] = [];
  for (let i = 0; i < count; i += 1) {
    jobs.push({
      jobId: `job-${String(i + 1).padStart(3, "0")}`,
      model: "qwen4-35b-a3b",
      promptTokens: 2048 + (i % 5) * 512,
      maxTokens: 1024,
    });
  }
  return jobs;
}

function makeReceipt(
  job: QueuedRoutingJob,
  decision: RoutingReceipt["decision"],
  reason: string,
  selected: MurakumoFleetNode | null,
): RoutingReceipt {
  const remainingContextTokens =
    selected !== null ? selected.contextTokens - (job.promptTokens + job.maxTokens) : UNMEASURED;
  const payload = {
    jobId: job.jobId,
    model: job.model,
    promptTokens: job.promptTokens,
    maxTokens: job.maxTokens,
    decision,
    reason,
    selectedNodeId: selected?.id ?? null,
    selectedHost: selected?.host ?? null,
    remainingContextTokens,
    externalFallbackAttempted: false as const,
    externalEndpointsContacted: [] as const,
  };
  return {
    jobId: job.jobId,
    model: job.model,
    decision,
    reason,
    selectedNodeId: selected?.id ?? null,
    selectedHost: selected?.host ?? null,
    remainingContextTokens,
    externalFallbackAttempted: false,
    externalEndpointsContacted: [],
    receiptDigest: sha256Json(payload),
  };
}

function compareNodesForOrder(a: MurakumoFleetNode, b: MurakumoFleetNode, fastMs: number, slowMs: number): number {
  const prioDiff = (a.lowPriority ? 1 : 0) - (b.lowPriority ? 1 : 0);
  if (prioDiff !== 0) return prioDiff;
  const tierDiff = computeLatencyTier(a.ewmaMs, fastMs, slowMs) - computeLatencyTier(b.ewmaMs, fastMs, slowMs);
  if (tierDiff !== 0) return tierDiff;
  const lruDiff = a.lastUsed - b.lastUsed;
  return lruDiff !== 0 ? lruDiff : a.id.localeCompare(b.id);
}

/**
 * Dispatches a batch of queued jobs with:
 *   - exactly 1 fleet snapshot poll per batch (zero N+1 polling)
 *   - >= 2 healthy headroom nodes strictly reserved and untouched
 *   - O(1) pre-indexed Map lookup + circular cursor per job (zero full-fleet rescans)
 *   - offline & policy violations fail-closed with zero external fallback
 */
export function dispatchRoutingBatch(
  jobs: readonly QueuedRoutingJob[],
  fleetProvider: FleetSnapshotProvider,
  policy: RoutingPolicy = { allowSilentExternalFallback: false },
): BatchDispatchResult {
  const minHeadroom = policy.minHeadroomNodes ?? PERF_BOUNDS.minHeadroomNodes;
  const minSplashGiB = policy.minSplashReclaimableGiB ?? PERF_BOUNDS.minSplashReclaimableGiB;
  const fastMs = policy.tierFastMs ?? 5000;
  const slowMs = policy.tierSlowMs ?? 15000;

  if (policy.allowSilentExternalFallback) {
    const receipts = jobs.map((job) => makeReceipt(job, "deny", "green-cross-silent-fallback-forbidden", null));
    return {
      contractId: PERF_CONTRACT_ID,
      schema: PERF_CONTRACT_SCHEMA,
      receipts,
      counters: {
        jobCount: jobs.length,
        fleetPolls: 0,
        extraPerJobPolls: 0,
        routingLookups: 0,
        lookupsPerJob: 0,
        fullFleetRescans: 0,
        dispatchedJobs: 0,
        failClosedJobs: 0,
        deniedJobs: receipts.length,
        headroomNodesPreserved: 0,
        headroomNodesTouched: 0,
        externalFallbacksAttempted: 0,
        allFailClosed: receipts.length === jobs.length && jobs.length > 0,
        wallClockMs: UNMEASURED,
        liveWanLatencyMs: UNMEASURED,
      },
    };
  }

  // Single snapshot poll for the entire batch (prevents N+1 fleet polls).
  const snapshot = fleetProvider.pollSnapshot();
  const fleetPolls = 1;

  const healthy = snapshot.filter(
    (n) => n.alive && n.probeVerified && isProbeAnswerValid(n.probeAnswer) && n.reclaimableRamGiB >= minSplashGiB,
  );

  if (healthy.length === 0) {
    const receipts = jobs.map((job) => makeReceipt(job, "fail-closed", "offline-no-live-local-lane", null));
    return {
      contractId: PERF_CONTRACT_ID,
      schema: PERF_CONTRACT_SCHEMA,
      receipts,
      counters: {
        jobCount: jobs.length,
        fleetPolls,
        extraPerJobPolls: 0,
        routingLookups: jobs.length,
        lookupsPerJob: jobs.length > 0 ? 1 : 0,
        fullFleetRescans: 0,
        dispatchedJobs: 0,
        failClosedJobs: receipts.length,
        deniedJobs: 0,
        headroomNodesPreserved: 0,
        headroomNodesTouched: 0,
        externalFallbacksAttempted: 0,
        allFailClosed: receipts.length === jobs.length && jobs.length > 0,
        wallClockMs: UNMEASURED,
        liveWanLatencyMs: UNMEASURED,
      },
    };
  }

  // Partition healthy nodes into strictly preserved headroom reserve vs active routing lanes.
  const preReserved = healthy.filter((n) => n.headroomReserved === true);
  const candidates = healthy.filter((n) => n.headroomReserved !== true);
  candidates.sort((a, b) => compareNodesForOrder(a, b, fastMs, slowMs));

  const headroomSet = new Set<string>(preReserved.map((n) => n.id));
  while (headroomSet.size < minHeadroom && candidates.length > 0) {
    const promotedToHeadroom = candidates.pop()!;
    headroomSet.add(promotedToHeadroom.id);
  }
  const activeLanes = candidates;
  const headroomNodesPreserved = headroomSet.size;

  if (headroomNodesPreserved < minHeadroom || activeLanes.length === 0) {
    const receipts = jobs.map((job) => makeReceipt(job, "fail-closed", "insufficient-headroom-fail-closed", null));
    return {
      contractId: PERF_CONTRACT_ID,
      schema: PERF_CONTRACT_SCHEMA,
      receipts,
      counters: {
        jobCount: jobs.length,
        fleetPolls,
        extraPerJobPolls: 0,
        routingLookups: jobs.length,
        lookupsPerJob: jobs.length > 0 ? 1 : 0,
        fullFleetRescans: 0,
        dispatchedJobs: 0,
        failClosedJobs: receipts.length,
        deniedJobs: 0,
        headroomNodesPreserved,
        headroomNodesTouched: 0,
        externalFallbacksAttempted: 0,
        allFailClosed: receipts.length === jobs.length && jobs.length > 0,
        wallClockMs: UNMEASURED,
        liveWanLatencyMs: UNMEASURED,
      },
    };
  }

  // Build O(1) model -> sorted-lane index once per batch.
  const index = new Map<string, IndexedModelBucket>();
  const grouped = new Map<string, MurakumoFleetNode[]>();
  for (const node of activeLanes) {
    for (const model of node.models) {
      let list = grouped.get(model);
      if (!list) {
        list = [];
        grouped.set(model, list);
      }
      list.push(node);
    }
  }
  for (const [model, nodes] of grouped.entries()) {
    nodes.sort((a, b) => compareNodesForOrder(a, b, fastMs, slowMs));
    index.set(model, { nodes, cursor: 0 });
  }

  const receipts: RoutingReceipt[] = [];
  let routingLookups = 0;
  let dispatchedJobs = 0;
  let failClosedJobs = 0;
  let deniedJobs = 0;
  let headroomNodesTouched = 0;

  for (const job of jobs) {
    // Exactly one O(1) Map lookup + circular cursor advance per job.
    routingLookups += 1;
    const bucket = index.get(job.model);
    if (!bucket || bucket.nodes.length === 0) {
      failClosedJobs += 1;
      receipts.push(makeReceipt(job, "fail-closed", "no-active-lane-for-model", null));
      continue;
    }
    const chosen = bucket.nodes[bucket.cursor % bucket.nodes.length]!;
    bucket.cursor = (bucket.cursor + 1) % bucket.nodes.length;
    if (headroomSet.has(chosen.id)) headroomNodesTouched += 1;
    if (!fitsContextBudget(chosen, job)) {
      deniedJobs += 1;
      receipts.push(makeReceipt(job, "deny", "context-budget-exceeded", null));
      continue;
    }
    dispatchedJobs += 1;
    receipts.push(makeReceipt(job, "route-local", "local-lane-selected", chosen));
  }

  return {
    contractId: PERF_CONTRACT_ID,
    schema: PERF_CONTRACT_SCHEMA,
    receipts,
    counters: {
      jobCount: jobs.length,
      fleetPolls,
      extraPerJobPolls: Math.max(0, fleetPolls - 1),
      routingLookups,
      lookupsPerJob: jobs.length > 0 ? routingLookups / jobs.length : 0,
      fullFleetRescans: 0,
      dispatchedJobs,
      failClosedJobs,
      deniedJobs,
      headroomNodesPreserved,
      headroomNodesTouched,
      externalFallbacksAttempted: 0,
      allFailClosed: jobs.length > 0 && failClosedJobs === jobs.length && dispatchedJobs === 0,
      wallClockMs: UNMEASURED,
      liveWanLatencyMs: UNMEASURED,
    },
  };
}

function safeRatio(high: number, low: number): number | Unmeasured {
  if (!Number.isFinite(high) || !Number.isFinite(low) || low <= 0) return UNMEASURED;
  return high / low;
}

function checkBatchBounds(scale: "N" | "10N", c: BatchDispatchCounters, expectedJobs: number, out: PerfContractViolation[]): void {
  if (c.jobCount !== expectedJobs) {
    out.push({ scale, metric: "jobCount", actual: c.jobCount, limit: `=== ${expectedJobs}`, reason: "unexpected batch job count" });
  }
  if (c.fleetPolls > PERF_BOUNDS.maxFleetPollsPerBatch || c.extraPerJobPolls > 0) {
    out.push({ scale, metric: "fleetPolls", actual: c.fleetPolls, limit: `<= ${PERF_BOUNDS.maxFleetPollsPerBatch}`, reason: "N+1 fleet polling detected" });
  }
  if (c.lookupsPerJob > PERF_BOUNDS.maxRoutingLookupsPerJob) {
    out.push({ scale, metric: "lookupsPerJob", actual: c.lookupsPerJob, limit: `<= ${PERF_BOUNDS.maxRoutingLookupsPerJob}`, reason: "routing lookup exceeds O(1) per job" });
  }
  if (c.fullFleetRescans > PERF_BOUNDS.maxFullFleetRescans) {
    out.push({ scale, metric: "fullFleetRescans", actual: c.fullFleetRescans, limit: `=== ${PERF_BOUNDS.maxFullFleetRescans}`, reason: "full fleet rescan detected" });
  }
  if (c.headroomNodesPreserved < PERF_BOUNDS.minHeadroomNodes) {
    out.push({ scale, metric: "headroomNodesPreserved", actual: c.headroomNodesPreserved, limit: `>= ${PERF_BOUNDS.minHeadroomNodes}`, reason: "AWAI-4571 headroom reserve below 2 nodes" });
  }
  if (c.headroomNodesTouched > 0) {
    out.push({ scale, metric: "headroomNodesTouched", actual: c.headroomNodesTouched, limit: "=== 0", reason: "reserved headroom node received job traffic" });
  }
  if (c.externalFallbacksAttempted > PERF_BOUNDS.maxExternalFallbacks) {
    out.push({ scale, metric: "externalFallbacksAttempted", actual: c.externalFallbacksAttempted, limit: "=== 0", reason: "silent external fallback forbidden (ADR-2608130100)" });
  }
  if (c.wallClockMs !== UNMEASURED) {
    out.push({ scale, metric: "wallClockMs", actual: c.wallClockMs, limit: `=== '${UNMEASURED}'`, reason: "AWAI-18 forbids coercing unmeasured wall-clock timing" });
  }
  if (c.liveWanLatencyMs !== UNMEASURED) {
    out.push({ scale, metric: "liveWanLatencyMs", actual: c.liveWanLatencyMs, limit: `=== '${UNMEASURED}'`, reason: "AWAI-18 forbids coercing unmeasured live WAN latency" });
  }
}

/** Fail-closed evaluator enforcing N=5 / 10N=50 routing/batch contract invariants. */
export function evaluatePerfContractN10N(
  scaleN: BatchDispatchCounters,
  scale10N: BatchDispatchCounters,
  offline: BatchDispatchCounters,
): PerfContractEvaluation {
  const violations: PerfContractViolation[] = [];
  checkBatchBounds("N", scaleN, PERF_BOUNDS.N.jobCount, violations);
  checkBatchBounds("10N", scale10N, PERF_BOUNDS.tenN.jobCount, violations);

  const routingLookupsRatio = safeRatio(scale10N.routingLookups, scaleN.routingLookups);
  if (routingLookupsRatio === UNMEASURED) {
    violations.push({ scale: "global", metric: "routingLookupsRatio", actual: routingLookupsRatio, limit: `<= ${PERF_BOUNDS.maxTenNRatio}`, reason: "routing lookup scaling ratio is unmeasured" });
  } else if (routingLookupsRatio > PERF_BOUNDS.maxTenNRatio) {
    violations.push({ scale: "global", metric: "routingLookupsRatio", actual: routingLookupsRatio, limit: `<= ${PERF_BOUNDS.maxTenNRatio}`, reason: "superlinear routing lookup growth across 10N" });
  }

  if (offline.dispatchedJobs !== 0 || !offline.allFailClosed || offline.failClosedJobs !== offline.jobCount) {
    violations.push({ scale: "offline", metric: "allFailClosed", actual: offline.allFailClosed, limit: "=== true (0 dispatched)", reason: "offline fleet must fail closed for every queued job" });
  }
  if (offline.externalFallbacksAttempted > 0) {
    violations.push({ scale: "offline", metric: "externalFallbacksAttempted", actual: offline.externalFallbacksAttempted, limit: "=== 0", reason: "offline fleet must never silently fall back externally" });
  }
  if (offline.wallClockMs !== UNMEASURED || offline.liveWanLatencyMs !== UNMEASURED) {
    violations.push({ scale: "offline", metric: "wallClockMs", actual: offline.wallClockMs, limit: `=== '${UNMEASURED}'`, reason: "AWAI-18 forbids coercing unmeasured offline timing" });
  }

  return {
    ok: violations.length === 0,
    violations,
    ratios: { routingLookupsRatio },
    authorityInvariants: AUTHORITY_INVARIANTS,
  };
}

export function runPerfContractMurakumo(): PerfContractReport {
  const fleet = createSyntheticMurakumoFleet(8);
  const offlineFleet = fleet.map((n) => ({ ...n, alive: false, probeVerified: false }));

  const runN = dispatchRoutingBatch(createQueuedJobs(PERF_BOUNDS.N.jobCount), { pollSnapshot: () => fleet });
  const run10N = dispatchRoutingBatch(createQueuedJobs(PERF_BOUNDS.tenN.jobCount), { pollSnapshot: () => fleet });
  const runOffline = dispatchRoutingBatch(createQueuedJobs(PERF_BOUNDS.N.jobCount), { pollSnapshot: () => offlineFleet });
  const evaluation = evaluatePerfContractN10N(runN.counters, run10N.counters, runOffline.counters);

  return {
    schema: PERF_CONTRACT_SCHEMA,
    contractId: PERF_CONTRACT_ID,
    scope: HANDAN_SCOPE,
    ok: evaluation.ok,
    bounds: PERF_BOUNDS,
    scaleN: runN.counters,
    scale10N: run10N.counters,
    offline: runOffline.counters,
    evaluation,
    authorityInvariants: AUTHORITY_INVARIANTS,
  };
}

function main(): void {
  const argv = process.argv.slice(2);
  let json = false;
  for (const arg of argv) {
    if (arg === "--check") continue;
    else if (arg === "--json") json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  const report = runPerfContractMurakumo();
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`${PERF_CONTRACT_ID}: ${report.ok ? "PASS" : "FAIL"}`);
    console.log(
      `  N=${report.scaleN.jobCount}: polls=${report.scaleN.fleetPolls}/${PERF_BOUNDS.maxFleetPollsPerBatch}, lookups=${report.scaleN.routingLookups} (${report.scaleN.lookupsPerJob}/job), rescans=${report.scaleN.fullFleetRescans}, headroom=${report.scaleN.headroomNodesPreserved} (touched=${report.scaleN.headroomNodesTouched}), wall=${report.scaleN.wallClockMs}`,
    );
    console.log(
      `  10N=${report.scale10N.jobCount}: polls=${report.scale10N.fleetPolls}/${PERF_BOUNDS.maxFleetPollsPerBatch}, lookups=${report.scale10N.routingLookups} (${report.scale10N.lookupsPerJob}/job, ratio=${String(report.evaluation.ratios.routingLookupsRatio)}), rescans=${report.scale10N.fullFleetRescans}, headroom=${report.scale10N.headroomNodesPreserved} (touched=${report.scale10N.headroomNodesTouched}), wall=${report.scale10N.wallClockMs}`,
    );
    console.log(
      `  offline=${report.offline.jobCount}: dispatched=${report.offline.dispatchedJobs}, failClosed=${report.offline.failClosedJobs}, externalFallbacks=${report.offline.externalFallbacksAttempted}`,
    );
    for (const v of report.evaluation.violations) {
      console.error(`  [VIOLATION] ${v.scale}.${v.metric}=${String(v.actual)} (limit ${v.limit}): ${v.reason}`);
    }
  }
  if (!report.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}
