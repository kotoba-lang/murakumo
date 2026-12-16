/**
 * Deterministic Functions over the positioning ontology: per-requirement gap,
 * per-area coverage, overall fit, the migration critical path, and the
 * Markdown + JSON report. Same input, same bytes out; nothing here reads the
 * clock or the network.
 */
import { GAP_SCORE } from "./gap-score.mts";
import type { GapStatus, MigrationStep, PositioningData, ProductId, RepoPlanStep, RequirementArea, Reversibility } from "./types.mts";

export { GAP_SCORE };

export const AREAS: RequirementArea[] = ["role", "api", "model-mgmt", "language", "toolchain", "hw-target", "wasm-target", "ops", "packaging"];
const STATUSES: GapStatus[] = ["met", "partial", "missing", "conflicting"];

const round1 = (x: number): number => Math.round(x * 10) / 10;

export interface RequirementGap {
  requirementId: string;
  area: RequirementArea;
  title: string;
  status: GapStatus;
  gapScore: number;
  weight: number;
  critical: boolean;
  evidenceStatus: string;
  blockingStepIds: string[];
  /** Earliest finish (days from now, estimate) of the last step blocking it; 0 when met. */
  earliestMetDay: number;
}

export interface AreaCoverage {
  area: RequirementArea;
  requirements: number;
  weight: number;
  coveragePct: number;
  counts: Record<GapStatus, number>;
}

export interface StepSchedule {
  stepId: string;
  earliestStart: number;
  earliestFinish: number;
  slack: number;
  critical: boolean;
  /** The dependency that sets earliestStart (null when it starts at 0). */
  drivenBy: string | null;
}

export interface CriticalPath {
  order: string[];
  path: string[];
  lengthDays: number;
  remainingEffortDays: number;
  schedule: StepSchedule[];
}

export interface GapReport {
  overallFitPct: number;
  observedOnlyFitPct: number | null;
  criticalMet: number;
  criticalTotal: number;
  statusCounts: Record<GapStatus, number>;
  areas: AreaCoverage[];
  requirements: RequirementGap[];
  criticalPath: CriticalPath;
  /** Chain that sets the first full release (s-release) and its estimated day. */
  releasePath: string[];
  releaseDay: number;
}

function coverage(items: { gapScore: number; weight: number }[]): number | null {
  const w = items.reduce((a, x) => a + x.weight, 0);
  return w > 0 ? round1((100 * items.reduce((a, x) => a + x.weight * (1 - x.gapScore), 0)) / w) : null;
}

const zeroCounts = (): Record<GapStatus, number> => ({ met: 0, partial: 0, missing: 0, conflicting: 0 });

/**
 * Topological order (Kahn; ties broken by ordinal) and the longest path by
 * effortDays over the step DAG. On a DAG the longest path is Dijkstra over
 * negated weights; the topological sweep computes it in one pass. Done steps
 * cost 0. Throws on a cycle or an unknown dependency.
 */
export function criticalPath(steps: MigrationStep[]): CriticalPath {
  const byId = new Map(steps.map((s) => [s.stepId, s]));
  const indeg = new Map(steps.map((s) => [s.stepId, 0]));
  const next = new Map<string, string[]>(steps.map((s) => [s.stepId, []]));
  for (const s of steps)
    for (const d of s.dependsOn) {
      if (!byId.has(d)) throw new Error(`${s.stepId} depends on unknown step ${d}`);
      indeg.set(s.stepId, indeg.get(s.stepId)! + 1);
      next.get(d)!.push(s.stepId);
    }
  const ready = steps.filter((s) => indeg.get(s.stepId) === 0).map((s) => s.stepId);
  const order: string[] = [];
  const byOrdinal = (a: string, b: string) => byId.get(a)!.ordinal - byId.get(b)!.ordinal;
  while (ready.length) {
    ready.sort(byOrdinal);
    const id = ready.shift()!;
    order.push(id);
    for (const n of next.get(id)!) {
      indeg.set(n, indeg.get(n)! - 1);
      if (indeg.get(n) === 0) ready.push(n);
    }
  }
  if (order.length !== steps.length) throw new Error(`cycle among: ${steps.filter((s) => !order.includes(s.stepId)).map((s) => s.stepId).join(", ")}`);

  const cost = (id: string) => (byId.get(id)!.status === "done" ? 0 : byId.get(id)!.effortDays);
  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  const pred = new Map<string, string | null>();
  for (const id of order) {
    let start = 0;
    let p: string | null = null;
    for (const d of [...byId.get(id)!.dependsOn].sort(byOrdinal)) {
      if (ef.get(d)! > start) {
        start = ef.get(d)!;
        p = d;
      }
    }
    es.set(id, start);
    ef.set(id, start + cost(id));
    pred.set(id, p);
  }
  const lengthDays = Math.max(0, ...order.map((id) => ef.get(id)!));
  // latest finish, backwards
  const lf = new Map<string, number>();
  for (const id of [...order].reverse()) {
    const succ = next.get(id)!;
    lf.set(id, succ.length ? Math.min(...succ.map((n) => lf.get(n)! - cost(n))) : lengthDays);
  }
  let end = order.filter((id) => ef.get(id) === lengthDays).sort(byOrdinal)[0];
  const path: string[] = [];
  while (end) {
    path.unshift(end);
    end = pred.get(end) ?? "";
  }
  const onPath = new Set(path);
  return {
    order,
    path,
    lengthDays,
    remainingEffortDays: order.reduce((a, id) => a + cost(id), 0),
    schedule: order.map((id) => ({
      stepId: id,
      earliestStart: es.get(id)!,
      earliestFinish: ef.get(id)!,
      slack: lf.get(id)! - ef.get(id)!,
      critical: onPath.has(id),
      drivenBy: pred.get(id) ?? null,
    })),
  };
}

/** The chain of driving dependencies that ends at one step (its own critical path). */
export function chainTo(cp: CriticalPath, stepId: string): string[] {
  const by = new Map(cp.schedule.map((s) => [s.stepId, s]));
  if (!by.has(stepId)) throw new Error(`unknown step ${stepId}`);
  const chain: string[] = [];
  for (let id: string | null = stepId; id; id = by.get(id)!.drivenBy) chain.unshift(id);
  return chain;
}

export const RELEASE_STEP = "s-release";

export const PRODUCTS: ProductId[] = ["kusanagi", "murakumo", "yamata"];
export const REVERSIBILITY: Reversibility[] = ["reversible", "reversible-with-cost", "irreversible"];

export interface SplitSummary {
  /** Components per product. */
  componentsByProduct: Record<ProductId, number>;
  /** Repo plan steps per reversibility class. */
  planByReversibility: Record<Reversibility, number>;
  /** Plan steps in execution order (dependencies first, ties by ordinal). */
  planOrder: string[];
  /** Steps that may run now: not done, every dependency done, gate not naming another worker. */
  runnableNow: string[];
  /** Irreversible or owner-gated steps; the agent does not run these on its own. */
  ownerGated: string[];
}

/**
 * Order and classify the repository split plan. Refuses a dependency on an
 * unknown step, a dependency with a higher ordinal, and an irreversible step
 * that is not owner-gated (fail closed).
 */
export function splitSummary(data: PositioningData): SplitSummary {
  const byId = new Map(data.repoPlan.map((s) => [s.planStepId, s]));
  for (const s of data.repoPlan) {
    for (const d of s.dependsOn) {
      const dep = byId.get(d);
      if (!dep) throw new Error(`${s.planStepId} depends on unknown plan step ${d}`);
      if (dep.ordinal >= s.ordinal) throw new Error(`${s.planStepId} depends on later plan step ${d}`);
    }
    if (s.reversibility === "irreversible" && !s.requiresOwner) throw new Error(`${s.planStepId} is irreversible but not owner-gated`);
    if (s.reversibility !== "irreversible" && (s.rollback === "none" || s.rollback.length === 0)) throw new Error(`${s.planStepId} has no rollback`);
  }
  const componentsByProduct = Object.fromEntries(PRODUCTS.map((p) => [p, data.components.filter((c) => c.productId === p).length])) as Record<ProductId, number>;
  const planByReversibility = Object.fromEntries(REVERSIBILITY.map((r) => [r, data.repoPlan.filter((s) => s.reversibility === r).length])) as Record<Reversibility, number>;
  const planOrder = [...data.repoPlan].sort((a, b) => a.ordinal - b.ordinal).map((s) => s.planStepId);
  const done = (id: string) => byId.get(id)!.status === "done";
  const runnableNow = planOrder.filter((id) => {
    const s = byId.get(id)! as RepoPlanStep;
    return s.status !== "done" && s.status !== "gated" && !s.requiresOwner && s.dependsOn.every(done);
  });
  const ownerGated = planOrder.filter((id) => byId.get(id)!.requiresOwner);
  return { componentsByProduct, planByReversibility, planOrder, runnableNow, ownerGated };
}

export function computeGap(data: PositioningData): GapReport {
  const byReq = new Map(data.assessments.map((a) => [a.requirementId, a]));
  const cp = criticalPath(data.steps);
  const finish = new Map(cp.schedule.map((s) => [s.stepId, s.earliestFinish]));
  const requirements: RequirementGap[] = data.requirements.map((r) => {
    const a = byReq.get(r.requirementId);
    if (!a) throw new Error(`no GapAssessment for ${r.requirementId}`);
    return {
      requirementId: r.requirementId,
      area: r.area,
      title: r.title,
      status: a.status,
      gapScore: GAP_SCORE[a.status],
      weight: r.weight,
      critical: r.critical,
      evidenceStatus: a.evidenceStatus,
      blockingStepIds: a.blockingStepIds,
      earliestMetDay: a.status === "met" ? 0 : Math.max(0, ...a.blockingStepIds.map((id) => finish.get(id) ?? 0)),
    };
  });
  const statusCounts = zeroCounts();
  for (const r of requirements) statusCounts[r.status] += 1;
  const areas = AREAS.map((area) => {
    const mine = requirements.filter((r) => r.area === area);
    const counts = zeroCounts();
    for (const r of mine) counts[r.status] += 1;
    return { area, requirements: mine.length, weight: mine.reduce((a, r) => a + r.weight, 0), coveragePct: coverage(mine) ?? 0, counts };
  });
  const critical = requirements.filter((r) => r.critical);
  return {
    overallFitPct: coverage(requirements) ?? 0,
    observedOnlyFitPct: coverage(requirements.filter((r) => r.evidenceStatus === "observed")),
    criticalMet: critical.filter((r) => r.status === "met").length,
    criticalTotal: critical.length,
    statusCounts,
    areas,
    requirements,
    criticalPath: cp,
    releasePath: chainTo(cp, RELEASE_STEP),
    releaseDay: finish.get(RELEASE_STEP) ?? 0,
  };
}

// ----------------------------------------------------------------- render

const esc = (s: string): string => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const day = (iso: string): string => iso.slice(0, 10);

function table(head: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.map(esc).join(" | ")} |`;
  return [line(head), `| ${head.map(() => "---").join(" | ")} |`, ...rows.map(line)].join("\n");
}

export function renderMarkdown(data: PositioningData): string {
  const g = computeGap(data);
  const split = splitSummary(data);
  const p = data.positioning[0];
  const reqById = new Map(data.requirements.map((r) => [r.requirementId, r]));
  const gapById = new Map(g.requirements.map((r) => [r.requirementId, r]));
  const stepById = new Map(data.steps.map((s) => [s.stepId, s]));
  const sched = new Map(g.criticalPath.schedule.map((s) => [s.stepId, s]));
  const assessById = new Map(data.assessments.map((a) => [a.requirementId, a]));
  const out: string[] = [];

  out.push(
    "# kusanagi positioning gap",
    "",
    `Generated by \`osdk/positioning-gap/cli.mts render\` from the ontology in \`osdk/positioning-gap/data.mts\` (as of ${day(data.asOf)}). Do not edit by hand.`,
    "",
    "## Target positioning",
    "",
    p.statement,
    "",
    `- Reference product: ${p.referenceProduct} ${p.referenceVersion}`,
    `- Source: ${p.ownerDirectiveRef}`,
    `- Fleet placement (${p.fleetPlacementStatus}): ${p.fleetPlacement}`,
    "",
    "## Product split: kusanagi, murakumo, yamata",
    "",
    "On 2026-12-16 the owner split Murakumo into three named products. The requirements below are kusanagi's; their ids did not change.",
    "",
    table(
      ["Product", "Namesake", "Role", "Repositories", "Surfaces", "Naming origin"],
      data.products.map((x) => [`**${x.productId}**`, x.namesake, x.role, x.repos.join(", "), x.surfaces.join(", "), x.namingOrigin]),
    ),
    "",
    `Source: ${data.products[0].ownerDirectiveRef}`,
    "",
    "### Component -> product",
    "",
    `Components per product: ${PRODUCTS.map((x) => `${x} ${split.componentsByProduct[x]}`).join(", ")}.`,
    "",
    table(
      ["Product", "Component", "repo:path", "Disposition", "Destination"],
      PRODUCTS.flatMap((x) => data.components.filter((c) => c.productId === x).map((c) => [x, c.name, c.repoPath, c.disposition, c.destination])),
    ),
    "",
    "### Split decisions",
    "",
    table(
      ["Decision", "Chosen", "Alternatives", "Evidence", "Status", "Reason"],
      data.repoDecisions.map((x) => [`${x.subject} (\`${x.decisionId}\`)`, x.chosen, x.alternatives.join("; "), `${x.evidenceStatus}: ${x.evidence.join("; ")}`, x.status, x.reason]),
    ),
    "",
    "### Repository plan",
    "",
    `Steps by reversibility: ${REVERSIBILITY.map((r) => `${r} ${split.planByReversibility[r]}`).join(", ")}. Owner-gated: ${split.ownerGated.map((id) => `\`${id}\``).join(", ") || "none"}. Runnable now: ${split.runnableNow.map((id) => `\`${id}\``).join(", ") || "none"}.`,
    "",
    table(
      ["#", "Step", "Repo", "Action", "Depends on", "Reversibility", "Rollback", "Gate", "Owner gate", "Status", "Evidence"],
      split.planOrder.map((id) => {
        const s = data.repoPlan.find((x) => x.planStepId === id)!;
        return [`${s.ordinal}`, `${s.title} (\`${id}\`)`, s.repo, s.action, s.dependsOn.join(", ") || "—", s.reversibility, s.rollback, s.gate, s.requiresOwner ? "requiresOwner" : "agent", s.status, s.evidenceRef];
      }),
    ),
    "",
    "## Gap summary",
    "",
    "Gap per requirement: met 0, partial 0.5, missing 1, conflicting 1 (conflicting means the current state points the other way, not just that something is absent). Coverage = weighted mean of (1 - gap). The observed-only figure drops requirements whose status rests on a hypothesis. Effort is an estimate (hypothesis) and only orders the plan; it is not a forecast.",
    "",
    table(
      ["Overall fit", "Observed-only fit", "Critical requirements met", "Met", "Partial", "Missing", "Conflicting", "Critical path (est. days)", "To first full release (est. days)", "Remaining effort (est. days)"],
      [[
        `${g.overallFitPct}%`,
        g.observedOnlyFitPct === null ? "—" : `${g.observedOnlyFitPct}%`,
        `${g.criticalMet} / ${g.criticalTotal}`,
        `${g.statusCounts.met}`,
        `${g.statusCounts.partial}`,
        `${g.statusCounts.missing}`,
        `${g.statusCounts.conflicting}`,
        `${g.criticalPath.lengthDays}`,
        `${g.releaseDay}`,
        `${g.criticalPath.remainingEffortDays}`,
      ]],
    ),
    "",
    "### Coverage by area",
    "",
    table(
      ["Area", "Requirements", "Weight", "Coverage", "Met", "Partial", "Missing", "Conflicting"],
      g.areas.map((a) => [a.area, `${a.requirements}`, `${a.weight}`, `${a.coveragePct}%`, ...STATUSES.map((s) => `${a.counts[s]}`)]),
    ),
    "",
    "## Requirement by requirement",
    "",
    table(
      ["Area", "Requirement", "Critical", "Status", "Gap", "Evidence", "Acceptance criterion", "Blocked by", "Earliest (est. day)", "Note"],
      g.requirements.map((r) => {
        const q = reqById.get(r.requirementId)!;
        return [
          r.area,
          `${r.title} (\`${r.requirementId}\`)`,
          r.critical ? "yes" : "",
          r.status,
          `${r.gapScore}`,
          r.evidenceStatus,
          q.acceptanceCriterion,
          r.blockingStepIds.join(", ") || "—",
          r.status === "met" ? "met" : `${r.earliestMetDay}`,
          assessById.get(r.requirementId)!.note,
        ];
      }),
    ),
    "",
    "## Against Ollama",
    "",
    "Each Ollama feature as its docs describe it, beside the kusanagi requirement read against it and that requirement's status today.",
    "",
    table(
      ["Ollama feature", "Ollama (docs)", "kusanagi requirement", "Status", "Doc"],
      data.referenceFeatures.map((f) => {
        const rs = data.requirements.filter((r) => r.referenceFeatureIds.includes(f.featureId));
        return [
          f.name,
          f.behavior,
          rs.map((r) => r.title).join("; ") || "—",
          rs.map((r) => gapById.get(r.requirementId)!.status).join("; ") || "—",
          f.docRef,
        ];
      }),
    ),
    "",
    "## Hardware and Wasm targets",
    "",
    "Amu support: `shipped` (a public entry builds and runs it), `partial` (some of the route exists), `proposed` (designed or hosted-only), `none`. Engine: `serving` (behind /v1), `experimental` (runs, not served), `none`. Owned device: `verified` (the engine passed its gate on an owned device), `historical` (a run before a route was removed), `not-verified`, `no-owned-device`.",
    "",
    table(
      ["Kind", "Target", "ISA", "GPU API", "Amu", "kusanagi engine", "Owned device", "Device", "Ollama", "Requirement", "Amu evidence"],
      data.targets.map((t) => [
        t.kind,
        t.name,
        t.isa,
        t.gpuApi,
        t.amuSupport,
        t.engineSupport,
        t.ownedDeviceVerification,
        t.ownedDevice,
        t.ollamaSupport,
        `${t.requirementId} (${gapById.get(t.requirementId)!.status})`,
        t.amuEvidenceRef,
      ]),
    ),
    "",
    "## Component disposition",
    "",
    table(
      ["Disposition", "Component", "Product", "repo:path", "Language / runtime", "Destination", "Step", "Reason"],
      (["keep", "move", "retire"] as const).flatMap((disp) =>
        data.components.filter((c) => c.disposition === disp).map((c) => [disp, c.name, c.productId, c.repoPath, c.languageRuntime, c.destination, c.migrationStepId, c.reason]),
      ),
    ),
    "",
    "## Migration plan",
    "",
    `Topological order over \`dependsOn\` (ties by ordinal). Critical path (longest chain of estimated days, done steps cost 0): ${g.criticalPath.path.map((id) => `\`${id}\``).join(" -> ")}, ${g.criticalPath.lengthDays} estimated days.`,
    "",
    `Path to the first full release (\`${RELEASE_STEP}\`: macOS, Linux Vulkan, Awai OS, browser Wasm): ${g.releasePath.map((id) => `\`${id}\``).join(" -> ")}, ${g.releaseDay} estimated days. CUDA is not on it.`,
    "",
    table(
      ["#", "Step", "Repo", "Depends on", "Est. days", "Start", "Finish", "Slack", "Critical", "Status", "Owner gate", "Acceptance"],
      g.criticalPath.order.map((id, i) => {
        const s = stepById.get(id)!;
        const c = sched.get(id)!;
        return [
          `${i + 1}`,
          `${s.title} (\`${id}\`)`,
          s.repo,
          s.dependsOn.join(", ") || "—",
          `${s.effortDays}`,
          `${c.earliestStart}`,
          `${c.earliestFinish}`,
          `${c.slack}`,
          c.critical ? "yes" : "",
          s.status,
          s.requiresOwner ? "requiresOwner" : "agent",
          s.acceptance,
        ];
      }),
    ),
    "",
    "## Current state facts",
    "",
    table(
      ["Fact", "Subject", "Observed", "Status", "Evidence"],
      data.facts.map((f) => [`\`${f.factId}\``, f.subject, f.observedValue, f.status, `${f.evidenceKind}: ${f.evidenceRef}`]),
    ),
    "",
  );
  return `${out.join("\n").trimEnd()}\n`;
}

export function renderJson(data: PositioningData): string {
  return `${JSON.stringify({ schema: "murakumo.positioning-gap.v1", gap: computeGap(data), split: splitSummary(data), ...data }, null, 2)}\n`;
}
