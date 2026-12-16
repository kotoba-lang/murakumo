/**
 * Plain TypeScript shapes of the ObjectTypes declared in `ontology.mts`.
 *
 * `data.mts` instantiates them and `functions.mts` reads them, so rendering
 * needs no npm dependency. `osdk.test.mts` checks them against `schema.mts`.
 */

/** observed = read in a repo, a doc or a live process; hypothesis = inferred or estimated, not read. */
export type EvidenceStatus = "observed" | "hypothesis";

export type EvidenceKind =
  | "live-probe" // read from a running process or endpoint
  | "repo-history" // a file, commit, PR or ADR in an owned repository
  | "primary-doc" // a project's own published docs, pinned to a release
  | "inference"; // reasoning from the above, not read anywhere

export interface TargetPositioning {
  positioningId: string;
  name: string;
  statement: string;
  /** The product the "ollama-like" requirements are read against. */
  referenceProduct: string;
  referenceVersion: string;
  ownerDirectiveRef: string;
  decidedAt: string;
  /** Where the fleet / router / control-plane layer goes; recorded explicitly. */
  fleetPlacement: string;
  fleetPlacementStatus: "proposed" | "accepted";
}

export type RequirementArea =
  | "role"
  | "api"
  | "model-mgmt"
  | "language"
  | "toolchain"
  | "hw-target"
  | "wasm-target"
  | "ops"
  | "packaging";

export interface PositioningRequirement {
  requirementId: string;
  positioningId: string;
  area: RequirementArea;
  title: string;
  ideal: string;
  /** A check someone can run and get yes/no from. */
  acceptanceCriterion: string;
  weight: number;
  /** A critical requirement that is not met caps the fit score (see functions.mts). */
  critical: boolean;
  /** ReferenceFeature ids this requirement is read against ([] when Ollama has no counterpart). */
  referenceFeatureIds: string[];
}

export interface ReferenceFeature {
  featureId: string;
  product: string;
  name: string;
  behavior: string;
  docRef: string;
  observedAt: string;
  status: EvidenceStatus;
}

export interface CurrentStateFact {
  factId: string;
  subject: string;
  observedValue: string;
  status: EvidenceStatus;
  evidenceKind: EvidenceKind;
  evidenceRef: string;
  observedAt: string;
}

export type GapStatus = "met" | "partial" | "missing" | "conflicting";

export interface GapAssessment {
  assessmentId: string;
  requirementId: string;
  status: GapStatus;
  /** met 0, partial 0.5, missing 1, conflicting 1 (GAP_SCORE in functions.mts; the test checks it). */
  gapScore: number;
  /** Whether the status itself rests on observed facts or on a hypothesis. */
  evidenceStatus: EvidenceStatus;
  factIds: string[];
  /** MigrationStep ids that must land before this requirement can be met. */
  blockingStepIds: string[];
  note: string;
}

export type AmuSupport = "shipped" | "partial" | "proposed" | "none";
export type EngineSupport = "serving" | "experimental" | "none";
export type DeviceVerification = "verified" | "historical" | "not-verified" | "no-owned-device";

export interface ExecutionTarget {
  targetId: string;
  kind: "hw" | "wasm";
  name: string;
  isa: string;
  gpuApi: string;
  amuSupport: AmuSupport;
  amuEvidenceRef: string;
  engineSupport: EngineSupport;
  engineEvidenceRef: string;
  ownedDeviceVerification: DeviceVerification;
  ownedDevice: string;
  /** Does Ollama run here? (reference column, from its docs) */
  ollamaSupport: "yes" | "no";
  requirementId: string;
  status: EvidenceStatus;
  observedAt: string;
}

export type Disposition = "keep" | "move" | "retire";

/** The three products the owner split Murakumo into on 2026-12-16. */
export type ProductId = "kusanagi" | "murakumo" | "yamata";

export interface Product {
  productId: ProductId;
  name: string;
  /** The sword or serpent the name comes from, in kanji and reading. */
  namesake: string;
  namingOrigin: string;
  role: string;
  /** Canonical repositories, org/repo. */
  repos: string[];
  /** Public surfaces (hosts, binaries) the product owns. */
  surfaces: string[];
  ownerDirectiveRef: string;
  decidedAt: string;
  status: "accepted";
}

export interface Component {
  componentId: string;
  /** The product this component belongs to after the split. */
  productId: ProductId;
  name: string;
  repoPath: string;
  languageRuntime: string;
  disposition: Disposition;
  destination: string;
  reason: string;
  migrationStepId: string;
}

export interface MigrationStep {
  stepId: string;
  ordinal: number;
  title: string;
  repo: string;
  dependsOn: string[];
  /** Estimate, never measured: always a hypothesis. */
  effortDays: number;
  effortStatus: EvidenceStatus;
  status: "done" | "in-progress" | "not-started";
  requiresOwner: boolean;
  acceptance: string;
}

export type Reversibility = "reversible" | "reversible-with-cost" | "irreversible";
export type RepoPlanAction = "decide" | "create-repo" | "move-with-history" | "pointer" | "register-ci" | "readme" | "retarget-refs" | "verify-live" | "tracking";

/** One step of the repository split, with how to undo it. */
export interface RepoPlanStep {
  planStepId: string;
  ordinal: number;
  title: string;
  repo: string;
  action: RepoPlanAction;
  dependsOn: string[];
  reversibility: Reversibility;
  /** How to undo the step; "none" only when irreversible. */
  rollback: string;
  /** What must hold before the step may run (for example: another worker's PR merged). */
  gate: string;
  requiresOwner: boolean;
  status: "done" | "in-progress" | "gated" | "not-started";
  evidenceRef: string;
}

/** A placement or naming choice in the split, with the evidence it rests on. */
export interface RepoDecision {
  decisionId: string;
  subject: string;
  chosen: string;
  alternatives: string[];
  evidence: string[];
  reason: string;
  evidenceStatus: EvidenceStatus;
  status: "accepted" | "proposed";
  decidedAt: string;
}

export interface PositioningData {
  asOf: string;
  positioning: TargetPositioning[];
  requirements: PositioningRequirement[];
  referenceFeatures: ReferenceFeature[];
  facts: CurrentStateFact[];
  assessments: GapAssessment[];
  targets: ExecutionTarget[];
  components: Component[];
  steps: MigrationStep[];
  products: Product[];
  repoPlan: RepoPlanStep[];
  repoDecisions: RepoDecision[];
}
