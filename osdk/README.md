<!-- Auto-generated from osdk/ontology.mts + osdk/ontology.oac.kotoba. Do not hand-edit. -->
# kotoba-lang/murakumo — Palantir OSDK & Kotoba OaC

- **Ontology RID**: `ri.ontology.main.ontology.kotoba-lang-murakumo-v1`
- **Display Name**: Murakumo Fleet Ontology
- **Verification State**: `confirmed`
- **Canonical Interface**: `gov.DomainGovernedArtifact` (zero local interface duplication)
- **Canonical Parent Target**: `oac.SekaiShushuDomain`
- **Cross-Ontology Links (2)**: `murakumoFleetOntologyToRepositoryAnchor` -> `gov.RepositoryAnchor`, `murakumoFleetOntologyToCanonicalParent` -> `oac.SekaiShushuDomain`
- **Indexed Markdown Artifacts**: 200 (`osdk/docs-manifest.oac.kotoba`)

## Local ObjectTypes (6)
- `MurakumoFleetNode` (PK: `entityId`) — A physical or virtual node enrolled in the Murakumo inference network, identified by its canonical MurakumoFleetNode record.
- `InferenceJob` (PK: `entityId`) — A unit of model inference work dispatched to one or more fleet nodes via quorum placement.
- `QuorumAttestation` (PK: `entityId`) — A cryptographic attestation record proving that a quorum of nodes agreed on an inference result.
- `RelayLedgerEntry` (PK: `entityId`) — An immutable entry in the Murakumo relay ledger tracking cross-node message relay and credit reconciliation.
- `ComponentAuthorityEpoch` (PK: `entityId`) — A versioned epoch governing component authority and configuration identity across the fleet.
- `FleetTopologySnapshot` (PK: `entityId`) — A point-in-time signed snapshot of the fleet topology including node assignments and gateway routing.
