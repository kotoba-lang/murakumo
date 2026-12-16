#!/usr/bin/env -S /opt/homebrew/bin/node
/**
 * Production supervisor for dan-lan heterogeneous Murakumo router:
 *   - 8x Mac mini M4 16GB (Splash 1.7.7/1.7.8, qwen4-35b-a3b)
 *   - 1x AMD Ryzen 7 7735HS Awai OS (LXYMQR720265220 via gad restricted SSH->ADB forward, qwen3-8b-q4_k_m)
 *
 * Uses typed .mts only (no .sh/.mjs). Never embeds or prints secrets (ADR-0093).
 *
 * Host-local files next to this one (none in git):
 *   tunnels-dan-lan.json  LAN tunnel targets (shape: deploy/dan-lan/tunnels-dan-lan.example.json)
 *   fleet-dan-lan.json    router config (committed copy: deploy/dan-lan/fleet-dan-lan.json)
 *   origin-token, ssh-key, known_hosts  secrets, read by path only
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startRouterService } from "./router-service.mts";

export interface TunnelSpec {
  readonly node: string;
  readonly user: string;
  readonly host: string;
  readonly localPort: number;
  readonly remotePort: number;
}

const root = dirname(fileURLToPath(import.meta.url));
const knownHosts = join(root, "known_hosts");
const sshKey = join(root, "ssh-key");

function isPort(v: unknown): v is number {
  return Number.isInteger(v) && (v as number) > 0 && (v as number) < 65536;
}

/** Parse and validate the host-local tunnel table; throws on anything malformed. */
export function parseTunnels(text: string): readonly TunnelSpec[] {
  const raw: unknown = JSON.parse(text);
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("tunnels: expected a non-empty array");
  const seen = new Set<number>();
  return raw.map((t: unknown, i: number): TunnelSpec => {
    const { node, user, host, localPort, remotePort } = (t ?? {}) as Record<string, unknown>;
    if (typeof node !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(node)) throw new Error(`tunnels[${i}]: bad node`);
    if (typeof user !== "string" || !/^[a-z_][a-z0-9_-]{0,31}$/.test(user)) throw new Error(`tunnels[${i}]: bad user`);
    if (typeof host !== "string" || !/^[A-Za-z0-9.:-]{1,253}$/.test(host)) throw new Error(`tunnels[${i}]: bad host`);
    if (!isPort(localPort) || !isPort(remotePort)) throw new Error(`tunnels[${i}]: bad port`);
    if (seen.has(localPort)) throw new Error(`tunnels[${i}]: duplicate localPort ${localPort}`);
    seen.add(localPort);
    return { node, user, host, localPort, remotePort };
  });
}

async function main(): Promise<void> {
  const tunnels = parseTunnels(readFileSync(join(root, "tunnels-dan-lan.json"), "utf8"));
  const forwards = new Set<ChildProcess>();
  const pending = new Set<NodeJS.Timeout>();
  let closing = false;

  function connectTunnel(spec: TunnelSpec): void {
    if (closing) return;
    const child = spawn(
      "/usr/bin/ssh",
      [
        "-F",
        "/dev/null",
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        `UserKnownHostsFile="${knownHosts}"`,
        "-o",
        "IdentitiesOnly=yes",
        "-o",
        "ExitOnForwardFailure=yes",
        "-o",
        "ConnectTimeout=5",
        "-o",
        "ServerAliveInterval=15",
        "-o",
        "ServerAliveCountMax=2",
        "-i",
        sshKey,
        "-N",
        "-L",
        `127.0.0.1:${spec.localPort}:127.0.0.1:${spec.remotePort}`,
        `${spec.user}@${spec.host}`,
      ],
      { stdio: ["ignore", "ignore", "ignore"] },
    );
    forwards.add(child);
    const retry = (): void => {
      if (!forwards.delete(child) || closing) return;
      console.error(JSON.stringify({ event: "peer_forward_unavailable", node: spec.node }));
      const timer = setTimeout(() => {
        pending.delete(timer);
        connectTunnel(spec);
      }, 5000);
      pending.add(timer);
    };
    child.once("error", retry);
    child.once("exit", retry);
  }

  for (const spec of tunnels) {
    connectTunnel(spec);
  }

  await new Promise<void>((resolveWait) => {
    setTimeout(resolveWait, 1500);
  });

  const { router } = await startRouterService([
    "--config",
    join(root, "fleet-dan-lan.json"),
    "--token-file",
    join(root, "origin-token"),
  ]);

  function stop(): void {
    if (closing) return;
    closing = true;
    for (const timer of pending) {
      clearTimeout(timer);
    }
    pending.clear();
    for (const child of forwards) {
      child.kill();
    }
    forwards.clear();
    if (router) {
      void router.close().finally(() => {
        process.exit(0);
      });
    } else {
      process.exit(0);
    }
  }

  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
