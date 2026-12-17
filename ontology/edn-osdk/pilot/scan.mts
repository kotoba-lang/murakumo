export type ScopeGroup = "cloud-itonami" | "kotoba-lang-network-awai" | "com-junkawasaki";
export interface ScannedArtifact {
  readonly artifactId: string;
  readonly repoId: string;
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly fileName: string;
  readonly artifactKind: string;
  readonly format: "edn" | "yaml" | "yml" | "json";
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly parseStatus: "ok" | "multi-form" | "parse-warning" | "parse-error" | "paired-non-edn" | "deferred-large";
  readonly parseMessage: string;
  readonly formCount: number;
  readonly topLevelKind: string;
  readonly namespacedMapCount: number;
  readonly taggedLiteralCount: number;
  readonly keyCount: number;
  readonly schemaFamily: string;
  readonly pairedFiles: readonly string[];
  readonly rolloutWaveId: string;
}

export interface ScannedRepository {
  readonly repoId: string;
  readonly orgId: string;
  readonly scopeGroup: ScopeGroup;
  readonly name: string;
  readonly canonicalPath: string;
  readonly mirrorPaths: readonly string[];
  readonly hasMirrors: boolean;
  readonly ednDataCount: number;
  readonly ednExcludedToolchainCount: number;
  readonly ednExcludedSensitiveCount: number;
  readonly pairedNonEdnCount: number;
  readonly totalEdnBytes: number;
  readonly pilotSelected: boolean;
  readonly migrationStatus: string;
  readonly rolloutWaveId: string;
  readonly ownerBot: string;
  readonly notes: string;
}

export interface RolloutWaveSummary {
  readonly waveId: string;
  readonly name: string;
  readonly scopeGroup: string;
  readonly orderIndex: number;
  readonly status: string;
  readonly repoCount: number;
  readonly artifactCount: number;
  readonly pilotRepoIds: readonly string[];
  readonly exitCriteria: string;
  readonly ownerBotsCsv: string;
}

export interface InventoryReport {
  readonly generatedAt: string;
  readonly workspaceRoot: string;
  readonly scanRoots: ReadonlyArray<{
    readonly scopeGroup: ScopeGroup;
    readonly orgId: string;
    readonly rootPath: string;
    readonly present: boolean;
    readonly repoDirsFound: number;
  }>;
  readonly exclusions: {
    readonly forbiddenMatchesSkipped: number;
    readonly sensitiveFilesSkipped: number;
    readonly toolchainEdnSkipped: number;
    readonly excludedDirPruned: number;
  };
  readonly totals: {
    readonly repositoryCount: number;
    readonly repositoriesWithEdnData: number;
    readonly pilotRepositoryCount: number;
    readonly ednDataArtifactCount: number;
    readonly pairedNonEdnArtifactCount: number;
    readonly parseOkCount: number;
    readonly multiFormCount: number;
    readonly parseErrorCount: number;
    readonly deferredLargeCount: number;
    readonly totalEdnBytes: number;
  };
  readonly waves: readonly RolloutWaveSummary[];
  readonly repositories: readonly ScannedRepository[];
  readonly artifacts: readonly ScannedArtifact[];
}
