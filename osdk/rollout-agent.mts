// The part of a rollout that runs on the host. rollout-ops.mts sends this function's own text to `node -`
// on the host with one JSON request, so it may use nothing from outside its body but node's modules.
// It never prints a token, a key or the path of either.

export type Service = {
  role: "resident" | "gateway"; pid: number; release: string; config: string;
  releaseSha256: string; configSha256: string; packageSha256: string | null;
  settings: Record<string, unknown>; retained: number;
  supervisor: { kind: "systemd" | "launchd" | "none"; name: string };
  healthy: boolean; busy: boolean | null;
};
/** `starts` and `lastExit` show a service that keeps failing: between two starts there is no process to see. */
export type Definition = { name: string; role: string; user: string; loaded: boolean; starts: number | null; lastExit: string | null; lastError: string | null; release: string | null };
export type Request =
  | { do: "state" }
  | { do: "roll-out"; role: string; releaseSha256: string; configSha256: string; set: Record<string, unknown>; bytes: string; bytesSha256: string; tag: string }
  | { do: "roll-back"; role: string; tag: string };
export type Host = {
  processes(): { pid: number; args: string[] }[];
  supervisor(pid: number): Service["supervisor"];
  restart(service: Service): void;
  /** Half seconds to wait for a restarted service. */
  patience?: number;
  /** Service definitions of a resident or gateway, running or not. */
  definitions?(): Definition[];
};

export async function agent(request: Request, override?: Host): Promise<unknown> {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { createHash } = await import("node:crypto");
  const { execFileSync } = await import("node:child_process");
  const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
  const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
  const mac = process.platform === "darwin";

  const digestOf = (file: string | undefined) => { try { return sha(fs.readFileSync(file!)); } catch { return null; } };
  const attempt = (cmd: string, args: string[]) => { try { return run(cmd, args); } catch { return ""; } };
  /** The service's own last message, without anything that looks like a key, a token or an address. */
  const lastLine = (file: string | undefined): string | null => {
    try {
      const size = fs.statSync(file!).size, part = Buffer.alloc(Math.min(size, 4096)), fd = fs.openSync(file!, "r");
      try { fs.readSync(fd, part, 0, part.length, size - part.length); } finally { fs.closeSync(fd); }
      const lines = part.toString("utf8").split("\n").filter((l) => l.trim() && !/^\s*(at |[{}])/.test(l));
      return (lines.findLast((l) => /\bE[A-Z]{5,}\b|error:|refus|must|denied|cannot|invalid/i.test(l)) ?? lines.at(-1))?.trim().replace(/[A-Za-z0-9+/_=-]{24,}|\d+\.\d+\.\d+\.\d+/g, "[…]").slice(0, 200) ?? null;
    } catch { return null; }
  };
  function definitions(): Definition[] {
    const dirs = mac ? ["/Library/LaunchDaemons", "/Library/LaunchAgents", `${process.env.HOME}/Library/LaunchAgents`] : ["/etc/systemd/system", `${process.env.HOME}/.config/systemd/user`];
    return dirs.flatMap((dir) => {
      let names: string[] = [];
      try { names = fs.readdirSync(dir).filter((n) => n.endsWith(mac ? ".plist" : ".service")); } catch { /* no such directory */ }
      return names.flatMap((file): Definition[] => {
        const full = path.join(dir, file);
        let text = "";
        try { text = mac ? run("plutil", ["-convert", "json", "-o", "-", full]) : fs.readFileSync(full, "utf8"); } catch { return []; }
        const parsed = mac ? JSON.parse(text) : null;
        const args: string[] = mac ? parsed.ProgramArguments ?? [] : (/^ExecStart=(.*)$/m.exec(text)?.[1] ?? "").split(/\s+/);
        const at = args.findIndex((a, i) => (a === "resident" || a === "gateway") && args[i + 1] === "serve");
        if (at < 1) return [];
        const system = !dir.startsWith(process.env.HOME ?? "\0"), name: string = mac ? parsed.Label : file;
        const shown = mac ? attempt("launchctl", ["print", `${system ? "system" : `gui/${process.getuid!()}`}/${name}`])
          : attempt("systemctl", [...(system ? [] : ["--user"]), "show", name, "-p", "ActiveState,NRestarts,ExecMainStatus,LoadState"]);
        const starts = (mac ? /^\s*runs = (\d+)/m : /^NRestarts=(\d+)/m).exec(shown)?.[1];
        return [{
          name, role: args[at]!, user: mac ? parsed.UserName ?? (system ? "root" : "self") : /^User=(.*)$/m.exec(text)?.[1] ?? (system ? "root" : "self"),
          loaded: mac ? shown !== "" : /^ActiveState=(active|activating)/m.test(shown), starts: starts === undefined ? null : Number(starts),
          lastExit: (mac ? /^\s*last exit code = (.*)$/m : /^ExecMainStatus=(.*)$/m).exec(shown)?.[1] ?? null,
          lastError: mac ? lastLine(parsed.StandardErrorPath) ?? lastLine(parsed.StandardOutPath) : null, release: digestOf(args[at - 1]),
        }];
      });
    });
  }

  const host: Host = override ?? {
    definitions,
    processes: () => run("ps", ["-axo", "pid=,args="]).split("\n").flatMap((line) => {
      const m = /^\s*(\d+)\s+(.*)$/.exec(line);
      return m ? [{ pid: Number(m[1]), args: m[2]!.split(/\s+/) }] : [];
    }),
    supervisor: (pid) => {
      try {
        if (mac) {
          const row = run("launchctl", ["list"]).split("\n").map((l) => l.split("\t")).find((c) => c[0] === String(pid));
          return row ? { kind: "launchd", name: row[2]! } : { kind: "none", name: "" };
        }
        const unit = /\/([^/\n]+\.service)\s*$/m.exec(fs.readFileSync(`/proc/${pid}/cgroup`, "utf8"));
        return unit && !unit[1]!.startsWith("user@") ? { kind: "systemd", name: unit[1]! } : { kind: "none", name: "" };
      } catch { return { kind: "none", name: "" }; }
    },
    restart: (service) => {
      if (service.supervisor.kind === "launchd") run("launchctl", ["kickstart", "-k", `${process.getuid!() === 0 ? "system" : `gui/${process.getuid!()}`}/${service.supervisor.name}`]);
      else if (service.supervisor.kind === "systemd") run("sudo", ["-n", "systemctl", "restart", service.supervisor.name]);
      else throw new Error("not-supervised");
    },
  };

  const KEYS = ["topology-trust-mode", "topology-threshold", "replay-ledger-mode", "poi-receipts?", "private-job-ids?"];
  const readConfig = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, any>;
  async function health(config: Record<string, any>): Promise<Record<string, any> | null> {
    try {
      const token = fs.readFileSync(config["inbound-token-file"] ?? config["token-file"], "utf8").trim();
      const bind = config.bind === "0.0.0.0" ? "127.0.0.1" : config.bind ?? "127.0.0.1";
      const answer = await fetch(`http://${bind}:${config.port}/health`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(4000) });
      return answer.status === 200 ? await answer.json() as Record<string, any> : null;
    } catch { return null; }
  }
  const busyOf = (h: Record<string, any> | null) => h === null ? null
    : typeof h.inflight === "number" ? h.inflight > 0 : Object.values(h.lanes ?? {}).some((lane: any) => lane.busy === true);

  function retained(config: Record<string, any>): string[] {
    const file = config["state-file"];
    if (typeof file !== "string") return [];
    const base = path.basename(file);
    try {
      return fs.readdirSync(path.dirname(file)).filter((name) => name === base || name.startsWith(`${base}.poi-receipts.jsonl`) || (name.startsWith(`${base}.`) && name.endsWith(".tmp")));
    } catch { return []; }
  }

  async function services(): Promise<Service[]> {
    const found: Service[] = [];
    for (const { pid, args } of host.processes()) {
      const at = args.findIndex((a, i) => (a === "resident" || a === "gateway") && args[i + 1] === "serve");
      const release = at > 0 ? args[at - 1]! : "", config = args[args.indexOf("--config") + 1] ?? "";
      if (at < 1 || !args.includes("--config") || !/(^|\/)(node\.mjs|resident\.cljk|fleet-gateway\.cljk)$/.test(release)) continue;
      // Say so instead of leaving it out: a service nobody sees would look like a finished host.
      if (path.basename(release) !== "node.mjs" || !path.isAbsolute(release) || !path.isAbsolute(config)) throw new Error("a-service-runs-from-source-or-a-relative-path");
      // It runs as another user. Its service definition says which.
      try { fs.accessSync(config, fs.constants.R_OK); } catch {
        if ((host.definitions?.() ?? []).some((d) => d.role === args[at])) continue;
        throw new Error(`a-${args[at]}-of-another-user-without-a-service-definition`);
      }
      const text = fs.readFileSync(config), parsed = JSON.parse(text.toString("utf8")), h = await health(parsed);
      const pkg = path.join(path.dirname(release), "package.json");
      found.push({
        role: args[at] as Service["role"], pid, release, config,
        releaseSha256: sha(fs.readFileSync(release)), configSha256: sha(text), packageSha256: fs.existsSync(pkg) ? sha(fs.readFileSync(pkg)) : null,
        settings: { ...Object.fromEntries(KEYS.filter((k) => k in parsed).map((k) => [k, parsed[k]])), "single-topology-key": "topology-public-key-file" in parsed },
        retained: args[at] === "resident" ? retained(parsed).length : 0,
        supervisor: host.supervisor(pid), healthy: h !== null, busy: busyOf(h),
      });
    }
    return found;
  }

  const replace = (file: string, bytes: Buffer | string) => {
    const next = `${file}.rollout-new`, was = fs.statSync(file);
    fs.writeFileSync(next, bytes, { mode: was.mode & 0o777 });
    fs.chownSync(next, was.uid, was.gid);
    fs.renameSync(next, file);
  };
  const saved = (file: string, tag: string) => `${file}.before-${tag}`;
  /** Up and running these bytes and settings. A resident is not asked for ready lanes: that is the model's state. */
  async function settled(service: Service, releaseSha256: string, want: Record<string, unknown>): Promise<boolean> {
    for (let i = 0; i < (host.patience ?? 60); i++) {
      await sleep(500);
      const h = await health(readConfig(service.config));
      if (h === null) continue;
      const shown = service.role === "resident" ? h["replay-ledger"] ?? "durable" : h["private-job-ids"] ?? false;
      const expected = service.role === "resident" ? want["replay-ledger-mode"] ?? "durable" : want["private-job-ids?"] ?? false;
      if (shown === expected && sha(fs.readFileSync(service.release)) === releaseSha256) return true;
    }
    return false;
  }

  if (request.do === "state") {
    const definitions = host.definitions?.() ?? [];
    const root = process.getuid?.() === 0 || (() => { try { run("sudo", ["-n", "true"]); return true; } catch { return false; } })();
    return { platform: process.platform, root, definitions, services: await services() };
  }
  if (!/^[0-9a-f]{12}$/.test(request.tag)) throw new Error("bad-tag");
  const all = (await services()).filter((s) => s.role === request.role);
  if (request.do === "roll-back" && all.length === 0) throw new Error("not-running: start the service first, its saved files are next to its release and its config");
  if (all.length !== 1) throw new Error(`expected one ${request.role}, found ${all.length}`);
  const service = all[0]!, config = readConfig(service.config);
  const archive = config["state-file"] ? path.join(path.dirname(config["state-file"]), `before-${request.tag}`) : null;

  async function back(): Promise<boolean> {
    replace(service.release, fs.readFileSync(saved(service.release, request.do === "state" ? "" : request.tag)));
    replace(service.config, fs.readFileSync(saved(service.config, request.do === "state" ? "" : request.tag)));
    // The earlier durable ledger goes back to its place, so no finished job can run twice.
    if (archive && fs.existsSync(archive)) {
      for (const name of fs.readdirSync(archive)) {
        const to = path.join(path.dirname(archive), name);
        if (!fs.existsSync(to)) fs.renameSync(path.join(archive, name), to);
      }
    }
    host.restart(service);
    return settled(service, sha(fs.readFileSync(service.release)), readConfig(service.config));
  }

  const drain = service.role === "resident" ? config["drain-file"] ?? (config["state-file"] ? `${config["state-file"]}.draining` : null) : null;
  const drained = drain !== null && !fs.existsSync(drain);
  try {
    // A resident stops taking work first. Work that already runs is waited for, never cut off.
    if (drained) fs.writeFileSync(drain, "rollout\n", { mode: 0o600 });
    let busy = busyOf(await health(config));
    for (let i = 0; i < 60 && busy === true; i++) { await sleep(1000); busy = busyOf(await health(config)); }
    if (request.do === "roll-out" && busy !== false) return { ok: false, changed: false, reason: busy ? "busy" : "no-health" };

    if (request.do === "roll-back") {
      if (!fs.existsSync(saved(service.release, request.tag)) || !fs.existsSync(saved(service.config, request.tag))) return { ok: false, changed: false, reason: "nothing-saved" };
      return { ok: await back(), changed: true };
    }
    if (service.releaseSha256 !== request.releaseSha256 || service.configSha256 !== request.configSha256) return { ok: false, changed: false, reason: "changed-since-validate" };
    if (service.supervisor.kind === "none") return { ok: false, changed: false, reason: "not-supervised" };
    const bytes = Buffer.from(request.bytes, "base64");
    if (sha(bytes) !== request.bytesSha256) return { ok: false, changed: false, reason: "release-digest" };
    for (const file of [service.release, service.config]) fs.copyFileSync(file, saved(file, request.tag), fs.constants.COPYFILE_EXCL);
    const next = { ...config, ...request.set };
    replace(service.release, bytes);
    replace(service.config, `${JSON.stringify(next, null, 2)}\n`);
    if (next["replay-ledger-mode"] === "ephemeral-memory" && archive) {
      const names = retained(config);
      if (names.length) fs.mkdirSync(archive, { mode: 0o700 });
      for (const name of names) fs.renameSync(path.join(path.dirname(archive), name), path.join(archive, name));
    }
    let up = false;
    try { host.restart(service); up = await settled(service, request.bytesSha256, next); } catch { up = false; }
    if (up) return { ok: true, changed: true };
    return { ok: false, changed: true, reason: "did-not-come-up", rolledBack: await back() };
  } finally {
    if (drained) fs.rmSync(drain, { force: true });
  }
}
