/**
 * Property schema of every ObjectType, with no npm dependency.
 *
 * `ontology.mts` turns this into @osdk/maker `defineObject` calls; `osdk.test.mts`
 * checks every object in `data.mts` against it and the Kotoba OaC companion's
 * required properties against it, so the three cannot drift apart unnoticed.
 */

export type PropertyKind = "string" | "integer" | "double" | "boolean" | "timestamp";

export interface PropertySpec {
  type: PropertyKind;
  array?: boolean;
  nullable?: boolean;
}

export interface ObjectSpec {
  apiName: string;
  displayName: string;
  pluralDisplayName: string;
  description: string;
  primaryKey: string;
  title: string;
  properties: Record<string, PropertySpec>;
  /** Key of PositioningData holding this type's objects. */
  collection: string;
}

const s = (): PropertySpec => ({ type: "string" });
const sa = (): PropertySpec => ({ type: "string", array: true });
const i = (): PropertySpec => ({ type: "integer" });
const d = (): PropertySpec => ({ type: "double" });
const b = (): PropertySpec => ({ type: "boolean" });
const t = (): PropertySpec => ({ type: "timestamp" });

export const OBJECT_SPECS: ObjectSpec[] = [
  {
    apiName: "TargetPositioning",
    collection: "positioning",
    displayName: "Target Positioning",
    pluralDisplayName: "Target Positionings",
    description:
      "The owner's ideal for what kusanagi (the engine split out of Murakumo) is: role, reference product, language, toolchain, execution targets, and where the fleet layer goes.",
    primaryKey: "positioningId",
    title: "name",
    properties: {
      positioningId: s(),
      name: s(),
      statement: s(),
      referenceProduct: s(),
      referenceVersion: s(),
      ownerDirectiveRef: s(),
      decidedAt: t(),
      fleetPlacement: s(),
      fleetPlacementStatus: s(),
    },
  },
  {
    apiName: "PositioningRequirement",
    collection: "requirements",
    displayName: "Positioning Requirement",
    pluralDisplayName: "Positioning Requirements",
    description:
      "One checkable part of the target positioning: area, ideal statement, acceptance criterion, weight, and whether it is critical.",
    primaryKey: "requirementId",
    title: "title",
    properties: {
      requirementId: s(),
      positioningId: s(),
      area: s(),
      title: s(),
      ideal: s(),
      acceptanceCriterion: s(),
      weight: d(),
      critical: b(),
      referenceFeatureIds: sa(),
    },
  },
  {
    apiName: "ReferenceFeature",
    collection: "referenceFeatures",
    displayName: "Reference Feature",
    pluralDisplayName: "Reference Features",
    description: "A feature of the reference product (Ollama), read from its public docs pinned to a release.",
    primaryKey: "featureId",
    title: "name",
    properties: { featureId: s(), product: s(), name: s(), behavior: s(), docRef: s(), observedAt: t(), status: s() },
  },
  {
    apiName: "CurrentStateFact",
    collection: "facts",
    displayName: "Current State Fact",
    pluralDisplayName: "Current State Facts",
    description: "A statement about kusanagi, Murakumo or Amu today, with its evidence reference, observedAt and observed|hypothesis status.",
    primaryKey: "factId",
    title: "subject",
    properties: { factId: s(), subject: s(), observedValue: s(), status: s(), evidenceKind: s(), evidenceRef: s(), observedAt: t() },
  },
  {
    apiName: "GapAssessment",
    collection: "assessments",
    displayName: "Gap Assessment",
    pluralDisplayName: "Gap Assessments",
    description:
      "Requirement -> met|partial|missing|conflicting, its gap score, the facts it rests on, and the migration steps blocking it.",
    primaryKey: "assessmentId",
    title: "assessmentId",
    properties: {
      assessmentId: s(),
      requirementId: s(),
      status: s(),
      gapScore: d(),
      evidenceStatus: s(),
      factIds: sa(),
      blockingStepIds: sa(),
      note: s(),
    },
  },
  {
    apiName: "ExecutionTarget",
    collection: "targets",
    displayName: "Execution Target",
    pluralDisplayName: "Execution Targets",
    description:
      "A hardware or Wasm target: what Amu supports there, what the kusanagi engine runs there, and whether an owned device verified it.",
    primaryKey: "targetId",
    title: "name",
    properties: {
      targetId: s(),
      kind: s(),
      name: s(),
      isa: s(),
      gpuApi: s(),
      amuSupport: s(),
      amuEvidenceRef: s(),
      engineSupport: s(),
      engineEvidenceRef: s(),
      ownedDeviceVerification: s(),
      ownedDevice: s(),
      ollamaSupport: s(),
      requirementId: s(),
      status: s(),
      observedAt: t(),
    },
  },
  {
    apiName: "Component",
    collection: "components",
    displayName: "Component",
    pluralDisplayName: "Components",
    description: "A current part of Murakumo, the product it belongs to after the split (kusanagi, murakumo, yamata), and what happens to it: keep, move (where) or retire.",
    primaryKey: "componentId",
    title: "name",
    properties: {
      componentId: s(),
      productId: s(),
      name: s(),
      repoPath: s(),
      languageRuntime: s(),
      disposition: s(),
      destination: s(),
      reason: s(),
      migrationStepId: s(),
    },
  },
  {
    apiName: "MigrationStep",
    collection: "steps",
    displayName: "Migration Step",
    pluralDisplayName: "Migration Steps",
    description: "An ordered step from the current state to the target, with its dependencies, repository, estimate and owner gate.",
    primaryKey: "stepId",
    title: "title",
    properties: {
      stepId: s(),
      ordinal: i(),
      title: s(),
      repo: s(),
      dependsOn: sa(),
      effortDays: d(),
      effortStatus: s(),
      status: s(),
      requiresOwner: b(),
      acceptance: s(),
    },
  },
  {
    apiName: "Product",
    collection: "products",
    displayName: "Product",
    pluralDisplayName: "Products",
    description:
      "One of the three products Murakumo was split into on 2026-12-16: kusanagi (the engine), murakumo (the network), yamata (the router), with the naming origin and canonical repositories.",
    primaryKey: "productId",
    title: "name",
    properties: {
      productId: s(),
      name: s(),
      namesake: s(),
      namingOrigin: s(),
      role: s(),
      repos: sa(),
      surfaces: sa(),
      ownerDirectiveRef: s(),
      decidedAt: t(),
      status: s(),
    },
  },
  {
    apiName: "RepoPlanStep",
    collection: "repoPlan",
    displayName: "Repo Plan Step",
    pluralDisplayName: "Repo Plan Steps",
    description: "An ordered step of the repository split, with its gate, its reversibility and how to roll it back.",
    primaryKey: "planStepId",
    title: "title",
    properties: {
      planStepId: s(),
      ordinal: i(),
      title: s(),
      repo: s(),
      action: s(),
      dependsOn: sa(),
      reversibility: s(),
      rollback: s(),
      gate: s(),
      requiresOwner: b(),
      status: s(),
      evidenceRef: s(),
    },
  },
  {
    apiName: "RepoDecision",
    collection: "repoDecisions",
    displayName: "Repo Decision",
    pluralDisplayName: "Repo Decisions",
    description: "A placement or naming choice made for the split, the alternatives, and the evidence it rests on.",
    primaryKey: "decisionId",
    title: "subject",
    properties: {
      decisionId: s(),
      subject: s(),
      chosen: s(),
      alternatives: sa(),
      evidence: sa(),
      reason: s(),
      evidenceStatus: s(),
      status: s(),
      decidedAt: t(),
    },
  },
];

/** Foreign keys: [linkName, fromObject, property, toObject]. Checked by the test, declared as links in ontology.mts. */
export const LINK_SPECS: [string, string, string, string][] = [
  ["requirementPositioning", "PositioningRequirement", "positioningId", "TargetPositioning"],
  ["assessmentRequirement", "GapAssessment", "requirementId", "PositioningRequirement"],
  ["targetRequirement", "ExecutionTarget", "requirementId", "PositioningRequirement"],
  ["componentStep", "Component", "migrationStepId", "MigrationStep"],
  ["componentProduct", "Component", "productId", "Product"],
];

/** Array-valued references: [fromObject, property, toObject]. Checked by the test. */
export const MULTI_REF_SPECS: [string, string, string][] = [
  ["PositioningRequirement", "referenceFeatureIds", "ReferenceFeature"],
  ["GapAssessment", "factIds", "CurrentStateFact"],
  ["GapAssessment", "blockingStepIds", "MigrationStep"],
  ["MigrationStep", "dependsOn", "MigrationStep"],
  ["RepoPlanStep", "dependsOn", "RepoPlanStep"],
];
