import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  ednKeyToString,
  ednToPlainJson,
  inspectEdnStructure,
  isEdnNode,
  parseEdnAll,
  toCamelCaseProperty,
  toPascalCaseApiName,
  type EdnKeyEntry,
  type EdnMap,
  type EdnTaggedOccurrence,
  type EdnValue,
} from "./edn-parser.mts";
import { classifyCandidatePath } from "./exclusions.mts";
import type { InventoryReport, ScannedArtifact, ScannedRepository } from "./scan.mts";

const execFileAsync = promisify(execFile);

export type OsdkPrimitiveType = "string" | "integer" | "double" | "boolean";

export interface InferredProperty {
  readonly apiName: string;
  readonly type: OsdkPrimitiveType;
  readonly sourceEdnKey: string;
}

export interface InferredObjectSpec {
  readonly apiName: string;
  readonly displayName: string;
  readonly pluralDisplayName: string;
  readonly primaryKeyProperty: string;
  readonly titleProperty: string;
  readonly sourceNamespace: string;
  readonly sourceArtifactRelPath: string;
  readonly properties: readonly InferredProperty[];
}

export interface InferredLinkSpec {
  readonly apiName: string;
  readonly oneObjectApiName: string;
  readonly oneListName: string;
  readonly manyObjectApiName: string;
  readonly manySingleName: string;
  readonly manyForeignKeyProperty: string;
}

export interface GeneratedModuleRecord {
  readonly moduleId: string;
  readonly repoId: string;
  readonly artifactId: string;
  readonly schemaModelId: string;
  readonly relativePath: string;
  readonly sourceAbsolutePath: string;
  readonly targetPath: string;
  readonly ontologyPath: string;
  readonly exportName: string;
  readonly recordCount: number;
  readonly keyMappingCount: number;
  readonly taggedValueCount: number;
  readonly moduleSha256: string;
  readonly sourceSha256: string;
  readonly dualMaintenanceMode: "mts-canonical-edn-retained";
  readonly generatedAt: string;
  readonly schemaKind: string;
  readonly entityNamespaces: readonly string[];
  readonly objectApiNames: readonly string[];
}

export interface GeneratedRepoPackage {
  readonly repoId: string;
  readonly packageDir: string;
  readonly ontologyPath: string;
  readonly ontologyJsonPath: string;
  readonly indexPath: string;
  readonly makerCompiled: boolean;
  readonly makerError?: string;
  readonly objectSpecs: readonly InferredObjectSpec[];
  readonly linkSpecs: readonly InferredLinkSpec[];
  readonly modules: readonly GeneratedModuleRecord[];
  readonly skippedArtifacts: ReadonlyArray<{
    readonly artifactId: string;
    readonly relativePath: string;
    readonly reason: string;
  }>;
}

export interface GenerationReport {
  readonly generatedAt: string;
  readonly workspaceRoot: string;
  readonly maxFileBytes: number;
  readonly maxModulesPerRepo: number;
  readonly totals: {
    readonly packagesGenerated: number;
    readonly packagesMakerCompiled: number;
    readonly modulesGenerated: number;
    readonly objectSpecsGenerated: number;
    readonly linksGenerated: number;
    readonly skippedArtifactsCount: number;
  };
  readonly packages: readonly GeneratedRepoPackage[];
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function sanitizeSegment(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120) || "artifact";
}

function toKebabCase(raw: string): string {
  const s = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return /^[a-z]/.test(s) ? s : `k-${s || "item"}`;
}

function inferOsdkTypeFromEdnValue(val: EdnValue): OsdkPrimitiveType {
  if (typeof val === "boolean") return "boolean";
  if (typeof val === "number") {
    return Number.isInteger(val) && Math.abs(val) <= 2_147_483_647 ? "integer" : "double";
  }
  return "string";
}

function mapDatomicValueType(val: EdnValue | undefined): OsdkPrimitiveType {
  if (!val || !isEdnNode(val) || val.$edn !== "kw") return "string";
  const full = val.ns ? `:${val.ns}/${val.name}` : `:${val.name}`;
  switch (full) {
    case ":db.type/long":
    case ":db.type/bigint":
      return "integer";
    case ":db.type/double":
    case ":db.type/float":
      return "double";
    case ":db.type/boolean":
      return "boolean";
    default:
      return "string";
  }
}

function getMapEntry(map: EdnMap, keyString: string): EdnValue | undefined {
  for (const [k, v] of map.entries) {
    if (ednKeyToString(k) === keyString) return v;
  }
  return undefined;
}

function dedupeProperties(props: InferredProperty[]): InferredProperty[] {
  const seen = new Map<string, InferredProperty>();
  for (const p of props) {
    let apiName = p.apiName;
    if (!/^[a-z][a-zA-Z0-9]*$/.test(apiName)) {
      apiName = toCamelCaseProperty(apiName);
    }
    if (seen.has(apiName)) {
      const existing = seen.get(apiName)!;
      // Widen conflicting types to string
      if (existing.type !== p.type) {
        seen.set(apiName, { ...existing, type: "string" });
      }
    } else {
      seen.set(apiName, { ...p, apiName });
    }
  }
  return [...seen.values()];
}

interface ExtractedModel {
  readonly schemaKind: string;
  readonly entityNamespaces: readonly string[];
  readonly objects: readonly InferredObjectSpec[];
  readonly seedRecords: ReadonlyArray<{
    readonly objectApiName: string;
    readonly record: Record<string, string | number | boolean>;
  }>;
}

function buildRecordFromEdnMap(
  map: EdnMap,
  recordId: string,
  artifactId: string,
  propSpecs: readonly InferredProperty[],
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {
    recordId,
    artifactId,
    title: recordId,
  };
  const byEdnKey = new Map<string, EdnValue>();
  for (const [k, v] of map.entries) {
    byEdnKey.set(ednKeyToString(k), v);
  }
  for (const prop of propSpecs) {
    if (prop.apiName === "recordId" || prop.apiName === "artifactId" || prop.apiName === "title") continue;
    const raw = byEdnKey.get(prop.sourceEdnKey);
    if (raw === undefined || raw === null) {
      if (prop.type === "boolean") out[prop.apiName] = false;
      else if (prop.type === "integer" || prop.type === "double") out[prop.apiName] = 0;
      else out[prop.apiName] = "";
      continue;
    }
    if (prop.type === "boolean" && typeof raw === "boolean") {
      out[prop.apiName] = raw;
    } else if ((prop.type === "integer" || prop.type === "double") && typeof raw === "number") {
      out[prop.apiName] = prop.type === "integer" ? Math.trunc(raw) : raw;
    } else if (typeof raw === "string") {
      out[prop.apiName] = raw;
    } else if (typeof raw === "number" || typeof raw === "boolean") {
      out[prop.apiName] = String(raw);
    } else if (isEdnNode(raw) && raw.$edn === "kw") {
      out[prop.apiName] = ednKeyToString(raw);
    } else {
      out[prop.apiName] = JSON.stringify(ednToPlainJson(raw));
    }
  }
  // Pick a meaningful title if available
  for (const candidate of ["name", "title", "id", "planId", "planTagline", "itonamiBlueprintName"]) {
    const val = out[candidate];
    if (typeof val === "string" && val.length > 0) {
      out.title = val;
      break;
    }
  }
  return out;
}

export function inferOsdkModelFromEdn(
  repoId: string,
  relPath: string,
  forms: readonly EdnValue[],
  usedApiNames: Set<string>,
): ExtractedModel {
  const artifactId = `${repoId}::${relPath}`;
  const stem = basename(relPath, ".edn");
  const parentDir = dirname(relPath) === "." ? "" : dirname(relPath).split("/").slice(-1)[0];
  const baseObjName = toPascalCaseApiName(`${parentDir} ${stem}`);

  const reserveApiName = (candidate: string): string => {
    let clean = toPascalCaseApiName(candidate);
    if (clean === "EdnArtifactIndex") clean = "EdnDomainArtifact";
    if (!usedApiNames.has(clean)) {
      usedApiNames.add(clean);
      return clean;
    }
    let idx = 2;
    while (usedApiNames.has(`${clean}${idx}`)) idx += 1;
    const unique = `${clean}${idx}`;
    usedApiNames.add(unique);
    return unique;
  };

  if (forms.length === 0) {
    const apiName = reserveApiName(`${baseObjName}Document`);
    return {
      schemaKind: "hybrid",
      entityNamespaces: [],
      objects: [
        {
          apiName,
          displayName: apiName,
          pluralDisplayName: `${apiName}s`,
          primaryKeyProperty: "recordId",
          titleProperty: "title",
          sourceNamespace: stem,
          sourceArtifactRelPath: relPath,
          properties: [
            { apiName: "recordId", type: "string", sourceEdnKey: ":osdk/record-id" },
            { apiName: "artifactId", type: "string", sourceEdnKey: ":osdk/artifact-id" },
            { apiName: "title", type: "string", sourceEdnKey: ":osdk/title" },
            { apiName: "rawFormsJson", type: "string", sourceEdnKey: ":osdk/raw-forms" },
          ],
        },
      ],
      seedRecords: [],
    };
  }

  const first = forms[0];

  // Case 1: Datomic ident vector: [#:db{:ident :ns/attr, :valueType :db.type/string, :cardinality ...} ...]
  if (
    forms.length === 1 &&
    isEdnNode(first) &&
    first.$edn === "vec" &&
    first.items.length > 0 &&
    first.items.every((it) => isEdnNode(it) && it.$edn === "map" && getMapEntry(it, ":db/ident") !== undefined)
  ) {
    const byNs = new Map<string, InferredProperty[]>();
    const seedRecords: Array<{ objectApiName: string; record: Record<string, string | number | boolean> }> = [];
    for (const item of first.items) {
      if (!isEdnNode(item) || item.$edn !== "map") continue;
      const ident = getMapEntry(item, ":db/ident");
      if (!ident || !isEdnNode(ident) || ident.$edn !== "kw") continue;
      const ns = ident.ns ?? "default";
      const vt = getMapEntry(item, ":db/valueType");
      const card = getMapEntry(item, ":db/cardinality");
      const isMany = card && isEdnNode(card) && card.$edn === "kw" && card.name === "many";
      const propType: OsdkPrimitiveType = isMany ? "string" : mapDatomicValueType(vt);
      const list = byNs.get(ns) ?? [];
      list.push({
        apiName: toCamelCaseProperty(ident.name),
        type: propType,
        sourceEdnKey: ednKeyToString(ident),
      });
      byNs.set(ns, list);
    }

    const objects: InferredObjectSpec[] = [];
    // Cap generated distinct object types per single schema file to 24 for clean OSDK readability
    const sortedNamespaces = [...byNs.keys()].sort();
    for (const ns of sortedNamespaces.slice(0, 24)) {
      const apiName = reserveApiName(`${ns}Entity`);
      const props = dedupeProperties([
        { apiName: "recordId", type: "string", sourceEdnKey: ":osdk/record-id" },
        { apiName: "artifactId", type: "string", sourceEdnKey: ":osdk/artifact-id" },
        { apiName: "title", type: "string", sourceEdnKey: ":osdk/title" },
        ...(byNs.get(ns) ?? []),
      ]);
      objects.push({
        apiName,
        displayName: `${ns} Entity`,
        pluralDisplayName: `${ns} Entities`,
        primaryKeyProperty: "recordId",
        titleProperty: "title",
        sourceNamespace: ns,
        sourceArtifactRelPath: relPath,
        properties: props,
      });
      seedRecords.push({
        objectApiName: apiName,
        record: {
          recordId: `${artifactId}#schema:${ns}`,
          artifactId,
          title: `${ns} (${props.length - 3} attributes)`,
        },
      });
    }
    return {
      schemaKind: "datomic-ident-vec",
      entityNamespaces: sortedNamespaces,
      objects,
      seedRecords,
    };
  }

  // Case 2: Datascript schema map: {:energy.observation/id {:db/unique ...}, :country/iso3 {:db/index true}, ...}
  if (
    forms.length === 1 &&
    isEdnNode(first) &&
    first.$edn === "map" &&
    first.entries.length > 0 &&
    first.entries.every(
      ([k, v]) =>
        isEdnNode(k) &&
        k.$edn === "kw" &&
        k.ns !== undefined &&
        isEdnNode(v) &&
        v.$edn === "map" &&
        (v.entries.length === 0 ||
          v.entries.every(([dk]) => isEdnNode(dk) && dk.$edn === "kw" && dk.ns === "db")),
    )
  ) {
    const byNs = new Map<string, InferredProperty[]>();
    for (const [k, v] of first.entries) {
      if (!isEdnNode(k) || k.$edn !== "kw" || !isEdnNode(v) || v.$edn !== "map") continue;
      const ns = k.ns ?? "default";
      const vt = getMapEntry(v, ":db/valueType");
      const list = byNs.get(ns) ?? [];
      list.push({
        apiName: toCamelCaseProperty(k.name),
        type: mapDatomicValueType(vt),
        sourceEdnKey: ednKeyToString(k),
      });
      byNs.set(ns, list);
    }

    const sortedNamespaces = [...byNs.keys()].sort();
    const objects: InferredObjectSpec[] = [];
    const seedRecords: Array<{ objectApiName: string; record: Record<string, string | number | boolean> }> = [];
    for (const ns of sortedNamespaces.slice(0, 24)) {
      const apiName = reserveApiName(`${ns}Record`);
      const props = dedupeProperties([
        { apiName: "recordId", type: "string", sourceEdnKey: ":osdk/record-id" },
        { apiName: "artifactId", type: "string", sourceEdnKey: ":osdk/artifact-id" },
        { apiName: "title", type: "string", sourceEdnKey: ":osdk/title" },
        ...(byNs.get(ns) ?? []),
      ]);
      objects.push({
        apiName,
        displayName: `${ns} Record`,
        pluralDisplayName: `${ns} Records`,
        primaryKeyProperty: "recordId",
        titleProperty: "title",
        sourceNamespace: ns,
        sourceArtifactRelPath: relPath,
        properties: props,
      });
      seedRecords.push({
        objectApiName: apiName,
        record: {
          recordId: `${artifactId}#datascript:${ns}`,
          artifactId,
          title: `${ns} (${props.length - 3} attributes)`,
        },
      });
    }
    return {
      schemaKind: "datascript-map",
      entityNamespaces: sortedNamespaces,
      objects,
      seedRecords,
    };
  }

  // Case 3: Top-level map (manifest, blueprint, catalog entry, fleet config, etc.)
  if (forms.length === 1 && isEdnNode(first) && first.$edn === "map") {
    const namespaces = new Set<string>();
    const rootProps: InferredProperty[] = [
      { apiName: "recordId", type: "string", sourceEdnKey: ":osdk/record-id" },
      { apiName: "artifactId", type: "string", sourceEdnKey: ":osdk/artifact-id" },
      { apiName: "title", type: "string", sourceEdnKey: ":osdk/title" },
    ];
    const childObjects: InferredObjectSpec[] = [];
    const seedRecords: Array<{ objectApiName: string; record: Record<string, string | number | boolean> }> = [];

    for (const [k, v] of first.entries) {
      const keyStr = ednKeyToString(k);
      if (isEdnNode(k) && k.$edn === "kw" && k.ns) namespaces.add(k.ns);
      const propName = toCamelCaseProperty(keyStr);
      rootProps.push({
        apiName: propName,
        type: inferOsdkTypeFromEdnValue(v),
        sourceEdnKey: keyStr,
      });

      // If a field holds a vector of maps (e.g. :apps [...], "pipelines" [...], :bots [...]), also emit a typed child object
      if (
        isEdnNode(v) &&
        v.$edn === "vec" &&
        v.items.length > 0 &&
        v.items.every((it) => isEdnNode(it) && it.$edn === "map") &&
        childObjects.length < 4
      ) {
        const childPropsMap = new Map<string, InferredProperty>();
        for (const item of v.items) {
          if (!isEdnNode(item) || item.$edn !== "map") continue;
          for (const [ck, cv] of item.entries) {
            const cKeyStr = ednKeyToString(ck);
            const cPropName = toCamelCaseProperty(cKeyStr);
            const cType = inferOsdkTypeFromEdnValue(cv);
            if (!childPropsMap.has(cPropName)) {
              childPropsMap.set(cPropName, { apiName: cPropName, type: cType, sourceEdnKey: cKeyStr });
            } else if (childPropsMap.get(cPropName)!.type !== cType) {
              childPropsMap.set(cPropName, { apiName: cPropName, type: "string", sourceEdnKey: cKeyStr });
            }
          }
        }
        const childApiName = reserveApiName(`${baseObjName}${toPascalCaseApiName(keyStr)}Item`);
        const finalChildProps = dedupeProperties([
          { apiName: "recordId", type: "string", sourceEdnKey: ":osdk/record-id" },
          { apiName: "artifactId", type: "string", sourceEdnKey: ":osdk/artifact-id" },
          { apiName: "title", type: "string", sourceEdnKey: ":osdk/title" },
          ...[...childPropsMap.values()].slice(0, 40),
        ]);
        childObjects.push({
          apiName: childApiName,
          displayName: `${baseObjName} ${keyStr} Item`,
          pluralDisplayName: `${baseObjName} ${keyStr} Items`,
          primaryKeyProperty: "recordId",
          titleProperty: "title",
          sourceNamespace: keyStr,
          sourceArtifactRelPath: relPath,
          properties: finalChildProps,
        });
        v.items.slice(0, 50).forEach((item, idx) => {
          if (!isEdnNode(item) || item.$edn !== "map") return;
          seedRecords.push({
            objectApiName: childApiName,
            record: buildRecordFromEdnMap(item, `${artifactId}#${keyStr}[${idx}]`, artifactId, finalChildProps),
          });
        });
      }
    }

    const rootApiName = reserveApiName(`${baseObjName}Record`);
    const dedupedRootProps = dedupeProperties(rootProps.slice(0, 45));
    const rootObj: InferredObjectSpec = {
      apiName: rootApiName,
      displayName: `${baseObjName} Record`,
      pluralDisplayName: `${baseObjName} Records`,
      primaryKeyProperty: "recordId",
      titleProperty: "title",
      sourceNamespace: [...namespaces][0] ?? stem,
      sourceArtifactRelPath: relPath,
      properties: dedupedRootProps,
    };
    seedRecords.unshift({
      objectApiName: rootApiName,
      record: buildRecordFromEdnMap(first, `${artifactId}#root`, artifactId, dedupedRootProps),
    });

    return {
      schemaKind: relPath.toLowerCase().includes("manifest") || relPath.toLowerCase().endsWith(".app.edn")
        ? "manifest-spec"
        : "record-map",
      entityNamespaces: [...namespaces].sort(),
      objects: [rootObj, ...childObjects],
      seedRecords,
    };
  }

  // Case 4: Vector of maps or multi-form records
  const mapItems: EdnMap[] = [];
  if (forms.length === 1 && isEdnNode(first) && (first.$edn === "vec" || first.$edn === "list" || first.$edn === "set")) {
    for (const item of first.items) {
      if (isEdnNode(item) && item.$edn === "map") mapItems.push(item);
    }
  } else {
    for (const f of forms) {
      if (isEdnNode(f) && f.$edn === "map") mapItems.push(f);
    }
  }

  const namespaces = new Set<string>();
  const collectedProps = new Map<string, InferredProperty>();
  for (const m of mapItems) {
    for (const [k, v] of m.entries) {
      if (isEdnNode(k) && k.$edn === "kw" && k.ns) namespaces.add(k.ns);
      const keyStr = ednKeyToString(k);
      const propName = toCamelCaseProperty(keyStr);
      const propType = inferOsdkTypeFromEdnValue(v);
      if (!collectedProps.has(propName)) {
        collectedProps.set(propName, { apiName: propName, type: propType, sourceEdnKey: keyStr });
      } else if (collectedProps.get(propName)!.type !== propType) {
        collectedProps.set(propName, { apiName: propName, type: "string", sourceEdnKey: keyStr });
      }
    }
  }

  const apiName = reserveApiName(`${baseObjName}Entry`);
  const props = dedupeProperties([
    { apiName: "recordId", type: "string", sourceEdnKey: ":osdk/record-id" },
    { apiName: "artifactId", type: "string", sourceEdnKey: ":osdk/artifact-id" },
    { apiName: "title", type: "string", sourceEdnKey: ":osdk/title" },
    ...(collectedProps.size > 0
      ? [...collectedProps.values()].slice(0, 40)
      : [{ apiName: "payloadJson", type: "string" as const, sourceEdnKey: ":osdk/payload" }]),
  ]);

  const seedRecords: Array<{ objectApiName: string; record: Record<string, string | number | boolean> }> =
    mapItems.length > 0
      ? mapItems.slice(0, 50).map((m, idx) => ({
          objectApiName: apiName,
          record: buildRecordFromEdnMap(m, `${artifactId}#item[${idx}]`, artifactId, props),
        }))
      : [
          {
            objectApiName: apiName,
            record: {
              recordId: `${artifactId}#forms`,
              artifactId,
              title: stem,
              payloadJson: JSON.stringify(forms.map(ednToPlainJson)),
            },
          },
        ];

  return {
    schemaKind: "collection-map",
    entityNamespaces: [...namespaces].sort(),
    objects: [
      {
        apiName,
        displayName: `${baseObjName} Entry`,
        pluralDisplayName: `${baseObjName} Entries`,
        primaryKeyProperty: "recordId",
        titleProperty: "title",
        sourceNamespace: [...namespaces][0] ?? stem,
        sourceArtifactRelPath: relPath,
        properties: props,
      },
    ],
    seedRecords,
  };
}

function renderTargetOntologyMts(
  repoId: string,
  objects: readonly InferredObjectSpec[],
  links: readonly InferredLinkSpec[],
): string {
  const lines: string[] = [];
  lines.push(`// Auto-generated Palantir OSDK (@osdk/maker) ontology for ${repoId}`);
  lines.push(`// Source: EDN-to-Palantir-OSDK (.mts) converter (Kanji Item #655)`);
  lines.push(`// Dual-maintenance mode: .mts is canonical; original .edn retained until repo cutover`);
  lines.push(`import {`);
  lines.push(`  defineCreateObjectAction,`);
  lines.push(`  defineLink,`);
  lines.push(`  defineModifyObjectAction,`);
  lines.push(`  defineObject,`);
  lines.push(`} from "@osdk/maker";`);
  lines.push("");
  lines.push(`const string = { type: "string" } as const;`);
  lines.push(`const integer = { type: "integer" } as const;`);
  lines.push(`const double = { type: "double" } as const;`);
  lines.push(`const boolean = { type: "boolean" } as const;`);
  lines.push("");
  lines.push(`export const ednArtifactIndex = defineObject({`);
  lines.push(`  apiName: "EdnArtifactIndex",`);
  lines.push(`  displayName: "EDN Artifact Index",`);
  lines.push(`  pluralDisplayName: "EDN Artifact Indices",`);
  lines.push(`  primaryKeyPropertyApiName: "artifactId",`);
  lines.push(`  titlePropertyApiName: "relativePath",`);
  lines.push(`  properties: {`);
  lines.push(`    artifactId: string,`);
  lines.push(`    repoId: string,`);
  lines.push(`    relativePath: string,`);
  lines.push(`    sourceSha256: string,`);
  lines.push(`    schemaKind: string,`);
  lines.push(`    dualMaintenanceMode: string,`);
  lines.push(`  },`);
  lines.push(`});`);
  lines.push("");

  const varNameByApiName = new Map<string, string>([["EdnArtifactIndex", "ednArtifactIndex"]]);
  for (const obj of objects) {
    const varName = `obj${obj.apiName}`;
    varNameByApiName.set(obj.apiName, varName);
    lines.push(`// Source: ${obj.sourceArtifactRelPath} (namespace: ${obj.sourceNamespace})`);
    lines.push(`export const ${varName} = defineObject({`);
    lines.push(`  apiName: ${JSON.stringify(obj.apiName)},`);
    lines.push(`  displayName: ${JSON.stringify(obj.displayName)},`);
    lines.push(`  pluralDisplayName: ${JSON.stringify(obj.pluralDisplayName)},`);
    lines.push(`  primaryKeyPropertyApiName: ${JSON.stringify(obj.primaryKeyProperty)},`);
    lines.push(`  titlePropertyApiName: ${JSON.stringify(obj.titleProperty)},`);
    lines.push(`  properties: {`);
    for (const prop of obj.properties) {
      lines.push(`    ${prop.apiName}: ${prop.type}, // ${prop.sourceEdnKey}`);
    }
    lines.push(`  },`);
    lines.push(`});`);
    lines.push("");
  }

  // Links
  lines.push(`// ── Directed Links (${links.length}) ─────────────────────────────────`);
  links.forEach((lnk, idx) => {
    const oneVar = varNameByApiName.get(lnk.oneObjectApiName) ?? "ednArtifactIndex";
    const manyVar = varNameByApiName.get(lnk.manyObjectApiName)!;
    lines.push(`export const link${idx + 1} = defineLink({`);
    lines.push(`  apiName: ${JSON.stringify(lnk.apiName)},`);
    lines.push(`  one: { object: ${oneVar}, metadata: { apiName: ${JSON.stringify(lnk.oneListName)} } },`);
    lines.push(`  toMany: { object: ${manyVar}, metadata: { apiName: ${JSON.stringify(lnk.manySingleName)} } },`);
    lines.push(`  manyForeignKeyProperty: ${JSON.stringify(lnk.manyForeignKeyProperty)},`);
    lines.push(`});`);
  });
  lines.push("");

  // Actions
  lines.push(`// ── Typed OSDK Actions ─────────────────────────────────────────────`);
  lines.push(`export const registerEdnArtifactIndex = defineCreateObjectAction({`);
  lines.push(`  objectType: ednArtifactIndex,`);
  lines.push(`  apiName: "register-edn-artifact-index",`);
  lines.push(`  displayName: "Register EDN Artifact Index",`);
  lines.push(`  primaryKeyOption: "userInput",`);
  lines.push(`});`);

  const usedActionNames = new Set<string>(["register-edn-artifact-index"]);
  for (const obj of objects) {
    const varName = varNameByApiName.get(obj.apiName)!;
    let createApi = `create-${toKebabCase(obj.apiName)}`;
    let modifyApi = `modify-${toKebabCase(obj.apiName)}`;
    let c = 2;
    while (usedActionNames.has(createApi)) {
      createApi = `create-${toKebabCase(obj.apiName)}-${c}`;
      modifyApi = `modify-${toKebabCase(obj.apiName)}-${c}`;
      c += 1;
    }
    usedActionNames.add(createApi);
    usedActionNames.add(modifyApi);

    lines.push(`export const create${obj.apiName} = defineCreateObjectAction({`);
    lines.push(`  objectType: ${varName},`);
    lines.push(`  apiName: ${JSON.stringify(createApi)},`);
    lines.push(`  displayName: ${JSON.stringify(`Create ${obj.displayName}`)},`);
    lines.push(`  primaryKeyOption: "userInput",`);
    lines.push(`});`);
    lines.push(`export const modify${obj.apiName} = defineModifyObjectAction({`);
    lines.push(`  objectType: ${varName},`);
    lines.push(`  apiName: ${JSON.stringify(modifyApi)},`);
    lines.push(`  displayName: ${JSON.stringify(`Modify ${obj.displayName}`)},`);
    lines.push(`});`);
  }
  lines.push("");
  return lines.join("\n");
}

function normalizeSourceRelativePath(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  if (posix.isAbsolute(normalized) || /^[A-Za-z]:/.test(normalized) ||
      /[\u0000-\u001f\u007f]/.test(normalized) || normalized.split("/").includes("..")) {
    throw new Error("Source metadata requires a repository-relative path.");
  }
  const result = posix.normalize(normalized);
  if (result === ".") throw new Error("Source metadata requires a file path.");
  return result;
}

async function inferSourceRelativePath(ednFilePath: string): Promise<string> {
  const absolutePath = resolve(ednFilePath);
  let repoRoot: string;
  try {
    const { stdout } = await execFileAsync(
      "git", ["-C", dirname(absolutePath), "rev-parse", "--show-toplevel"], { timeout: 2500 },
    );
    repoRoot = stdout.trimEnd();
  } catch {
    // Standalone files have no repository-relative directory.
    return normalizeSourceRelativePath(basename(absolutePath));
  }
  return normalizeSourceRelativePath(relative(repoRoot, absolutePath).split(sep).join("/"));
}

type SeedRows = ReadonlyArray<{
  objectApiName: string;
  record: Record<string, string | number | boolean>;
}>;

export type CompactEdnRow =
  | { kind: "form"; value: EdnValue }
  | { kind: "key"; value: EdnKeyEntry }
  | { kind: "tag"; value: EdnTaggedOccurrence }
  | { kind: "seed"; value: SeedRows[number] };

const COMPACT_THRESHOLD_BYTES = 2 * 1024 * 1024;

function compactRowTablePath(modulePath: string): string {
  return modulePath.replace(/\.osdk\.mts$/, "") + ".rows.jsonl";
}

type ModuleInput = {
  repoId: string;
  relativePath: string;
  sourceSha256: string;
  artifactKind: string;
  schemaKind: string;
  generatedAt: string;
  keys: readonly EdnKeyEntry[];
  taggedValues: readonly EdnTaggedOccurrence[];
  objectApiNames: readonly string[];
  seedRecords: SeedRows;
  forms: readonly EdnValue[];
};

function renderDataModuleMts(
  params: ModuleInput,
  table?: { fileName: string; sha256: string; rowCount: number },
): string {
  const lines: string[] = [];
  lines.push(`// Auto-generated typed OSDK data definition module (.osdk.mts)`);
  lines.push(`// Source EDN: ${params.repoId} :: ${params.relativePath}`);
  lines.push(`// Dual-maintenance mode: .mts is canonical; original .edn retained for lossless parity verification`);
  lines.push("");
  lines.push(`export const SOURCE_METADATA = ${JSON.stringify(
    {
      repoId: params.repoId,
      relativePath: params.relativePath,
      sourceSha256: params.sourceSha256,
      artifactKind: params.artifactKind,
      schemaKind: params.schemaKind,
      formCount: params.forms.length,
      dualMaintenanceMode: "mts-canonical-edn-retained" as const,
      generatedAt: params.generatedAt,
    },
    null,
    2,
  )} as const;`);
  lines.push("");
  lines.push(`export const OSDK_OBJECT_API_NAMES = ${JSON.stringify(params.objectApiNames, null, 2)} as const;`);
  lines.push("");
  if (table) {
    lines.push(`export const ROW_TABLE_METADATA = ${JSON.stringify({
      format: "edn-osdk-jsonl-v1", ...table,
    })} as const;`);
    lines.push("");
    return lines.join("\n");
  }
  lines.push(`export const EDN_KEY_MAPPING = ${JSON.stringify(params.keys, null, 2)} as const;`);
  lines.push("");
  lines.push(`export const EDN_TAGGED_VALUES = ${JSON.stringify(params.taggedValues, null, 2)} as const;`);
  lines.push("");
  lines.push(`export const OSDK_SEED_RECORDS = ${JSON.stringify(params.seedRecords, null, 2)} as const;`);
  lines.push("");
  lines.push(`export const CANONICAL_EDN_FORMS = ${JSON.stringify(params.forms, null, 2)} as const;`);
  lines.push("");
  return lines.join("\n");
}

async function writeDataModule(
  modulePath: string,
  params: ModuleInput,
  sourceBytes: number,
  compactThresholdBytes = COMPACT_THRESHOLD_BYTES,
): Promise<string> {
  let table: { fileName: string; sha256: string; rowCount: number } | undefined;
  if (sourceBytes > compactThresholdBytes) {
    const rows: CompactEdnRow[] = [
      ...params.forms.map((value) => ({ kind: "form" as const, value })),
      ...params.keys.map((value) => ({ kind: "key" as const, value })),
      ...params.taggedValues.map((value) => ({ kind: "tag" as const, value })),
      ...params.seedRecords.map((value) => ({ kind: "seed" as const, value })),
    ];
    const contents = rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
    const tablePath = compactRowTablePath(modulePath);
    table = { fileName: basename(tablePath), sha256: sha256Text(contents), rowCount: rows.length };
    await writeFile(tablePath, contents, "utf8");
  }
  const moduleSrc = renderDataModuleMts(params, table);
  await writeFile(modulePath, moduleSrc, "utf8");
  return moduleSrc;
}

export async function compileTargetOntology(
  workspaceRoot: string,
  ontologyMtsPath: string,
  ontologyJsonPath: string,
): Promise<{ compiled: boolean; error?: string }> {
  const makerBin = join(workspaceRoot, "node_modules/.bin/maker");
  const normalizedRoot = workspaceRoot.endsWith("/") ? workspaceRoot : `${workspaceRoot}/`;
  const isInsideWorkspace = ontologyMtsPath.startsWith(normalizedRoot);
  if (isInsideWorkspace) {
    try {
      await execFileAsync(makerBin, ["-i", ontologyMtsPath, "-o", ontologyJsonPath], {
        cwd: workspaceRoot,
        maxBuffer: 10 * 1024 * 1024,
      });
      return { compiled: true };
    } catch (err) {
      const e = err as { stderr?: string; stdout?: string; message?: string };
      return {
        compiled: false,
        error: (e.stderr || e.stdout || e.message || String(err)).slice(0, 600),
      };
    }
  }

  // When compiling an ad-hoc external path, stage inside workspaceRoot so ESM resolves workspace node_modules/@osdk/maker
  const stageDir = join(workspaceRoot, `.maker-stage-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  try {
    await mkdir(stageDir, { recursive: true });
    const stagedMts = join(stageDir, "ontology.mts");
    await writeFile(stagedMts, await readFile(ontologyMtsPath, "utf8"), "utf8");
    await execFileAsync(makerBin, ["-i", stagedMts, "-o", ontologyJsonPath], {
      cwd: workspaceRoot,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { compiled: true };
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    return {
      compiled: false,
      error: (e.stderr || e.stdout || e.message || String(err)).slice(0, 600),
    };
  } finally {
    const { rm } = await import("node:fs/promises");
    await rm(stageDir, { recursive: true, force: true });
  }
}

export interface ConvertSingleFileOptions {
  readonly ednFilePath: string;
  readonly outDir: string;
  readonly repoId?: string;
  readonly relativePath?: string;
  readonly workspaceRoot?: string;
  readonly compileMaker?: boolean;
  readonly compactThresholdBytes?: number;
}

export async function convertSingleEdnFile(options: ConvertSingleFileOptions): Promise<{
  readonly ontologyPath: string;
  readonly ontologyJsonPath: string;
  readonly modulePath: string;
  readonly makerCompiled: boolean;
  readonly makerError?: string;
  readonly record: GeneratedModuleRecord;
  readonly objectSpecs: readonly InferredObjectSpec[];
}> {
  const decision = classifyCandidatePath(options.ednFilePath);
  if (!decision.allow || decision.kind !== "edn-data") {
    throw new Error(`Refusing to convert excluded/forbidden path (${decision.allow ? decision.kind : decision.reason}): ${options.ednFilePath}`);
  }
  const workspaceRoot = options.workspaceRoot ?? fileURLToPath(new URL(".", import.meta.url));
  const raw = await readFile(options.ednFilePath, "utf8");
  const sourceSha256 = sha256Text(raw);
  const forms = parseEdnAll(raw);
  const stats = inspectEdnStructure(forms);
  const repoId = options.repoId ?? "ad-hoc/single-file";
  const relPath = options.relativePath === undefined
    ? await inferSourceRelativePath(options.ednFilePath)
    : normalizeSourceRelativePath(options.relativePath);
  const usedApiNames = new Set<string>();
  const model = inferOsdkModelFromEdn(repoId, relPath, forms, usedApiNames);
  const generatedAt = new Date().toISOString();

  await mkdir(join(options.outDir, "data"), { recursive: true });
  const moduleFileName = `${sanitizeSegment(relPath.replace(/\.edn$/i, ""))}.osdk.mts`;
  const modulePath = join(options.outDir, "data", moduleFileName);
  const ontologyPath = join(options.outDir, "ontology.mts");
  const ontologyJsonPath = join(options.outDir, "ontology.json");

  const links: InferredLinkSpec[] = model.objects.map((obj, idx) => ({
    apiName: `artifact-to-${toKebabCase(obj.apiName)}-${idx + 1}`,
    oneObjectApiName: "EdnArtifactIndex",
    oneListName: `items${obj.apiName}`,
    manyObjectApiName: obj.apiName,
    manySingleName: "sourceArtifact",
    manyForeignKeyProperty: "artifactId",
  }));

  const ontologySrc = renderTargetOntologyMts(repoId, model.objects, links);
  const moduleSrc = await writeDataModule(modulePath, {
    repoId,
    relativePath: relPath,
    sourceSha256,
    artifactKind: "data-record",
    schemaKind: model.schemaKind,
    generatedAt,
    keys: stats.keys,
    taggedValues: stats.taggedValues,
    objectApiNames: model.objects.map((o) => o.apiName),
    seedRecords: model.seedRecords,
    forms,
  }, Buffer.byteLength(raw), options.compactThresholdBytes);

  await writeFile(ontologyPath, ontologySrc, "utf8");

  let makerCompiled = false;
  let makerError: string | undefined;
  if (options.compileMaker !== false) {
    const res = await compileTargetOntology(workspaceRoot, ontologyPath, ontologyJsonPath);
    makerCompiled = res.compiled;
    makerError = res.error;
  }

  return {
    ontologyPath,
    ontologyJsonPath,
    modulePath,
    makerCompiled,
    ...(makerError ? { makerError } : {}),
    objectSpecs: model.objects,
    record: {
      moduleId: `${repoId}::${relPath}`,
      repoId,
      artifactId: `${repoId}::${relPath}`,
      schemaModelId: `${repoId}::${relPath}`,
      relativePath: relPath,
      sourceAbsolutePath: options.ednFilePath,
      targetPath: modulePath,
      ontologyPath,
      exportName: "CANONICAL_EDN_FORMS",
      recordCount: model.seedRecords.length,
      keyMappingCount: stats.keys.length,
      taggedValueCount: stats.taggedValues.length,
      moduleSha256: sha256Text(moduleSrc),
      sourceSha256,
      dualMaintenanceMode: "mts-canonical-edn-retained",
      generatedAt,
      schemaKind: model.schemaKind,
      entityNamespaces: model.entityNamespaces,
      objectApiNames: model.objects.map((o) => o.apiName),
    },
  };
}

function artifactPriorityScore(a: ScannedArtifact): number {
  switch (a.artifactKind) {
    case "blueprint":
      return 100;
    case "schema":
      return 95;
    case "manifest":
      return 90;
    case "bots-registry":
      return 85;
    case "fleet-config":
      return 80;
    case "catalog":
      return 75;
    case "datascript-tx":
      return 70;
    case "facts":
      return 65;
    case "policy":
      return 60;
    case "data-record":
      return 50;
    case "adr-record":
      return 30;
    default:
      return 10;
  }
}

export interface GeneratePilotOptions {
  readonly inventory: InventoryReport;
  readonly workspaceRoot?: string;
  readonly maxFileBytes?: number;
  readonly maxModulesPerRepo?: number;
  readonly repoIds?: readonly string[];
}

export async function generatePilotPackages(options: GeneratePilotOptions): Promise<GenerationReport> {
  const workspaceRoot = options.workspaceRoot ?? fileURLToPath(new URL(".", import.meta.url));
  const maxFileBytes = options.maxFileBytes ?? 512 * 1024; // 512 KiB per module for snappy pilot builds
  const maxModulesPerRepo = options.maxModulesPerRepo ?? 12;
  const generatedRoot = join(workspaceRoot, "generated");
  await mkdir(generatedRoot, { recursive: true });

  const targetRepos: ScannedRepository[] = options.repoIds
    ? options.inventory.repositories.filter((r) => options.repoIds!.includes(r.repoId))
    : options.inventory.repositories.filter((r) => r.pilotSelected);

  const packages: GeneratedRepoPackage[] = [];

  for (const repo of targetRepos) {
    const repoArtifacts = options.inventory.artifacts
      .filter((a) => a.repoId === repo.repoId && a.format === "edn")
      .sort((a, b) => {
        const diff = artifactPriorityScore(b) - artifactPriorityScore(a);
        if (diff !== 0) return diff;
        return a.relativePath < b.relativePath ? -1 : 1;
      });

    const slug = repo.repoId.replace(/\//g, "__");
    const packageDir = join(generatedRoot, slug);
    const dataDir = join(packageDir, "data");
    await mkdir(dataDir, { recursive: true });

    const usedApiNames = new Set<string>();
    const allObjects: InferredObjectSpec[] = [];
    const modules: GeneratedModuleRecord[] = [];
    const skippedArtifacts: Array<{ artifactId: string; relativePath: string; reason: string }> = [];
    const generatedAt = new Date().toISOString();
    const ontologyPath = join(packageDir, "ontology.mts");
    const ontologyJsonPath = join(packageDir, "ontology.json");

    for (const art of repoArtifacts) {
      if (art.parseStatus === "parse-error" || art.parseStatus === "parse-warning") {
        skippedArtifacts.push({
          artifactId: art.artifactId,
          relativePath: art.relativePath,
          reason: `${art.parseStatus}: ${art.parseMessage}`,
        });
        continue;
      }
      if (art.sizeBytes > maxFileBytes) {
        skippedArtifacts.push({
          artifactId: art.artifactId,
          relativePath: art.relativePath,
          reason: `size ${art.sizeBytes}B exceeds pilot ceiling ${maxFileBytes}B`,
        });
        continue;
      }
      if (modules.length >= maxModulesPerRepo) {
        skippedArtifacts.push({
          artifactId: art.artifactId,
          relativePath: art.relativePath,
          reason: `deferred beyond pilot top-${maxModulesPerRepo} cap (covered in Wave rollout)`,
        });
        continue;
      }

      const decision = classifyCandidatePath(art.absolutePath);
      if (!decision.allow || decision.kind !== "edn-data") {
        skippedArtifacts.push({
          artifactId: art.artifactId,
          relativePath: art.relativePath,
          reason: `excluded by guard (${decision.allow ? decision.kind : decision.reason})`,
        });
        continue;
      }

      const raw = await readFile(art.absolutePath, "utf8");
      const sourceSha256 = sha256Text(raw);
      const forms = parseEdnAll(raw);
      const stats = inspectEdnStructure(forms);
      const sourceRelativePath = normalizeSourceRelativePath(art.relativePath);
      const model = inferOsdkModelFromEdn(repo.repoId, sourceRelativePath, forms, usedApiNames);

      allObjects.push(...model.objects);

      const moduleFileName = `${sanitizeSegment(sourceRelativePath.replace(/\.edn$/i, ""))}.osdk.mts`;
      const targetPath = join(dataDir, moduleFileName);
      const moduleSrc = await writeDataModule(targetPath, {
        repoId: repo.repoId,
        relativePath: sourceRelativePath,
        sourceSha256,
        artifactKind: art.artifactKind,
        schemaKind: model.schemaKind,
        generatedAt,
        keys: stats.keys,
        taggedValues: stats.taggedValues,
        objectApiNames: model.objects.map((o) => o.apiName),
        seedRecords: model.seedRecords,
        forms,
      }, Buffer.byteLength(raw));

      modules.push({
        moduleId: art.artifactId,
        repoId: repo.repoId,
        artifactId: art.artifactId,
        schemaModelId: art.artifactId,
        relativePath: sourceRelativePath,
        sourceAbsolutePath: art.absolutePath,
        targetPath,
        ontologyPath,
        exportName: "CANONICAL_EDN_FORMS",
        recordCount: model.seedRecords.length,
        keyMappingCount: stats.keys.length,
        taggedValueCount: stats.taggedValues.length,
        moduleSha256: sha256Text(moduleSrc),
        sourceSha256,
        dualMaintenanceMode: "mts-canonical-edn-retained",
        generatedAt,
        schemaKind: model.schemaKind,
        entityNamespaces: model.entityNamespaces,
        objectApiNames: model.objects.map((o) => o.apiName),
      });
    }

    const links: InferredLinkSpec[] = allObjects.map((obj, idx) => ({
      apiName: `artifact-to-${toKebabCase(obj.apiName)}-${idx + 1}`,
      oneObjectApiName: "EdnArtifactIndex",
      oneListName: `items${obj.apiName}`,
      manyObjectApiName: obj.apiName,
      manySingleName: "sourceArtifact",
      manyForeignKeyProperty: "artifactId",
    }));

    const ontologySrc = renderTargetOntologyMts(repo.repoId, allObjects, links);
    await writeFile(ontologyPath, ontologySrc, "utf8");

    const indexPath = join(packageDir, "index.mts");
    const indexLines: string[] = [
      `// Generated pilot OSDK barrel for ${repo.repoId}`,
      `export const PILOT_PACKAGE_METADATA = ${JSON.stringify(
        {
          repoId: repo.repoId,
          scopeGroup: repo.scopeGroup,
          generatedAt,
          moduleCount: modules.length,
          objectCount: allObjects.length,
          linkCount: links.length,
          dualMaintenanceMode: "mts-canonical-edn-retained",
        },
        null,
        2,
      )} as const;`,
      `export const GENERATED_MODULE_PATHS = ${JSON.stringify(
        modules.map((m) => relative(packageDir, m.targetPath)),
        null,
        2,
      )} as const;`,
      "",
    ];
    await writeFile(indexPath, indexLines.join("\n"), "utf8");

    const compileRes = await compileTargetOntology(workspaceRoot, ontologyPath, ontologyJsonPath);

    packages.push({
      repoId: repo.repoId,
      packageDir,
      ontologyPath,
      ontologyJsonPath,
      indexPath,
      makerCompiled: compileRes.compiled,
      ...(compileRes.error ? { makerError: compileRes.error } : {}),
      objectSpecs: allObjects,
      linkSpecs: links,
      modules,
      skippedArtifacts,
    });
  }

  const report: GenerationReport = {
    generatedAt: new Date().toISOString(),
    workspaceRoot,
    maxFileBytes,
    maxModulesPerRepo,
    totals: {
      packagesGenerated: packages.length,
      packagesMakerCompiled: packages.filter((p) => p.makerCompiled).length,
      modulesGenerated: packages.reduce((acc, p) => acc + p.modules.length, 0),
      objectSpecsGenerated: packages.reduce((acc, p) => acc + p.objectSpecs.length, 0),
      linksGenerated: packages.reduce((acc, p) => acc + p.linkSpecs.length, 0),
      skippedArtifactsCount: packages.reduce((acc, p) => acc + p.skippedArtifacts.length, 0),
    },
    packages,
  };

  await mkdir(join(workspaceRoot, "reports"), { recursive: true });
  await writeFile(
    join(workspaceRoot, "reports/generation-report.json"),
    JSON.stringify(report, null, 2) + "\n",
    "utf8",
  );

  return report;
}
