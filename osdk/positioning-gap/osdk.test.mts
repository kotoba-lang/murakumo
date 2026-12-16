import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { positioningData as data } from "./data.mts";
import { AREAS, GAP_SCORE, PRODUCTS, REVERSIBILITY, chainTo, computeGap, criticalPath, renderJson, renderMarkdown, splitSummary } from "./functions.mts";
import { LINK_SPECS, MULTI_REF_SPECS, OBJECT_SPECS, type ObjectSpec } from "./schema.mts";
import type { MigrationStep } from "./types.mts";

const here = import.meta.dirname;
const root = resolve(here, "..", "..");
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const coll = (apiName: string) => (data as unknown as Record<string, Record<string, unknown>[]>)[OBJECT_SPECS.find((s) => s.apiName === apiName)!.collection];
const pkOf = (apiName: string) => OBJECT_SPECS.find((s) => s.apiName === apiName)!.primaryKey;

function checkType(spec: ObjectSpec, obj: Record<string, unknown>): void {
  assert.deepEqual(Object.keys(obj).sort(), Object.keys(spec.properties).sort(), `${spec.apiName} keys`);
  for (const [name, p] of Object.entries(spec.properties)) {
    const v = obj[name];
    const values = p.array ? (assert.ok(Array.isArray(v), `${spec.apiName}.${name} array`), v as unknown[]) : [v];
    for (const x of values) {
      if (p.type === "string") assert.ok(typeof x === "string" && x.length > 0, `${spec.apiName}.${name}`);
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
      const objs = coll(spec.apiName);
      assert.ok(objs.length > 0, spec.apiName);
      for (const o of objs) checkType(spec, o);
      const keys = objs.map((o) => o[spec.primaryKey]);
      assert.equal(new Set(keys).size, keys.length, `${spec.apiName} primary keys unique`);
    }
  });

  it("keep every foreign key and array reference resolvable", () => {
    for (const [name, from, fk, to] of LINK_SPECS) {
      const targets = new Set(coll(to).map((o) => o[pkOf(to)]));
      for (const o of coll(from)) assert.ok(targets.has(o[fk]), `${name}: ${String(o[fk])}`);
    }
    for (const [from, prop, to] of MULTI_REF_SPECS) {
      const targets = new Set(coll(to).map((o) => o[pkOf(to)]));
      for (const o of coll(from)) for (const id of o[prop] as string[]) assert.ok(targets.has(id), `${from}.${prop}: ${id}`);
    }
  });

  it("use only the declared enums", () => {
    for (const r of data.requirements) assert.ok(AREAS.includes(r.area), r.requirementId);
    for (const a of data.assessments) assert.ok(a.status in GAP_SCORE, a.assessmentId);
    for (const x of [...data.facts.map((f) => f.status), ...data.assessments.map((a) => a.evidenceStatus), ...data.targets.map((t) => t.status), ...data.referenceFeatures.map((f) => f.status), ...data.steps.map((s) => s.effortStatus)])
      assert.ok(x === "observed" || x === "hypothesis", x);
    for (const c of data.components) assert.ok(["keep", "move", "retire"].includes(c.disposition), c.componentId);
    for (const t of data.targets) assert.ok(["shipped", "partial", "proposed", "none"].includes(t.amuSupport), t.targetId);
  });

  it("assess every requirement exactly once, with the gap score its status implies", () => {
    assert.equal(data.assessments.length, data.requirements.length);
    for (const r of data.requirements) assert.equal(data.assessments.filter((a) => a.requirementId === r.requirementId).length, 1, r.requirementId);
    for (const a of data.assessments) {
      assert.equal(a.gapScore, GAP_SCORE[a.status], a.assessmentId);
      assert.ok(a.factIds.length > 0, `${a.assessmentId} rests on at least one fact`);
      if (a.status !== "met") assert.ok(a.blockingStepIds.length > 0, `${a.assessmentId}: an open gap names the steps that close it`);
    }
  });

  it("cover every area and every Ollama-like feature", () => {
    for (const area of AREAS) assert.ok(data.requirements.some((r) => r.area === area), area);
    for (const f of data.referenceFeatures) assert.ok(data.requirements.some((r) => r.referenceFeatureIds.includes(f.featureId)), f.featureId);
  });

  it("estimate effort only as a hypothesis, and gate owner-only steps explicitly", () => {
    for (const s of data.steps) {
      assert.equal(s.effortStatus, "hypothesis", s.stepId);
      assert.ok(s.effortDays >= 0, s.stepId);
      assert.equal(typeof s.requiresOwner, "boolean", s.stepId);
    }
  });

  it("order steps so each dependency has a lower ordinal", () => {
    const ord = new Map(data.steps.map((s) => [s.stepId, s.ordinal]));
    for (const s of data.steps) for (const d of s.dependsOn) assert.ok(ord.get(d)! < s.ordinal, `${d} before ${s.stepId}`);
  });

  it("record the fleet placement decision", () => {
    assert.equal(data.positioning.length, 1);
    assert.match(data.positioning[0].fleetPlacement, /cloud-murakumo/);
    assert.match(data.positioning[0].fleetPlacement, /app-itonami-yamata/);
    assert.equal(data.positioning[0].referenceProduct, "Ollama");
  });
});

describe("product split", () => {
  it("has exactly kusanagi, murakumo and yamata, each with a naming origin and a repository", () => {
    assert.deepEqual(data.products.map((p) => p.productId), PRODUCTS);
    for (const p of data.products) {
      assert.ok(p.repos.length > 0 && p.namingOrigin.length > 0, p.productId);
      assert.match(p.ownerDirectiveRef, /item 1185/);
    }
    assert.match(data.products.find((p) => p.productId === "kusanagi")!.namesake, /草薙剣/);
    assert.match(data.products.find((p) => p.productId === "murakumo")!.namesake, /天叢雲剣/);
    assert.match(data.products.find((p) => p.productId === "yamata")!.namesake, /八岐大蛇/);
  });

  it("puts every component in one product, the engine in kusanagi and the router in yamata", () => {
    const by = new Map(data.components.map((c) => [c.componentId, c.productId]));
    for (const c of data.components) assert.ok(PRODUCTS.includes(c.productId), c.componentId);
    for (const id of ["c-kotoba-engine", "c-bench", "c-hand-msl", "c-engine-docs", "c-osdk-ontologies"]) assert.equal(by.get(id), "kusanagi", id);
    for (const id of ["c-cljk-control-plane", "c-decision-oracles", "c-infer-edn", "c-adrs", "c-cloud-fleet-ontology", "c-app-osdk"]) assert.equal(by.get(id), "murakumo", id);
    for (const id of ["c-ts-router", "c-dan-supervisor"]) assert.equal(by.get(id), "yamata", id);
    const split = splitSummary(data);
    assert.equal(PRODUCTS.reduce((a, p) => a + split.componentsByProduct[p], 0), data.components.length);
  });

  it("keeps requirement ids stable across the rename", () => {
    for (const r of data.requirements) assert.equal(r.positioningId, "kusanagi-2026-12", r.requirementId);
    for (const id of ["r-role-engine", "r-role-fleet-layer", "r-api-openai", "r-mm-cli", "r-pkg-release"]) assert.ok(data.requirements.some((r) => r.requirementId === id), id);
  });

  it("gives every plan step a reversibility and a rollback, and gates irreversible steps on the owner", () => {
    for (const s of data.repoPlan) {
      assert.ok(REVERSIBILITY.includes(s.reversibility), s.planStepId);
      if (s.reversibility === "irreversible") assert.equal(s.requiresOwner, true, s.planStepId);
      else assert.notEqual(s.rollback, "none", s.planStepId);
    }
    const ord = new Map(data.repoPlan.map((s) => [s.planStepId, s.ordinal]));
    for (const s of data.repoPlan) for (const d of s.dependsOn) assert.ok(ord.get(d)! < s.ordinal, `${d} before ${s.planStepId}`);
  });

  it("gates the engine move on the E4 worker's PR", () => {
    const mv = data.repoPlan.find((s) => s.planStepId === "rp-move-engine")!;
    assert.match(mv.gate, /item 1182/);
    assert.ok(!splitSummary(data).runnableNow.includes("rp-move-engine") || mv.status !== "gated");
  });

  it("refuses an irreversible step without an owner gate", () => {
    const bad = structuredClone(data);
    bad.repoPlan[0].reversibility = "irreversible";
    bad.repoPlan[0].requiresOwner = false;
    assert.throws(() => splitSummary(bad), /irreversible/);
  });

  it("records why the control plane stays in kotoba-lang/murakumo", () => {
    const dcp = data.repoDecisions.find((x) => x.decisionId === "d-control-plane-home")!;
    assert.equal(dcp.evidenceStatus, "observed");
    assert.ok(dcp.evidence.includes("f-cloud-consumes-murakumo"));
    assert.equal(data.components.find((c) => c.componentId === "c-cljk-control-plane")!.disposition, "keep");
  });
});

describe("gap function", () => {
  const step = (stepId: string, ordinal: number, dependsOn: string[], effortDays: number, status: MigrationStep["status"] = "not-started"): MigrationStep => ({
    stepId, ordinal, title: stepId, repo: "r", dependsOn, effortDays, effortStatus: "hypothesis", status, requiresOwner: false, acceptance: "a",
  });

  it("finds the longest chain, costs done steps 0, and reports slack", () => {
    const cp = criticalPath([step("a", 1, [], 5, "done"), step("b", 2, ["a"], 3), step("c", 3, ["a"], 7), step("d", 4, ["b", "c"], 2)]);
    assert.deepEqual(cp.order, ["a", "b", "c", "d"]);
    assert.deepEqual(cp.path, ["c", "d"]);
    assert.equal(cp.lengthDays, 9);
    assert.equal(cp.remainingEffortDays, 12);
    assert.equal(cp.schedule.find((s) => s.stepId === "b")!.slack, 4);
    assert.equal(cp.schedule.find((s) => s.stepId === "c")!.slack, 0);
    assert.deepEqual(chainTo(cp, "b"), ["b"]);
  });

  it("refuses a cycle and an unknown dependency", () => {
    assert.throws(() => criticalPath([step("a", 1, ["b"], 1), step("b", 2, ["a"], 1)]), /cycle/);
    assert.throws(() => criticalPath([step("a", 1, ["zz"], 1)]), /unknown/);
  });

  it("computes coverage as the weighted mean of (1 - gap)", () => {
    const g = computeGap(data);
    const w = data.requirements.reduce((a, r) => a + r.weight, 0);
    const byReq = new Map(data.assessments.map((a) => [a.requirementId, a.gapScore]));
    const expected = Math.round((1000 * data.requirements.reduce((a, r) => a + r.weight * (1 - byReq.get(r.requirementId)!), 0)) / w) / 10;
    assert.equal(g.overallFitPct, expected);
    assert.equal(g.areas.reduce((a, x) => a + x.requirements, 0), data.requirements.length);
    assert.ok(g.criticalMet <= g.criticalTotal);
    assert.equal(g.releasePath.at(-1), "s-release");
  });

  it("is deterministic", () => {
    assert.equal(renderJson(data), renderJson(structuredClone(data)));
    assert.equal(renderMarkdown(data), renderMarkdown(structuredClone(data)));
  });
});

describe("report", () => {
  it("renders the committed tables byte for byte", () => {
    assert.equal(readFileSync(join(root, "docs", "positioning-gap.md"), "utf8"), renderMarkdown(data));
    assert.equal(readFileSync(join(root, "docs", "positioning-gap.json"), "utf8"), renderJson(data));
  });

  it("makes no superlative or speed claim in words", () => {
    const md = renderMarkdown(data);
    assert.doesNotMatch(md, /\b(fastest|blazing|world[- ]class|state[- ]of[- ]the[- ]art|best[- ]in[- ]class|faster than|outperform|tok\/s)/i);
  });

  it("names no port 8788 and no *.gftd.* host", () => {
    const json = renderJson(data);
    assert.doesNotMatch(json, /8788|\.gftd\./);
  });

  it("adds no .sh or .mjs file to this package", () => {
    const files = execFileSync("git", ["ls-files", "--others", "--cached", "--exclude-standard", "."], { cwd: here, encoding: "utf8" }).split("\n");
    assert.deepEqual(files.filter((f) => /\.(sh|mjs)$/.test(f)), []);
  });
});

describe("Kotoba OaC companion", () => {
  it("declares every ObjectType and only schema properties as required", () => {
    const oac = readFileSync(join(here, "ontology.oac.kotoba"), "utf8");
    for (const spec of OBJECT_SPECS) {
      const m = oac.match(new RegExp(`\\(class :positioning-gap/${spec.apiName}\\b[\\s\\S]*?\\(:required \\[([^\\]]*)\\]`));
      assert.ok(m, spec.apiName);
      const required = [...m[1].matchAll(/:positioning-gap\/(\w+)/g)].map((x) => x[1]);
      for (const r of required) assert.ok(r in spec.properties, `${spec.apiName}.${r}`);
      assert.ok(oac.includes(`(:primary-key :positioning-gap/${spec.primaryKey})`), spec.apiName);
    }
    for (const [name] of LINK_SPECS) assert.ok(oac.includes(`(relation :positioning-gap/${name}`), name);
    assert.ok(oac.includes("(function :positioning-gap/computeGap"), "computeGap function declared");
  });
});
