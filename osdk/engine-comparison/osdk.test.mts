import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { rawSha256Sums } from "./raw-digest.mts";
import { PROBE_RAW_SHA256, ontologyData as data } from "./data.mts";
import { renderJson, renderMarkdown, scoreEngine } from "./functions.mts";
import { LINK_SPECS, OBJECT_SPECS, type ObjectSpec } from "./schema.mts";
import type { OntologyData } from "./types.mts";

const here = import.meta.dirname;
const root = resolve(here, "..", "..");

const collections: Record<string, unknown[]> = {
  InferenceEngine: data.engines,
  Dimension: data.dimensions,
  EngineAssessment: data.assessments,
  BenchmarkRun: data.benchmarks,
  MurakumoGeneration: data.generations,
  ImplementationVariant: data.variants,
  DesignDecision: data.decisions,
  RefactorEvent: data.refactors,
  CurrentStateFact: data.facts,
};

const STATUSES = new Set(["observed", "hypothesis", "refuted", "resolved"]);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

function checkType(spec: ObjectSpec, obj: Record<string, unknown>): void {
  assert.deepEqual(Object.keys(obj).sort(), Object.keys(spec.properties).sort(), `${spec.apiName} keys`);
  for (const [name, p] of Object.entries(spec.properties)) {
    const v = obj[name];
    if (v === null) {
      assert.ok(p.nullable, `${spec.apiName}.${name} is null but not nullable`);
      continue;
    }
    const values = p.array ? (assert.ok(Array.isArray(v), `${spec.apiName}.${name} array`), v as unknown[]) : [v];
    for (const x of values) {
      if (p.type === "string") assert.equal(typeof x, "string", `${spec.apiName}.${name}`);
      if (p.type === "integer") assert.ok(Number.isInteger(x), `${spec.apiName}.${name}`);
      if (p.type === "double") assert.equal(typeof x, "number", `${spec.apiName}.${name}`);
      if (p.type === "boolean") assert.equal(typeof x, "boolean", `${spec.apiName}.${name}`);
      if (p.type === "timestamp") assert.match(String(x), ISO, `${spec.apiName}.${name}`);
    }
  }
}

describe("ontology objects", () => {
  it("match the declared ObjectType schema, with unique primary keys", () => {
    for (const spec of OBJECT_SPECS) {
      const objs = collections[spec.apiName] as Record<string, unknown>[];
      assert.ok(objs.length > 0, spec.apiName);
      for (const o of objs) checkType(spec, o);
      const keys = objs.map((o) => o[spec.primaryKey]);
      assert.equal(new Set(keys).size, keys.length, `${spec.apiName} primary keys unique`);
    }
  });

  it("keep every foreign key resolvable", () => {
    for (const [name, from, fk, to] of LINK_SPECS) {
      const pk = OBJECT_SPECS.find((s) => s.apiName === to)!.primaryKey;
      const targets = new Set((collections[to] as Record<string, unknown>[]).map((o) => o[pk]));
      for (const o of collections[from] as Record<string, unknown>[]) assert.ok(targets.has(o[fk]), `${name}: ${String(o[fk])}`);
    }
    const variantIds = new Set(data.variants.map((v) => v.variantId));
    for (const e of data.engines) for (const id of e.variantIds) assert.ok(variantIds.has(id), id);
    for (const d of data.decisions) for (const id of d.variantIds) assert.ok(variantIds.has(id), id);
    for (const r of data.refactors) if (r.fromVariantId) assert.ok(variantIds.has(r.fromVariantId), r.fromVariantId);
  });

  it("assess every engine on every dimension exactly once, 0..5", () => {
    assert.equal(data.assessments.length, data.engines.length * data.dimensions.length);
    for (const a of data.assessments) {
      assert.ok(a.score >= 0 && a.score <= 5, a.assessmentId);
      assert.ok(STATUSES.has(a.status), a.assessmentId);
      assert.ok(a.evidenceRef.length > 0 && a.note.length > 0, a.assessmentId);
    }
  });

  it("use only the four evidence statuses everywhere", () => {
    for (const x of [...data.engines.map((e) => e.identityStatus), ...data.benchmarks.map((b) => b.status), ...data.variants.map((v) => v.servesLiveFleetStatus), ...data.refactors.map((r) => r.status), ...data.facts.map((f) => f.status)]) {
      assert.ok(STATUSES.has(x), x);
    }
  });

  it("claim a variant serves the live fleet only with observed evidence", () => {
    for (const v of data.variants) if (v.servesLiveFleet && v.servesLiveFleetStatus !== "observed") {
      assert.ok(v.servesLiveFleetStatus === "hypothesis", v.variantId);
    }
    const live = data.variants.filter((v) => v.servesLiveFleet && v.servesLiveFleetStatus === "observed").map((v) => v.variantId);
    assert.ok(live.includes("v-ts-fleet-router"));
    assert.ok(!live.includes("v-kotoba-metal-engine"));
  });

  it("key design decisions by repo:path", () => {
    for (const d of data.decisions) assert.match(d.decisionKey, /^[\w.-]+\/[\w.-]+:.+/, d.decisionKey);
    for (const v of data.variants) assert.match(v.repoPath, /^[^:]+:.+/, v.repoPath);
  });

  it("put every variant in one product of the split, the Kotoba engine in kusanagi", () => {
    for (const v of data.variants) assert.ok(["kusanagi", "murakumo", "yamata"].includes(v.productId), v.variantId);
    assert.equal(data.variants.find((v) => v.variantId === "v-kotoba-metal-engine")!.productId, "kusanagi");
    assert.equal(data.variants.find((v) => v.variantId === "v-ts-fleet-router")!.productId, "yamata");
    assert.equal(data.variants.find((v) => v.variantId === "v-orca-gateway")!.productId, "yamata");
  });
});

describe("AWAI-18 benchmark rules", () => {
  it("give observed same-host and fleet-live runs a raw-data hash and reproduction steps", () => {
    for (const b of data.benchmarks) {
      assert.ok(b.reproductionStepsUrl.length > 0, b.benchmarkId);
      if (b.status === "observed" && (b.comparability === "same-host" || b.comparability === "fleet-live")) {
        assert.match(b.rawDataSha256 ?? "", /^[0-9a-f]{64}$/, b.benchmarkId);
      }
    }
  });

  it("pin the fleet probe's raw data by the hash in the ontology", () => {
    const listing = rawSha256Sums(join(root, "bench", "results", "2026-12-16-murakumo-fleet-probe"));
    assert.equal(createHash("sha256").update(listing).digest("hex"), PROBE_RAW_SHA256);
    assert.equal(readFileSync(join(root, "bench", "results", "2026-12-16-murakumo-fleet-probe", "raw.sha256sums"), "utf8"), listing);
  });

  it("match published same-host numbers to bench/published/index.json", () => {
    const index = JSON.parse(readFileSync(join(root, "bench", "published", "index.json"), "utf8")) as {
      benchmarks: { benchmarkId: string; rawDataSha256: string; metrics: Record<string, number> }[];
    };
    for (const b of data.benchmarks.filter((x) => x.comparability === "same-host")) {
      const id = b.benchmarkId.split(":")[0];
      const pub = index.benchmarks.find((p) => p.benchmarkId === id);
      assert.ok(pub, id);
      assert.equal(b.rawDataSha256, pub.rawDataSha256, id);
      const value = b.decodeTokPerSec ?? b.prefillTokPerSec;
      assert.ok(Object.values(pub.metrics).includes(value as number), `${b.benchmarkId}: ${value}`);
    }
  });

  it("render no speed claims in words", () => {
    const md = renderMarkdown(data);
    assert.doesNotMatch(md, /\b(fastest|blazing|world[- ]class|state[- ]of[- ]the[- ]art|best[- ]in[- ]class|faster than|outperform)/i);
  });
});

describe("functions", () => {
  it("leave refuted cells out and report the observed share", () => {
    const fixture: OntologyData = {
      ...data,
      engines: [data.engines[0]],
      dimensions: [
        { dimensionId: "a", kind: "capability", name: "a", rubric: "r", weight: 1 },
        { dimensionId: "b", kind: "capability", name: "b", rubric: "r", weight: 3 },
        { dimensionId: "c", kind: "maturity", name: "c", rubric: "r", weight: 1 },
      ],
      assessments: [
        { assessmentId: "1", engineId: data.engines[0].engineId, dimensionId: "a", score: 1, status: "observed", evidenceKind: "inference", evidenceRef: "x", observedAt: data.asOf, note: "n" },
        { assessmentId: "2", engineId: data.engines[0].engineId, dimensionId: "b", score: 5, status: "hypothesis", evidenceKind: "inference", evidenceRef: "x", observedAt: data.asOf, note: "n" },
        { assessmentId: "3", engineId: data.engines[0].engineId, dimensionId: "c", score: 4, status: "refuted", evidenceKind: "inference", evidenceRef: "x", observedAt: data.asOf, note: "n" },
      ],
    };
    const s = scoreEngine(fixture, data.engines[0].engineId);
    assert.equal(s.capability, 4); // (1*1 + 5*3) / 4
    assert.equal(s.capabilityObservedOnly, 1);
    assert.equal(s.maturity, 0);
    assert.equal(s.refutedCells, 1);
    assert.equal(s.observedShare, 0.33);
  });

  it("render the committed tables byte for byte", () => {
    assert.equal(readFileSync(join(root, "docs", "engine-comparison.md"), "utf8"), renderMarkdown(data));
    assert.equal(readFileSync(join(root, "docs", "engine-comparison.json"), "utf8"), renderJson(data));
  });
});

describe("Kotoba OaC companion", () => {
  it("declares every ObjectType and only schema properties as required", () => {
    const oac = readFileSync(join(here, "ontology.oac.kotoba"), "utf8");
    for (const spec of OBJECT_SPECS) {
      const m = oac.match(new RegExp(`\\(class :engine-comparison/${spec.apiName}\\b[\\s\\S]*?\\(:required \\[([^\\]]*)\\]`));
      assert.ok(m, spec.apiName);
      const required = [...m[1].matchAll(/:engine-comparison\/(\w+)/g)].map((x) => x[1]);
      for (const r of required) assert.ok(r in spec.properties, `${spec.apiName}.${r}`);
      assert.ok(oac.includes(`(:primary-key :engine-comparison/${spec.primaryKey})`), spec.apiName);
    }
    for (const [name] of LINK_SPECS) assert.ok(oac.includes(`(relation :engine-comparison/${name}`), name);
  });
});
