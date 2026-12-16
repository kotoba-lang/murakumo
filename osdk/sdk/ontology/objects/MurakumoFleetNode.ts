import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { InferenceJob } from './InferenceJob.js';
import type { RelayLedgerEntry } from './RelayLedgerEntry.js';
import type { ComponentAuthorityEpoch } from './ComponentAuthorityEpoch.js';
import type { FleetTopologySnapshot } from './FleetTopologySnapshot.js';
import type { RepositoryAnchor } from './RepositoryAnchor.js';
import type { SekaiShushuDomain } from './SekaiShushuDomain.js';
import type {
  PropertyKeys as $PropertyKeys,
  ObjectTypeDefinition as $ObjectTypeDefinition,
  ObjectMetadata as $ObjectMetadata,
} from '@osdk/client';
import type {
  ObjectSet as $ObjectSet,
  Osdk as $Osdk,
  OsdkObject as $OsdkObject,
  PropertyValueWireToClient as $PropType,
  SingleLinkAccessor as $SingleLinkAccessor,
} from '@osdk/client';

export namespace MurakumoFleetNode {
  export type PropertyKeys =
    | 'canonicalTargetId'
    | 'createdAt'
    | 'egressPermitted'
    | 'enrollmentEpoch'
    | 'entityId'
    | 'executionMode'
    | 'governanceStatus'
    | 'gpuMemoryGiB'
    | 'hardwareProfile'
    | 'isOnline'
    | 'lastHeartbeat'
    | 'nodeName'
    | 'ontologyVerificationState'
    | 'repositoryAnchorId'
    | 'updatedAt'
    | 'validationDigest';

  export interface Links {
    readonly assignedJobs: InferenceJob.ObjectSet;
    readonly canonicalDomain: $SingleLinkAccessor<SekaiShushuDomain>;
    readonly capturedNodes: $SingleLinkAccessor<FleetTopologySnapshot>;
    readonly governingEpoch: $SingleLinkAccessor<ComponentAuthorityEpoch>;
    readonly repositoryAnchor: $SingleLinkAccessor<RepositoryAnchor>;
    readonly targetNode: $SingleLinkAccessor<RelayLedgerEntry>;
  }

  export interface Props {
    /**
     *   property status: active
     *
     *   display name: 'CanonicalTargetId'
     */
    readonly canonicalTargetId: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'CreatedAt'
     */
    readonly createdAt: $PropType['timestamp'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'EgressPermitted'
     */
    readonly egressPermitted: $PropType['boolean'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'EnrollmentEpoch'
     */
    readonly enrollmentEpoch: $PropType['integer'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'EntityId'
     */
    readonly entityId: $PropType['string'];
    /**
     *   property status: active
     *
     *   display name: 'ExecutionMode'
     */
    readonly executionMode: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'GovernanceStatus'
     */
    readonly governanceStatus: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'GpuMemoryGiB'
     */
    readonly gpuMemoryGiB: $PropType['double'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'HardwareProfile'
     */
    readonly hardwareProfile: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'IsOnline'
     */
    readonly isOnline: $PropType['boolean'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'LastHeartbeat'
     */
    readonly lastHeartbeat: $PropType['timestamp'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'NodeName'
     */
    readonly nodeName: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'OntologyVerificationState'
     */
    readonly ontologyVerificationState: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'RepositoryAnchorId'
     */
    readonly repositoryAnchorId: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'UpdatedAt'
     */
    readonly updatedAt: $PropType['timestamp'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'ValidationDigest'
     */
    readonly validationDigest: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<MurakumoFleetNode, MurakumoFleetNode.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof MurakumoFleetNode.Props = keyof MurakumoFleetNode.Props,
  > = $Osdk.Instance<MurakumoFleetNode, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof MurakumoFleetNode.Props = keyof MurakumoFleetNode.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface MurakumoFleetNode extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'MurakumoFleetNode';
  primaryKeyApiName: 'entityId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: MurakumoFleetNode.ObjectSet;
    props: MurakumoFleetNode.Props;
    linksType: MurakumoFleetNode.Links;
    strictProps: MurakumoFleetNode.StrictProps;
    requiredProps: 'entityId';
    apiName: 'MurakumoFleetNode';
    description: 'A physical or virtual node enrolled in the Murakumo inference network, identified by its canonical MurakumoFleetNode record.';
    displayName: 'Fleet Node';
    icon: {
      type: 'blueprint';
      color: '#2D72D2';
      name: 'cube';
    };
    implements: [];
    interfaceMap: {
      'gov.DomainGovernedArtifact': {};
    };
    inverseInterfaceMap: {
      'gov.DomainGovernedArtifact': {};
    };
    links: {
      assignedJobs: $ObjectMetadata.Link<InferenceJob, true>;
      canonicalDomain: $ObjectMetadata.Link<SekaiShushuDomain, false>;
      capturedNodes: $ObjectMetadata.Link<FleetTopologySnapshot, false>;
      governingEpoch: $ObjectMetadata.Link<ComponentAuthorityEpoch, false>;
      repositoryAnchor: $ObjectMetadata.Link<RepositoryAnchor, false>;
      targetNode: $ObjectMetadata.Link<RelayLedgerEntry, false>;
    };
    pluralDisplayName: '';
    primaryKeyApiName: 'entityId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   property status: active
       *
       *   display name: 'CanonicalTargetId'
       */
      canonicalTargetId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'CreatedAt'
       */
      createdAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'EgressPermitted'
       */
      egressPermitted: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'EnrollmentEpoch'
       */
      enrollmentEpoch: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'EntityId'
       */
      entityId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'ExecutionMode'
       */
      executionMode: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'GovernanceStatus'
       */
      governanceStatus: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'GpuMemoryGiB'
       */
      gpuMemoryGiB: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'HardwareProfile'
       */
      hardwareProfile: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'IsOnline'
       */
      isOnline: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'LastHeartbeat'
       */
      lastHeartbeat: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'NodeName'
       */
      nodeName: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'OntologyVerificationState'
       */
      ontologyVerificationState: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'RepositoryAnchorId'
       */
      repositoryAnchorId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'UpdatedAt'
       */
      updatedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'ValidationDigest'
       */
      validationDigest: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.MurakumoFleetNode';
    status: 'ACTIVE';
    titleProperty: 'entityId';
    type: 'object';
    visibility: undefined;
  };
}

export const MurakumoFleetNode = {
  type: 'object',
  apiName: 'MurakumoFleetNode',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'entityId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.MurakumoFleetNode',
  },
} satisfies MurakumoFleetNode & { internalDoNotUseMetadata: { rid: string } } as MurakumoFleetNode;
