import { defineObject } from "@osdk/maker";

const string = { type: "string" } as const;
const integer = { type: "integer" } as const;

export const murakumoEdnArtifact = defineObject({
  apiName: "MurakumoEdnArtifact",
  displayName: "Murakumo EDN Artifact",
  pluralDisplayName: "Murakumo EDN Artifacts",
  primaryKeyPropertyApiName: "relativePath",
  titlePropertyApiName: "relativePath",
  properties: {
    relativePath: string,
    canonicalSha256: string,
    formCount: integer,
    keyCount: integer,
    taggedLiteralCount: integer,
    schemaKind: string,
    inferredRecordCount: integer,
    objectShapeJson: string,
  },
});
