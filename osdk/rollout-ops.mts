// The rollout of one Murakumo release and its settings (rollout.json) as OSDK Actions and Functions.
//
//   node rollout-ops.mts state      [--hosts a,b]      Function host-state: read-only
//   node rollout-ops.mts validate   [--hosts a,b]      Action roll-out, VALIDATE_ONLY: one receipt per host
//   node rollout-ops.mts roll-out   --hosts a,b --execute    VALIDATE_ONLY, then VALIDATE_AND_EXECUTE with that receipt
//   node rollout-ops.mts roll-back  --hosts a --role resident --tag TAG --execute
//   node rollout-ops.mts human-step                    the one thing the owner does
//
// A host is changed only when its service is running, supervised, healthy and has no work in progress, and when
// nothing changed since the receipt. Waves go in order; a host that does not come up is put back and stops the rest.
// A host that is blocked was not touched, so the hosts after it still run.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { agent, type Definition, type Request, type Service } from "./rollout-agent.mts";

export type Plan = {
  schema: string; issueKey: string; waves: string[][];
  settings: Record<"resident" | "gateway", Record<string, unknown>>;
  /** `ssh`: how to reach it, tried in order; "x via y" goes through y. `asRoot`: the service there belongs to root. */
  hosts: Record<string, { local?: true; ssh?: string[]; asRoot?: true }>;
  humanStep: Record<"stepId" | "instruction" | "precondition" | "completionSignal" | "doNotUntil", string>;
};
export type Release = { sha256: string; packageSha256: string; bytes: Buffer };
export type HostState = { hostId: string; reachable: boolean; reason?: string; observedAt: string; /** The rollout may act as root there without a password. */ root: boolean; definitions: Definition[]; services: Service[] };
export type Receipt = {
  hostId: string; role: string; decision: "allow" | "nothing-to-do" | "blocked"; reasons: string[];
  releaseSha256: string; from: { release: string; config: string } | null; set: Record<string, unknown>; tag: string; validatedAt: string; digest: string;
};
/** Runs one request on a host. Tests replace it. */
export type Send = (hostId: string, request: Request) => Promise<unknown>;

export const MAX_AGE_MS = 30 * 60_000;
const sha = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");

export function loadRelease(root: string): Release {
  const bytes = readFileSync(join(root, "release/node.mjs"));
  const pinned = readFileSync(join(root, "release/node.sha256"), "utf8").trim().split(/\s+/)[0];
  if (sha(bytes) !== pinned) throw new Error("release/node.mjs is not the pinned release");
  return { sha256: pinned!, packageSha256: sha(readFileSync(join(root, "release/package.json"))), bytes };
}

export function sender(plan: Plan): Send {
  const reached = new Map<string, string>();
  const over = (route: string, program: string, asRoot: boolean) => new Promise<unknown>((resolve, reject) => {
    const [target, jump] = route.split(" via ");
    const path = 'PATH="$PATH:/opt/homebrew/bin:/opt/homebrew/opt/node@24/bin:/usr/local/bin:$HOME/.local/bin"';
    const remote = asRoot ? `${path}; if sudo -n true 2>/dev/null; then exec sudo -n "$(command -v node)" -; else exec node -; fi` : `${path} exec node -`;
    const child = spawn("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8", ...(target!.includes("@") ? ["-i", join(homedir(), ".ssh/murakumo")] : []), ...(jump ? ["-J", jump] : []), target!, remote], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (part) => { out += part; });
    child.stderr.on("data", (part) => { err += part; });
    child.stdin.on("error", () => {});
    child.on("error", reject);
    child.on("close", (code) => {
      let answer: { result?: unknown; error?: string };
      try { answer = JSON.parse(out); } catch { return reject(new Error(code === 255 ? "unreachable" : `no-answer: ${err.trim().split("\n").at(-1)?.slice(0, 120) ?? ""}`)); }
      if (answer.error) reject(new Error(answer.error)); else resolve(answer.result);
    });
    child.stdin.end(program);
  });
  return async (hostId, request) => {
    const host = plan.hosts[hostId];
    if (!host) throw new Error(`unknown host ${hostId}`);
    if (host.local) return agent(request);
    const program = `const agent = ${agent.toString()};\nagent(${JSON.stringify(request)}).then((r) => console.log(JSON.stringify({ result: r })), (e) => { console.log(JSON.stringify({ error: String(e.message) })); process.exitCode = 1; });\n`;
    // Only reading may try a second route: a change whose connection broke may already have happened.
    const routes = request.do === "state" ? host.ssh! : [reached.get(hostId) ?? host.ssh![0]!];
    for (const [i, route] of routes.entries()) {
      try { const answer = await over(route, program, host.asRoot === true); reached.set(hostId, route); return answer; }
      catch (error) { if ((error as Error).message !== "unreachable" || i === routes.length - 1) throw error; }
    }
    throw new Error("unreachable");
  };
}

export async function hostState(hostId: string, send: Send, now = new Date()): Promise<HostState> {
  try {
    const { services, definitions, root } = await send(hostId, { do: "state" }) as { root: boolean; services: Service[]; definitions: Definition[] };
    return { hostId, reachable: true, observedAt: now.toISOString(), root, definitions, services };
  } catch (error) {
    return { hostId, reachable: false, reason: (error as Error).message, observedAt: now.toISOString(), root: false, definitions: [], services: [] };
  }
}

export function receiptDigest(r: Omit<Receipt, "digest">): string {
  return sha(JSON.stringify([r.hostId, r.role, r.decision, r.reasons, r.releaseSha256, r.from, Object.entries(r.set).sort(), r.tag, r.validatedAt]));
}

/** VALIDATE_ONLY: one receipt per service, or one that says why the host has none. */
export function validate(state: HostState, plan: Plan, release: Release, now = new Date()): Receipt[] {
  const seal = (r: Omit<Receipt, "digest" | "hostId" | "releaseSha256" | "tag" | "validatedAt">): Receipt => {
    const full = { ...r, hostId: state.hostId, releaseSha256: release.sha256, tag: sha(`${state.hostId}\n${r.role}\n${release.sha256}\n${now.toISOString()}`).slice(0, 12), validatedAt: now.toISOString() };
    return { ...full, digest: receiptDigest(full) };
  };
  if (!state.reachable) return [seal({ role: "unknown", decision: "blocked", reasons: [state.reason ?? "unreachable"], from: null, set: {} })];
  // It must get its settings before somebody starts it (ROLLOUT.md), and nothing here can check it while it is down.
  if (state.services.length === 0 && state.definitions.length) return state.definitions.map((d) => seal({
    role: d.role, decision: "blocked", from: null, set: {},
    reasons: [d.loaded ? `keeps-failing: ${d.starts ?? "?"} starts, last exit ${d.lastExit ?? "?"}${d.lastError ? `, ${d.lastError}` : ""}` : "installed-but-not-running", ...(d.user === "self" || state.root ? [] : [`runs-as-${d.user}-and-this-account-may-not`])],
  }));
  if (state.services.length === 0) return [seal({ role: "none", decision: "nothing-to-do", reasons: ["no-resident-or-gateway-runs-here"], from: null, set: {} })];
  return state.services.map((s) => {
    const set: Record<string, unknown> = { ...plan.settings[s.role] };
    // A resident or gateway with one operator key no longer starts without this word (AWAI-4194).
    if (s.settings["single-topology-key"] === true) set["topology-trust-mode"] = "legacy-single-key";
    for (const [k, v] of Object.entries(set)) if (s.settings[k] === v) delete set[k];
    const from = { release: s.releaseSha256, config: s.configSha256 };
    if (s.releaseSha256 === release.sha256 && Object.keys(set).length === 0) return seal({ role: s.role, decision: "nothing-to-do", reasons: ["already-there"], from, set });
    const reasons: string[] = [];
    if (now.getTime() - Date.parse(state.observedAt) > MAX_AGE_MS) reasons.push("state-too-old");
    if (s.supervisor.kind === "none") reasons.push("not-supervised");
    if (!s.healthy) reasons.push("not-healthy");
    // Dependencies are not shipped, so a release with other dependencies cannot replace this one.
    if (s.packageSha256 !== release.packageSha256) reasons.push("other-dependencies");
    if (state.services.filter((o) => o.role === s.role).length > 1) reasons.push("more-than-one-of-this-role");
    return seal({ role: s.role, decision: reasons.length ? "blocked" : "allow", reasons, from, set });
  });
}

/** VALIDATE_AND_EXECUTE: only with an allowing, unaltered receipt younger than 30 minutes for this release. */
export async function execute(receipt: Receipt, release: Release, send: Send, now = new Date()): Promise<Record<string, unknown>> {
  const { digest, ...rest } = receipt;
  const age = now.getTime() - Date.parse(receipt.validatedAt);
  if (receiptDigest(rest) !== digest) throw new Error("the receipt was altered");
  if (receipt.decision !== "allow" || receipt.from === null) throw new Error(`the receipt does not allow this: ${receipt.reasons.join(", ")}`);
  if (!(age >= 0 && age <= MAX_AGE_MS)) throw new Error("the receipt is too old");
  if (receipt.releaseSha256 !== release.sha256) throw new Error("the receipt is for another release");
  return await send(receipt.hostId, {
    do: "roll-out", role: receipt.role, releaseSha256: receipt.from.release, configSha256: receipt.from.config,
    set: receipt.set, bytes: release.bytes.toString("base64"), bytesSha256: release.sha256, tag: receipt.tag,
  }) as Record<string, unknown>;
}

export async function rollOut(hosts: string[], plan: Plan, release: Release, send: Send): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (const wave of plan.waves) {
    for (const hostId of wave.filter((h) => hosts.includes(h))) {
      for (const receipt of validate(await hostState(hostId, send), plan, release)) {
        if (receipt.decision !== "allow") { rows.push({ ...receipt, result: null }); continue; }
        let result: Record<string, unknown>;
        try { result = await execute(receipt, release, send); } catch (error) { result = { ok: false, reason: (error as Error).message }; }
        rows.push({ ...receipt, result });
        // Busy or changed meanwhile: nothing was touched. Anything else that failed stops the rollout.
        if (result.ok !== true && result.changed !== false) return rows;
      }
    }
  }
  return rows;
}

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  const flag = (name: string) => { const i = rest.indexOf(`--${name}`); return i < 0 ? undefined : rest[i + 1]; };
  const plan = JSON.parse(readFileSync(join(import.meta.dirname, "rollout.json"), "utf8")) as Plan;
  const hosts = flag("hosts")?.split(",") ?? plan.waves.flat();
  for (const h of hosts) if (!plan.hosts[h]) throw new Error(`unknown host ${h}`);
  const send = sender(plan), show = (v: unknown) => console.log(JSON.stringify(v, null, 1));
  // Paths stay on the host.
  const brief = (s: HostState) => ({ ...s, services: s.services.map(({ release: _r, config: _c, pid: _p, ...keep }) => keep) });
  if (command === "human-step") return show(plan.humanStep);
  if (command === "state") return show((await Promise.all(hosts.map((h) => hostState(h, send)))).map(brief));
  const release = loadRelease(join(import.meta.dirname, ".."));
  if (command === "validate") return show((await Promise.all(hosts.map((h) => hostState(h, send)))).flatMap((s) => validate(s, plan, release)));
  if (command === "roll-out" && flag("hosts") && rest.includes("--execute")) return show(await rollOut(hosts, plan, release, send));
  if (command === "roll-back" && hosts.length === 1 && flag("role") && flag("tag") && rest.includes("--execute")) {
    return show(await send(hosts[0]!, { do: "roll-back", role: flag("role")!, tag: flag("tag")! }));
  }
  throw new Error("usage: see the first lines of rollout-ops.mts");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
