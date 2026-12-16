export const REPO_FULL_NAME = "kotoba-lang/murakumo" as const;
export const ONTOLOGY_RID = "ri.ontology.main.ontology.kotoba-lang-murakumo-v1" as const;
export const ONTOLOGY_NAMESPACE = "kotoba.lang.murakumofleetontology" as const;
export const ONTOLOGY_API_NAME = "kotobaLangMurakumo" as const;
export const ONTOLOGY_DISPLAY_NAME = "Murakumo Fleet Ontology" as const;
export const ONTOLOGY_SUMMARY = "Ontology for the Murakumo distributed inference network: fleet nodes, inference jobs, quorum attestation, relay ledger, and component authority epochs." as const;
export const INTERFACE_API_NAME = "gov.DomainGovernedArtifact" as const;
export const CROSS_ONTOLOGY_MODE = true as const;
export const ONTOLOGY_VERIFICATION_STATE = "confirmed" as const;
export const CANONICAL_PARENT_OBJECT = "oac.SekaiShushuDomain" as const;
export const CANONICAL_PARENT_INTERFACE = "gov.DomainGovernedArtifact" as const;
export const IMPORTED_ONTOLOGY_REFS = ["west-manifest.governance-core (gov.DomainGovernedArtifact, gov.RepositoryAnchor)","itonami.oac.keisan.shushu (oac.SekaiShushuDomain)"] as const;
export const CROSS_ONTOLOGY_LINKS = [
  {
    "apiName": "murakumoFleetOntologyToRepositoryAnchor",
    "fromObject": "MurakumoFleetNode",
    "targetObject": "gov.RepositoryAnchor",
    "targetOntology": "west-manifest.governance-core",
    "foreignKey": "repositoryAnchorId"
  },
  {
    "apiName": "murakumoFleetOntologyToCanonicalParent",
    "fromObject": "MurakumoFleetNode",
    "targetObject": "oac.SekaiShushuDomain",
    "targetOntology": "itonami.oac.keisan.shushu",
    "foreignKey": "canonicalTargetId"
  }
] as const;
export const MD_DOCS_INDEXED = 200 as const;
export const SDK_PACKAGE_NAME = "@itonami/murakumo-fleet-ontology-osdk/1" as const;
export const GREEN_CROSS_ADR = "ADR-2608130100" as const;
export const CREDENTIAL_CARDS_ADR = "ADR-0093" as const;
export const RESERVED_YATAVERSE_PORT = 8788 as const;

export const EXECUTION_MODES = ["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

export const GOVERNANCE_STATUSES = ["admitted", "passed", "recorded", "blocked"] as const;
export type GovernanceStatus = (typeof GOVERNANCE_STATUSES)[number];

export const OBJECT_TYPE_PRIMARY_KEYS = {
  "MurakumoFleetNode": "entityId",
  "InferenceJob": "entityId",
  "QuorumAttestation": "entityId",
  "RelayLedgerEntry": "entityId",
  "ComponentAuthorityEpoch": "entityId",
  "FleetTopologySnapshot": "entityId"
} as const;
export const ACTION_BINDINGS = {
  "enroll-fleet-node": {
    "objectType": "MurakumoFleetNode",
    "primaryKey": "entityId"
  },
  "dispatch-inference-job": {
    "objectType": "InferenceJob",
    "primaryKey": "entityId"
  },
  "verify-quorum-attestation": {
    "objectType": "QuorumAttestation",
    "primaryKey": "entityId"
  },
  "append-relay-ledger-entry": {
    "objectType": "RelayLedgerEntry",
    "primaryKey": "entityId"
  },
  "activate-authority-epoch": {
    "objectType": "ComponentAuthorityEpoch",
    "primaryKey": "entityId"
  },
  "capture-fleet-topology": {
    "objectType": "FleetTopologySnapshot",
    "primaryKey": "entityId"
  }
} as const;
export type ActionApiName = keyof typeof ACTION_BINDINGS;
