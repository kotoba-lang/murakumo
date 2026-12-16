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

export interface Component {
  componentId: string;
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
}
