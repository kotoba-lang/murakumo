/**
 * Plain TypeScript shapes of the ObjectTypes declared in `ontology.mts`.
 *
 * `ontology.mts` is the Palantir OSDK (@osdk/maker) declaration; these types are
 * what `data.mts` instantiates and `functions.mts` reads, so rendering needs no
 * npm dependency. `osdk.test.mts` checks that the two stay in step.
 */

/** Every fact carries one of these. `resolved` = was a hypothesis, then confirmed. */
export type EvidenceStatus = "observed" | "hypothesis" | "refuted" | "resolved";

/** Where a fact comes from, strongest first. */
export type EvidenceKind =
  | "live-probe" // read from a running process or endpoint on 2026-12-16
  | "same-host-benchmark" // published benchmark with raw data and harness hashes
  | "repo-history" // git log / merged PR / ADR in an owned repository
  | "primary-doc" // the project's own README or docs, pinned to a release
  | "vendor-benchmark" // a speed number the project measured on its own hardware
  | "third-party" // someone else's write-up
  | "inference"; // reasoning from the above, not read anywhere

export type EngineLayer = "engine" | "router" | "fleet" | "combo";

export interface InferenceEngine {
  engineId: string;
  name: string;
  layer: EngineLayer;
  ownership: "owned" | "external";
  maintainer: string;
  repoUrl: string;
  license: string;
  hardwareBackends: string[];
  versionObserved: string;
  versionObservedAt: string;
  latestRelease: string;
  latestReleaseAt: string;
  /** ImplementationVariant ids this row is made of (Murakumo rows only). */
  variantIds: string[];
  identityStatus: EvidenceStatus;
  identityRef: string;
  summary: string;
}

export type DimensionKind = "capability" | "maturity";

export interface Dimension {
  dimensionId: string;
  kind: DimensionKind;
  name: string;
  /** What 0..5 means on this dimension, in one line. */
  rubric: string;
  weight: number;
}

export interface EngineAssessment {
  assessmentId: string;
  engineId: string;
  dimensionId: string;
  /** 0 absent · 1 planned/gap · 2 experimental · 3 supported with limits · 4 broad · 5 broad and measured here */
  score: number;
  status: EvidenceStatus;
  evidenceKind: EvidenceKind;
  evidenceRef: string;
  observedAt: string;
  note: string;
}

export type Comparability =
  | "same-host" // same machine, same weights, interleaved rounds
  | "fleet-live" // the live fleet under its own load
  | "vendor-reported" // the project's own hardware and choice of rivals
  | "third-party";

export interface BenchmarkRun {
  benchmarkId: string;
  engineId: string;
  model: string;
  hardware: string;
  decodeTokPerSec: number | null;
  prefillTokPerSec: number | null;
  ttftMs: number | null;
  concurrency: string;
  comparability: Comparability;
  reproductionStepsUrl: string;
  rawDataSha256: string | null;
  status: EvidenceStatus;
  observedAt: string;
  note: string;
}

export type VariantStatus = "active" | "superseded" | "archived" | "experimental";

export interface MurakumoGeneration {
  generationId: string;
  ordinal: number;
  name: string;
  startedAt: string;
  endedAt: string | null;
  status: VariantStatus;
  summary: string;
}

/** The product a variant belongs to after the 2026-12-16 split (kotoba-lang/murakumo osdk/positioning-gap Product). */
export type ProductId = "kusanagi" | "murakumo" | "yamata";

export interface ImplementationVariant {
  variantId: string;
  generationId: string;
  productId: ProductId;
  name: string;
  languageRuntime: string;
  /** `repo:path`, never a number. */
  repoPath: string;
  firstCommit: string;
  firstCommitAt: string;
  lastCommit: string;
  lastCommitAt: string;
  status: VariantStatus;
  /** Does this variant answer the live qwen4-35b-a3b fleet traffic today? */
  servesLiveFleet: boolean;
  servesLiveFleetStatus: EvidenceStatus;
  evidenceRef: string;
  observedAt: string;
}

export interface DesignDecision {
  /** `repo:path`, the ADR's own file; never renumbered. */
  decisionKey: string;
  title: string;
  decidedAt: string;
  status: "proposed" | "accepted" | "superseded";
  variantIds: string[];
}

export interface RefactorEvent {
  eventId: string;
  date: string;
  ref: string;
  fromVariantId: string | null;
  toVariantId: string;
  reason: string;
  status: EvidenceStatus;
}

export type FactCategory = "live" | "dead-code" | "duplicated" | "gap";

export interface CurrentStateFact {
  factId: string;
  category: FactCategory;
  subject: string;
  docsClaim: string;
  observedValue: string;
  status: EvidenceStatus;
  evidenceKind: EvidenceKind;
  evidenceRef: string;
  observedAt: string;
}

export interface OntologyData {
  asOf: string;
  engines: InferenceEngine[];
  dimensions: Dimension[];
  assessments: EngineAssessment[];
  benchmarks: BenchmarkRun[];
  generations: MurakumoGeneration[];
  variants: ImplementationVariant[];
  decisions: DesignDecision[];
  refactors: RefactorEvent[];
  facts: CurrentStateFact[];
}
