import {
  type InterfaceType,
  type ObjectType,
  OntologyEntityTypeEnum,
  defineCreateObjectAction,
  defineLink,
  defineObject,
  importOntologyEntity,
  importSharedPropertyType,
} from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const dbl = () => ({ type: "double" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

const oneOf = (values: readonly string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((value) => ({
    label: value,
    value: { type: "string" as const, string: value },
  })),
});

const reqStr = () => ({ customParameterType: "string" as const, required: true });
const reqInt = () => ({ customParameterType: "integer" as const, required: true });
const reqDbl = () => ({ customParameterType: "double" as const, required: true });
const reqBool = () => ({ customParameterType: "boolean" as const, required: true });
const reqTs = () => ({ customParameterType: "timestamp" as const, required: true });
const reqChoice = (values: readonly string[]) => ({
  customParameterType: "string" as const,
  required: true,
  allowedValues: oneOf(values),
});

// Canonical SharedPropertyTypes imported from com-junkawasaki/west-manifest governance-core (zero local duplication)
export const sptValidationDigest = importSharedPropertyType({
  apiName: "validationDigest",
  packageName: "gov",
  typeHint: "string",
});
export const sptExecutionMode = importSharedPropertyType({
  apiName: "executionMode",
  packageName: "gov",
  typeHint: "string",
});
export const sptEgressPermitted = importSharedPropertyType({
  apiName: "egressPermitted",
  packageName: "gov",
  typeHint: "boolean",
});
export const sptGovernanceStatus = importSharedPropertyType({
  apiName: "governanceStatus",
  packageName: "gov",
  typeHint: "string",
});

// Canonical InterfaceType imported from west-manifest.governance-core
export const extDomainGovernedArtifact = {
  __type: OntologyEntityTypeEnum.INTERFACE_TYPE,
  apiName: "gov.DomainGovernedArtifact",
  displayMetadata: {
    displayName: "DomainGovernedArtifact",
    description: "Canonical governed artifact interface imported from west-manifest governance-core.",
  },
  status: { type: "active" as const },
  extendsInterfaces: [],
  links: [],
  propertiesV2: {
    "gov.validationDigest": { required: true, sharedPropertyType: sptValidationDigest },
    "gov.executionMode": { required: true, sharedPropertyType: sptExecutionMode },
    "gov.egressPermitted": { required: true, sharedPropertyType: sptEgressPermitted },
    "gov.governanceStatus": { required: true, sharedPropertyType: sptGovernanceStatus },
  },
  propertiesV3: {
    "gov.validationDigest": { required: true, sharedPropertyType: sptValidationDigest },
    "gov.executionMode": { required: true, sharedPropertyType: sptExecutionMode },
    "gov.egressPermitted": { required: true, sharedPropertyType: sptEgressPermitted },
    "gov.governanceStatus": { required: true, sharedPropertyType: sptGovernanceStatus },
  },
} as const;
importOntologyEntity(extDomainGovernedArtifact as unknown as Parameters<typeof importOntologyEntity>[0]);

// Canonical parent ObjectTypes imported for cross-ontology defineLink
export const extRepositoryAnchor = {
  __type: OntologyEntityTypeEnum.OBJECT_TYPE,
  apiName: "gov.RepositoryAnchor",
  displayName: "Repository Anchor",
  pluralDisplayName: "Repository Anchors",
  primaryKeyPropertyApiName: "repoId",
  titlePropertyApiName: "repoId",
  properties: [
    { apiName: "repoId", type: "string", displayName: "Repository ID" },
    { apiName: "org", type: "string", displayName: "Owned Organization" },
    { apiName: "verificationState", type: "string", displayName: "Verification State" },
  ],
} as const;
importOntologyEntity(extRepositoryAnchor as unknown as Parameters<typeof importOntologyEntity>[0]);

export const extCanonicalParent = {
  __type: OntologyEntityTypeEnum.OBJECT_TYPE,
  apiName: "oac.SekaiShushuDomain",
  displayName: "Sekai Shushu Domain",
  pluralDisplayName: "Sekai Shushu Domains",
  primaryKeyPropertyApiName: "domainId",
  titlePropertyApiName: "domainId",
  properties: [
    { apiName: "domainId", type: "string", displayName: "Canonical Parent ID" },
    { apiName: "canonicalCode", type: "string", displayName: "Canonical Code" },
  ],
} as const;
importOntologyEntity(extCanonicalParent as unknown as Parameters<typeof importOntologyEntity>[0]);

const interfaceMapping = [
  {
    implements: extDomainGovernedArtifact as unknown as InterfaceType,
    propertyMapping: [
      { interfaceProperty: "gov.validationDigest", mapsTo: "validationDigest" },
      { interfaceProperty: "gov.executionMode", mapsTo: "executionMode" },
      { interfaceProperty: "gov.egressPermitted", mapsTo: "egressPermitted" },
      { interfaceProperty: "gov.governanceStatus", mapsTo: "governanceStatus" },
    ],
  },
];

export const objMurakumoFleetNode = defineObject({
  apiName: "MurakumoFleetNode",
  displayName: "Fleet Node",
  pluralDisplayName: "Fleet Nodes",
  description: "A physical or virtual node enrolled in the Murakumo inference network, identified by its canonical MurakumoFleetNode record.",
  primaryKeyPropertyApiName: "entityId",
  titlePropertyApiName: "entityId",
  implementsInterfaces: interfaceMapping,
  properties: {
    entityId: str(),
    nodeName: str(),
    hardwareProfile: str(),
    enrollmentEpoch: int(),
    lastHeartbeat: ts(),
    isOnline: bool(),
    gpuMemoryGiB: dbl(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
    ontologyVerificationState: str(),
    validationDigest: { type: "string" as const, sharedPropertyType: sptValidationDigest },
    executionMode: { type: "string" as const, sharedPropertyType: sptExecutionMode },
    egressPermitted: { type: "boolean" as const, sharedPropertyType: sptEgressPermitted },
    governanceStatus: { type: "string" as const, sharedPropertyType: sptGovernanceStatus },
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objInferenceJob = defineObject({
  apiName: "InferenceJob",
  displayName: "Inference Job",
  pluralDisplayName: "Inference Jobs",
  description: "A unit of model inference work dispatched to one or more fleet nodes via quorum placement.",
  primaryKeyPropertyApiName: "entityId",
  titlePropertyApiName: "entityId",
  implementsInterfaces: interfaceMapping,
  properties: {
    entityId: str(),
    modelId: str(),
    status: str(),
    quorumSize: int(),
    submittedAt: ts(),
    completedAt: ts(),
    tokenCount: int(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
    ontologyVerificationState: str(),
    validationDigest: { type: "string" as const, sharedPropertyType: sptValidationDigest },
    executionMode: { type: "string" as const, sharedPropertyType: sptExecutionMode },
    egressPermitted: { type: "boolean" as const, sharedPropertyType: sptEgressPermitted },
    governanceStatus: { type: "string" as const, sharedPropertyType: sptGovernanceStatus },
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objQuorumAttestation = defineObject({
  apiName: "QuorumAttestation",
  displayName: "Quorum Attestation",
  pluralDisplayName: "Quorum Attestations",
  description: "A cryptographic attestation record proving that a quorum of nodes agreed on an inference result.",
  primaryKeyPropertyApiName: "entityId",
  titlePropertyApiName: "entityId",
  implementsInterfaces: interfaceMapping,
  properties: {
    entityId: str(),
    jobEntityId: str(),
    signerPublicKey: str(),
    attestedAt: ts(),
    isVerified: bool(),
    witnessDialVersion: str(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
    ontologyVerificationState: str(),
    validationDigest: { type: "string" as const, sharedPropertyType: sptValidationDigest },
    executionMode: { type: "string" as const, sharedPropertyType: sptExecutionMode },
    egressPermitted: { type: "boolean" as const, sharedPropertyType: sptEgressPermitted },
    governanceStatus: { type: "string" as const, sharedPropertyType: sptGovernanceStatus },
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objRelayLedgerEntry = defineObject({
  apiName: "RelayLedgerEntry",
  displayName: "Relay Ledger Entry",
  pluralDisplayName: "Relay Ledger Entrys",
  description: "An immutable entry in the Murakumo relay ledger tracking cross-node message relay and credit reconciliation.",
  primaryKeyPropertyApiName: "entityId",
  titlePropertyApiName: "entityId",
  implementsInterfaces: interfaceMapping,
  properties: {
    entityId: str(),
    sourceNodeId: str(),
    targetNodeId: str(),
    relayType: str(),
    creditsDelta: dbl(),
    recordedAt: ts(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
    ontologyVerificationState: str(),
    validationDigest: { type: "string" as const, sharedPropertyType: sptValidationDigest },
    executionMode: { type: "string" as const, sharedPropertyType: sptExecutionMode },
    egressPermitted: { type: "boolean" as const, sharedPropertyType: sptEgressPermitted },
    governanceStatus: { type: "string" as const, sharedPropertyType: sptGovernanceStatus },
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objComponentAuthorityEpoch = defineObject({
  apiName: "ComponentAuthorityEpoch",
  displayName: "Component Authority Epoch",
  pluralDisplayName: "Component Authority Epochs",
  description: "A versioned epoch governing component authority and configuration identity across the fleet.",
  primaryKeyPropertyApiName: "entityId",
  titlePropertyApiName: "entityId",
  implementsInterfaces: interfaceMapping,
  properties: {
    entityId: str(),
    epochNumber: int(),
    activatedAt: ts(),
    isActive: bool(),
    configDigest: str(),
    supersededBy: str(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
    ontologyVerificationState: str(),
    validationDigest: { type: "string" as const, sharedPropertyType: sptValidationDigest },
    executionMode: { type: "string" as const, sharedPropertyType: sptExecutionMode },
    egressPermitted: { type: "boolean" as const, sharedPropertyType: sptEgressPermitted },
    governanceStatus: { type: "string" as const, sharedPropertyType: sptGovernanceStatus },
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objFleetTopologySnapshot = defineObject({
  apiName: "FleetTopologySnapshot",
  displayName: "Fleet Topology Snapshot",
  pluralDisplayName: "Fleet Topology Snapshots",
  description: "A point-in-time signed snapshot of the fleet topology including node assignments and gateway routing.",
  primaryKeyPropertyApiName: "entityId",
  titlePropertyApiName: "entityId",
  implementsInterfaces: interfaceMapping,
  properties: {
    entityId: str(),
    capturedAt: ts(),
    totalNodes: int(),
    onlineNodes: int(),
    isSigned: bool(),
    gatewayEndpoint: str(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
    ontologyVerificationState: str(),
    validationDigest: { type: "string" as const, sharedPropertyType: sptValidationDigest },
    executionMode: { type: "string" as const, sharedPropertyType: sptExecutionMode },
    egressPermitted: { type: "boolean" as const, sharedPropertyType: sptEgressPermitted },
    governanceStatus: { type: "string" as const, sharedPropertyType: sptGovernanceStatus },
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const linkNodeAssignedToJob = defineLink({
  apiName: "nodeAssignedToJob",
  one: {
    object: objMurakumoFleetNode,
    metadata: {
      apiName: "assignedJobs",
      displayName: "assignedJobs",
      pluralDisplayName: "assignedJobs",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objInferenceJob,
    metadata: {
      apiName: "assignedNodes",
      displayName: "assignedNodes",
      pluralDisplayName: "assignedNodes",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "entityId",
});

export const linkJobHasAttestation = defineLink({
  apiName: "jobHasAttestation",
  one: {
    object: objInferenceJob,
    metadata: {
      apiName: "attestations",
      displayName: "attestations",
      pluralDisplayName: "attestations",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objQuorumAttestation,
    metadata: {
      apiName: "coveredJob",
      displayName: "coveredJob",
      pluralDisplayName: "coveredJob",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "entityId",
});

export const linkRelayConnectsNodes = defineLink({
  apiName: "relayConnectsNodes",
  one: {
    object: objRelayLedgerEntry,
    metadata: {
      apiName: "sourceNode",
      displayName: "sourceNode",
      pluralDisplayName: "sourceNode",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objMurakumoFleetNode,
    metadata: {
      apiName: "targetNode",
      displayName: "targetNode",
      pluralDisplayName: "targetNode",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "entityId",
});

export const linkEpochGovernsNode = defineLink({
  apiName: "epochGovernsNode",
  one: {
    object: objComponentAuthorityEpoch,
    metadata: {
      apiName: "governedNodes",
      displayName: "governedNodes",
      pluralDisplayName: "governedNodes",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objMurakumoFleetNode,
    metadata: {
      apiName: "governingEpoch",
      displayName: "governingEpoch",
      pluralDisplayName: "governingEpoch",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "entityId",
});

export const linkSnapshotCoversFleet = defineLink({
  apiName: "snapshotCoversFleet",
  one: {
    object: objFleetTopologySnapshot,
    metadata: {
      apiName: "snapshot",
      displayName: "snapshot",
      pluralDisplayName: "snapshot",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objMurakumoFleetNode,
    metadata: {
      apiName: "capturedNodes",
      displayName: "capturedNodes",
      pluralDisplayName: "capturedNodes",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "entityId",
});

export const linkToRepositoryAnchor = defineLink({
  apiName: "murakumoFleetOntologyToRepositoryAnchor",
  one: {
    object: extRepositoryAnchor as unknown as ObjectType,
    metadata: {
      apiName: "murakumoFleetOntologyGovernedRecords",
      displayName: "murakumoFleetOntologyGovernedRecords",
      pluralDisplayName: "murakumoFleetOntologyGovernedRecords",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objMurakumoFleetNode,
    metadata: {
      apiName: "repositoryAnchor",
      displayName: "repositoryAnchor",
      pluralDisplayName: "repositoryAnchor",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "repositoryAnchorId",
});

export const linkToCanonicalParent = defineLink({
  apiName: "murakumoFleetOntologyToCanonicalParent",
  one: {
    object: extCanonicalParent as unknown as ObjectType,
    metadata: {
      apiName: "murakumoFleetOntologyDomainItems",
      displayName: "murakumoFleetOntologyDomainItems",
      pluralDisplayName: "murakumoFleetOntologyDomainItems",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objMurakumoFleetNode,
    metadata: {
      apiName: "canonicalDomain",
      displayName: "canonicalDomain",
      pluralDisplayName: "canonicalDomain",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "canonicalTargetId",
});

export const actionEnrollFleetNode = defineCreateObjectAction({
  objectType: objMurakumoFleetNode,
  apiName: "enroll-fleet-node",
  displayName: "Enroll Fleet Node",
  description: "Enroll a new node into the Murakumo fleet under the current ComponentAuthorityEpoch, assigning it a hardware profile and initial heartbeat interval.",
  status: "active",
  parameterConfiguration: {
    entityId: reqStr(),
    nodeName: reqStr(),
    hardwareProfile: reqStr(),
    enrollmentEpoch: reqInt(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionDispatchInferenceJob = defineCreateObjectAction({
  objectType: objInferenceJob,
  apiName: "dispatch-inference-job",
  displayName: "Dispatch Inference Job",
  description: "Submit a new inference job to the control plane, triggering quorum placement across eligible fleet nodes.",
  status: "active",
  parameterConfiguration: {
    entityId: reqStr(),
    modelId: reqStr(),
    status: reqStr(),
    quorumSize: reqInt(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionVerifyQuorumAttestation = defineCreateObjectAction({
  objectType: objQuorumAttestation,
  apiName: "verify-quorum-attestation",
  displayName: "Verify Quorum Attestation",
  description: "Cryptographically verify a quorum attestation signature and mark it as verified if valid.",
  status: "active",
  parameterConfiguration: {
    entityId: reqStr(),
    jobEntityId: reqStr(),
    signerPublicKey: reqStr(),
    attestedAt: reqTs(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionAppendRelayLedgerEntry = defineCreateObjectAction({
  objectType: objRelayLedgerEntry,
  apiName: "append-relay-ledger-entry",
  displayName: "Append Relay Ledger Entry",
  description: "Append a new immutable entry to the relay ledger recording a cross-node relay event with optional credit delta.",
  status: "active",
  parameterConfiguration: {
    entityId: reqStr(),
    sourceNodeId: reqStr(),
    targetNodeId: reqStr(),
    relayType: reqStr(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionActivateAuthorityEpoch = defineCreateObjectAction({
  objectType: objComponentAuthorityEpoch,
  apiName: "activate-authority-epoch",
  displayName: "Activate Authority Epoch",
  description: "Promote a new ComponentAuthorityEpoch to active status, superseding the previous epoch and propagating config identity to all governed nodes.",
  status: "active",
  parameterConfiguration: {
    entityId: reqStr(),
    epochNumber: reqInt(),
    activatedAt: reqTs(),
    isActive: reqBool(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionCaptureFleetTopology = defineCreateObjectAction({
  objectType: objFleetTopologySnapshot,
  apiName: "capture-fleet-topology",
  displayName: "Capture Fleet Topology",
  description: "Capture a signed point-in-time snapshot of the current fleet topology including node health and gateway routing state.",
  status: "active",
  parameterConfiguration: {
    entityId: reqStr(),
    capturedAt: reqTs(),
    totalNodes: reqInt(),
    onlineNodes: reqInt(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});
