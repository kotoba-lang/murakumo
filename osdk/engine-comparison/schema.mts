/**
 * Property schema of every ObjectType, with no npm dependency.
 *
 * `ontology.mts` turns this into @osdk/maker `defineObject` calls; `osdk.test.mts`
 * checks every object in `data.mts` against it, so the OSDK declaration, the
 * Kotoba OaC companion and the data cannot drift apart unnoticed.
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
}

const s = (nullable = false): PropertySpec => ({ type: "string", nullable });
const sa = (): PropertySpec => ({ type: "string", array: true });
const i = (): PropertySpec => ({ type: "integer" });
const d = (nullable = false): PropertySpec => ({ type: "double", nullable });
const b = (): PropertySpec => ({ type: "boolean" });
const t = (nullable = false): PropertySpec => ({ type: "timestamp", nullable });

export const OBJECT_SPECS: ObjectSpec[] = [
  {
    apiName: "InferenceEngine",
    displayName: "Inference Engine",
    pluralDisplayName: "Inference Engines",
    description:
      "A row of the comparison: an engine, a router, a fleet, or a Murakumo + backend combination, with its layer made explicit so engines are not ranked against fleets by accident.",
    primaryKey: "engineId",
    title: "name",
    properties: {
      engineId: s(),
      name: s(),
      layer: s(),
      ownership: s(),
      maintainer: s(),
      repoUrl: s(),
      license: s(),
      hardwareBackends: sa(),
      versionObserved: s(),
      versionObservedAt: t(),
      latestRelease: s(),
      latestReleaseAt: t(),
      variantIds: sa(),
      identityStatus: s(),
      identityRef: s(),
      summary: s(),
    },
  },
  {
    apiName: "Dimension",
    displayName: "Comparison Dimension",
    pluralDisplayName: "Comparison Dimensions",
    description:
      "A CapabilityDimension (kind=capability) or MaturityDimension (kind=maturity) with a 0-5 rubric and a weight.",
    primaryKey: "dimensionId",
    title: "name",
    properties: { dimensionId: s(), kind: s(), name: s(), rubric: s(), weight: d() },
  },
  {
    apiName: "EngineAssessment",
    displayName: "Engine Assessment",
    pluralDisplayName: "Engine Assessments",
    description:
      "One engine x dimension cell: a 0-5 score, its evidence reference and kind, observedAt, and observed|hypothesis|refuted|resolved status.",
    primaryKey: "assessmentId",
    title: "assessmentId",
    properties: {
      assessmentId: s(),
      engineId: s(),
      dimensionId: s(),
      score: i(),
      status: s(),
      evidenceKind: s(),
      evidenceRef: s(),
      observedAt: t(),
      note: s(),
    },
  },
  {
    apiName: "BenchmarkRun",
    displayName: "Benchmark Run",
    pluralDisplayName: "Benchmark Runs",
    description:
      "A speed observation with model, hardware, concurrency, comparability class, reproduction steps and raw-data hash (AWAI-18). Only same-host runs may be read head to head.",
    primaryKey: "benchmarkId",
    title: "benchmarkId",
    properties: {
      benchmarkId: s(),
      engineId: s(),
      model: s(),
      hardware: s(),
      decodeTokPerSec: d(true),
      prefillTokPerSec: d(true),
      ttftMs: d(true),
      concurrency: s(),
      comparability: s(),
      reproductionStepsUrl: s(),
      rawDataSha256: s(true),
      status: s(),
      observedAt: t(),
      note: s(),
    },
  },
  {
    apiName: "MurakumoGeneration",
    displayName: "Murakumo Generation",
    pluralDisplayName: "Murakumo Generations",
    description: "A period of Murakumo's design in which one set of implementation variants was current.",
    primaryKey: "generationId",
    title: "name",
    properties: {
      generationId: s(),
      ordinal: i(),
      name: s(),
      startedAt: t(),
      endedAt: t(true),
      status: s(),
      summary: s(),
    },
  },
  {
    apiName: "ImplementationVariant",
    displayName: "Implementation Variant",
    pluralDisplayName: "Implementation Variants",
    description:
      "One implementation of a Murakumo part in one language/runtime at one repo:path, the product it belongs to after the split (kusanagi engine, murakumo network, yamata router), with first/last commit, status, and whether it serves the live fleet (observed, not claimed).",
    primaryKey: "variantId",
    title: "name",
    properties: {
      variantId: s(),
      generationId: s(),
      productId: s(),
      name: s(),
      languageRuntime: s(),
      repoPath: s(),
      firstCommit: s(),
      firstCommitAt: t(),
      lastCommit: s(),
      lastCommitAt: t(),
      status: s(),
      servesLiveFleet: b(),
      servesLiveFleetStatus: s(),
      evidenceRef: s(),
      observedAt: t(),
    },
  },
  {
    apiName: "DesignDecision",
    displayName: "Design Decision",
    pluralDisplayName: "Design Decisions",
    description: "An ADR keyed by repo:path (never renumbered), linked to the variants it shaped.",
    primaryKey: "decisionKey",
    title: "title",
    properties: { decisionKey: s(), title: s(), decidedAt: t(), status: s(), variantIds: sa() },
  },
  {
    apiName: "RefactorEvent",
    displayName: "Refactor Event",
    pluralDisplayName: "Refactor Events",
    description: "A dated move from one implementation variant to another, with the PR or commit and the reason.",
    primaryKey: "eventId",
    title: "eventId",
    properties: {
      eventId: s(),
      date: t(),
      ref: s(),
      fromVariantId: s(true),
      toVariantId: s(),
      reason: s(),
      status: s(),
    },
  },
  {
    apiName: "CurrentStateFact",
    displayName: "Current State Fact",
    pluralDisplayName: "Current State Facts",
    description:
      "A statement about Murakumo today (live, dead-code, duplicated, gap) setting what the docs claim beside what was observed.",
    primaryKey: "factId",
    title: "subject",
    properties: {
      factId: s(),
      category: s(),
      subject: s(),
      docsClaim: s(),
      observedValue: s(),
      status: s(),
      evidenceKind: s(),
      evidenceRef: s(),
      observedAt: t(),
    },
  },
];

/** Foreign keys: [fromObject, property, toObject]. Checked by the test, declared as links in ontology.mts. */
export const LINK_SPECS: [string, string, string, string][] = [
  ["assessmentEngine", "EngineAssessment", "engineId", "InferenceEngine"],
  ["assessmentDimension", "EngineAssessment", "dimensionId", "Dimension"],
  ["benchmarkEngine", "BenchmarkRun", "engineId", "InferenceEngine"],
  ["variantGeneration", "ImplementationVariant", "generationId", "MurakumoGeneration"],
  ["refactorTarget", "RefactorEvent", "toVariantId", "ImplementationVariant"],
];
