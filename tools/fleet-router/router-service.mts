#!/usr/bin/env -S node
/**
 * Heterogeneous Fleet Router service CLI for kotoba-lang/murakumo.
 *
 * Loads peer topology from a JSON config file (--config or MURAKUMO_FLEET_CONFIG)
 * and authentication material from a token file (--token-file / MURAKUMO_ROUTER_TOKEN_FILE)
 * or environment variable (MURAKUMO_ROUTER_TOKEN / MURAKUMO_ROUTER_TOKEN_SHA256).
 * Never stores or prints secrets (ADR-0093).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PINNED_KEKKAI_AUTHORITY_SPKI,
  parseKekkaiGateContent,
  type KekkaiGateConfig,
} from "./kekkai-gate.mts";
import {
  createFleetRouter,
  loadFleetTopologyFile,
  type DefaultTierPolicy,
  type FleetRouter,
  type FleetRouterOptions,
} from "./router.mts";

export interface ServiceCliOptions {
  configPath: string;
  host?: string;
  port?: number;
  tokenFile?: string;
  kekkaiGatePath?: string;
  kekkaiAuthoritySpki?: string;
  kekkaiRequireSignature?: boolean;
  defaultTierPolicy?: DefaultTierPolicy;
  validateOnly: boolean;
}

export function parseServiceArgs(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): ServiceCliOptions {
  let configPath = env.MURAKUMO_FLEET_CONFIG ?? "";
  let host: string | undefined = env.MURAKUMO_ROUTER_HOST;
  let port: number | undefined =
    env.MURAKUMO_ROUTER_PORT !== undefined ? Number(env.MURAKUMO_ROUTER_PORT) : undefined;
  let tokenFile: string | undefined = env.MURAKUMO_ROUTER_TOKEN_FILE;
  let kekkaiGatePath: string | undefined = env.MURAKUMO_KEKKAI_GATE_PATH;
  let kekkaiAuthoritySpki: string | undefined = env.MURAKUMO_KEKKAI_AUTHORITY_SPKI;
  let kekkaiRequireSignature = env.MURAKUMO_KEKKAI_REQUIRE_SIGNATURE === "true";
  let defaultTierPolicy = env.MURAKUMO_DEFAULT_TIER_POLICY as DefaultTierPolicy | undefined;
  let validateOnly = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--config" && i + 1 < argv.length) {
      configPath = argv[++i]!;
    } else if (arg.startsWith("--config=")) {
      configPath = arg.slice("--config=".length);
    } else if (arg === "--host" && i + 1 < argv.length) {
      host = argv[++i]!;
    } else if (arg.startsWith("--host=")) {
      host = arg.slice("--host=".length);
    } else if (arg === "--port" && i + 1 < argv.length) {
      port = Number(argv[++i]!);
    } else if (arg.startsWith("--port=")) {
      port = Number(arg.slice("--port=".length));
    } else if (arg === "--token-file" && i + 1 < argv.length) {
      tokenFile = argv[++i]!;
    } else if (arg.startsWith("--token-file=")) {
      tokenFile = arg.slice("--token-file=".length);
    } else if (arg === "--kekkai-gate" && i + 1 < argv.length) {
      kekkaiGatePath = argv[++i]!;
    } else if (arg.startsWith("--kekkai-gate=")) {
      kekkaiGatePath = arg.slice("--kekkai-gate=".length);
    } else if (arg === "--kekkai-authority-spki" && i + 1 < argv.length) {
      kekkaiAuthoritySpki = argv[++i]!;
    } else if (arg.startsWith("--kekkai-authority-spki=")) {
      kekkaiAuthoritySpki = arg.slice("--kekkai-authority-spki=".length);
    } else if (arg === "--kekkai-require-signature") {
      kekkaiRequireSignature = true;
    } else if (arg === "--default-tier-policy" && i + 1 < argv.length) {
      defaultTierPolicy = argv[++i]! as DefaultTierPolicy;
    } else if (arg.startsWith("--default-tier-policy=")) {
      defaultTierPolicy = arg.slice("--default-tier-policy=".length) as DefaultTierPolicy;
    } else if (arg === "--validate-only") {
      validateOnly = true;
    } else if (arg === "--help" || arg === "-h") {
      throw Object.assign(new Error("HELP"), { isHelp: true });
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!configPath) {
    throw new Error("Missing fleet topology config: pass --config <path> or set MURAKUMO_FLEET_CONFIG.");
  }
  if (port !== undefined && (!Number.isSafeInteger(port) || port < 0 || port > 65535)) {
    throw new Error(`Invalid port: ${String(port)}`);
  }

  return {
    configPath,
    host,
    port,
    tokenFile,
    kekkaiGatePath,
    kekkaiAuthoritySpki,
    kekkaiRequireSignature: kekkaiRequireSignature ? true : undefined,
    defaultTierPolicy,
    validateOnly,
  };
}

function resolveKekkaiGateConfig(
  cli: ServiceCliOptions,
  topologyKekkai?: KekkaiGateConfig,
): KekkaiGateConfig | undefined {
  if (!cli.kekkaiGatePath && !topologyKekkai?.enabled) {
    return topologyKekkai;
  }
  return {
    enabled: true,
    selfNodeId: topologyKekkai?.selfNodeId,
    snapshotPath: cli.kekkaiGatePath ?? topologyKekkai?.snapshotPath,
    inlineSnapshot: topologyKekkai?.inlineSnapshot,
    format: topologyKekkai?.format ?? "auto",
    requireSignature: cli.kekkaiRequireSignature ?? topologyKekkai?.requireSignature ?? false,
    authoritySpki:
      cli.kekkaiAuthoritySpki ?? topologyKekkai?.authoritySpki ?? PINNED_KEKKAI_AUTHORITY_SPKI,
    maxStaleMs: topologyKekkai?.maxStaleMs,
    clockSkewSec: topologyKekkai?.clockSkewSec,
  };
}

export function buildRouterOptionsFromServiceCli(
  cli: ServiceCliOptions,
  env: NodeJS.ProcessEnv = process.env,
): FleetRouterOptions {
  const topology = loadFleetTopologyFile(cli.configPath);
  const kekkaiGate = resolveKekkaiGateConfig(cli, topology.kekkaiGate);
  return {
    routerId: topology.routerId,
    host: cli.host ?? topology.host ?? "127.0.0.1",
    port: cli.port ?? topology.port ?? 18230,
    defaultTierPolicy: cli.defaultTierPolicy ?? topology.defaultTierPolicy,
    kekkaiGate,
    peers: topology.peers,
    limits: topology.limits,
    authTokenFile: cli.tokenFile,
    authToken: cli.tokenFile ? undefined : env.MURAKUMO_ROUTER_TOKEN,
    authTokenSha256: cli.tokenFile ? undefined : env.MURAKUMO_ROUTER_TOKEN_SHA256,
  };
}

export async function startRouterService(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ router: FleetRouter | null; exitCode: number }> {
  let cli: ServiceCliOptions;
  try {
    cli = parseServiceArgs(argv, env);
  } catch (err) {
    if ((err as { isHelp?: boolean }).isHelp) {
      console.log(
        [
          "Usage: node tools/fleet-router/router-service.mts --config <fleet.json> [options]",
          "",
          "Options:",
          "  --config <path>      Peer topology JSON path (or env MURAKUMO_FLEET_CONFIG)",
          "  --host <addr>        Bind host override (default: config.host or 127.0.0.1)",
          "  --port <num>         Bind port override (default: config.port or 18230)",
          "  --token-file <path>  File containing Bearer origin token (or env MURAKUMO_ROUTER_TOKEN_FILE)",
          "  --validate-only      Validate topology JSON and exit without starting HTTP server",
        ].join("\n"),
      );
      return { router: null, exitCode: 0 };
    }
    throw err;
  }

  const topology = loadFleetTopologyFile(cli.configPath);
  const kekkaiGate = resolveKekkaiGateConfig(cli, topology.kekkaiGate);
  if (cli.validateOnly) {
    let kekkaiGateSummary: { enabled: boolean; authorizedCount?: number; format?: string } = {
      enabled: false,
    };
    if (kekkaiGate?.enabled) {
      const rawSnap = kekkaiGate.inlineSnapshot ?? (kekkaiGate.snapshotPath ? readFileSync(kekkaiGate.snapshotPath, "utf8") : "");
      const parsedSnap = parseKekkaiGateContent(rawSnap, kekkaiGate);
      let authCount = 0;
      for (const node of parsedSnap.nodes.values()) {
        if (node.status === "authorized") authCount++;
      }
      kekkaiGateSummary = { enabled: true, authorizedCount: authCount, format: parsedSnap.format };
    }
    console.log(
      JSON.stringify(
        {
          mode: "VALIDATE_ONLY",
          valid: true,
          routerId: topology.routerId ?? "murakumo-fleet-router",
          defaultTierPolicy: cli.defaultTierPolicy ?? topology.defaultTierPolicy ?? "any",
          kekkaiGate: kekkaiGateSummary,
          peerCount: topology.peers.length,
          nodes: topology.peers.map((p) => ({
            node: p.node,
            hardwareClass: p.hardwareClass,
            engine: p.engine,
            transport: p.transport,
            tier: p.tier,
            enabled: p.enabled,
          })),
        },
        null,
        2,
      ),
    );
    return { router: null, exitCode: 0 };
  }

  const options = buildRouterOptionsFromServiceCli(cli, env);
  const router = createFleetRouter(options);
  const listening = await router.start();
  console.log(
    JSON.stringify({
      event: "fleet_router_started",
      routerId: options.routerId ?? "murakumo-fleet-router",
      url: listening.url,
      peerCount: router.peers.length,
    }),
  );
  return { router, exitCode: 0 };
}

const isDirectExecution =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  startRouterService(process.argv.slice(2), process.env)
    .then(({ router, exitCode }) => {
      if (!router) {
        process.exitCode = exitCode;
        return;
      }
      const shutdown = () => {
        void router.close().finally(() => {
          process.exit(0);
        });
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    })
    .catch((err) => {
      console.error(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      process.exitCode = 1;
    });
}
