/**
 * Palantir OSDK (@osdk/maker) declaration of the kusanagi positioning-gap (and Murakumo split)
 * ontology. Compile with `pnpm run compile` (writes ontology.json); the
 * property lists come from schema.mts so the declaration and the data share
 * one source.
 */
import { defineLink, defineObject } from "@osdk/maker";
import { LINK_SPECS, OBJECT_SPECS, type PropertySpec } from "./schema.mts";

const toProperty = (p: PropertySpec) => ({ type: p.type, ...(p.array ? { array: true } : {}) });

export const objects = Object.fromEntries(
  OBJECT_SPECS.map((spec) => [
    spec.apiName,
    defineObject({
      apiName: spec.apiName,
      displayName: spec.displayName,
      pluralDisplayName: spec.pluralDisplayName,
      description: spec.description,
      primaryKeyPropertyApiName: spec.primaryKey,
      titlePropertyApiName: spec.title,
      properties: Object.fromEntries(
        Object.entries(spec.properties).map(([name, p]) => [name, toProperty(p)]),
      ),
    } as Parameters<typeof defineObject>[0]),
  ]),
);

export const links = LINK_SPECS.map(([apiName, from, fk, to]) =>
  defineLink({
    apiName,
    one: {
      object: objects[to],
      metadata: { apiName: `${apiName}Many`, displayName: `${apiName}Many`, pluralDisplayName: `${apiName}Many`, visibility: "NORMAL" },
    },
    toMany: {
      object: objects[from],
      metadata: { apiName: `${apiName}One`, displayName: `${apiName}One`, pluralDisplayName: `${apiName}One`, visibility: "NORMAL" },
    },
    manyForeignKeyProperty: fk,
  } as Parameters<typeof defineLink>[0]),
);
