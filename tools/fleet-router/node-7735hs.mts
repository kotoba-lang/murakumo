#!/usr/bin/env -S node
/**
 * AMD Ryzen 7 7735HS (Rembrandt / Radeon 680M 12 CU) hardware profile and
 * VALIDATE_ONLY preflight evaluator for kotoba-lang/murakumo.
 *
 * Strictly typed Node 24 TypeScript (.mts), zero external dependencies,
 * fail-closed on missing Vulkan GPU visibility or insufficient RAM/disk.
 */
import { existsSync, accessSync, constants as fsConstants, readFileSync, statfsSync } from "node:fs";
import { freemem, totalmem } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type HardwareClass =
  | "mac-mini-m4"
  | "pc-7735hs-awai-os"
  | "pc-7735hs-linux";

export type PreflightMode = "VALIDATE_ONLY";
export type CheckStatus = "pass" | "warn" | "fail";

export interface ModelCatalogEntry {
  modelId: string;
  quant: string;
  sizeGiB: number;
  kvGiBPer32kCtx: number;
  totalParamsB: number;
  activeParamsB: number;
  requiresFullDiskRelocate: boolean;
  notes?: string;
}

export interface Node7735hsProfile {
  schemaVersion: number;
  profileId: string;
  hardwareClass: HardwareClass;
  supportedHardwareClasses: HardwareClass[];
  adrRef: string;
  tier: "interactive" | "agent-batch";
  cpu: {
    model: string;
    codename: string;
    architecture: string;
    cores: number;
    threads: number;
    isaExtensions: string[];
  };
  gpu: {
    model: string;
    architecture: string;
    gfxTarget: string;
    computeUnits: number;
    api: string;
    driver: string;
    renderDevice: string;
    requiredGroups: string[];
    requiredPackages: string[];
    readinessMarker: string;
    failClosedOnCpuFallback: boolean;
  };
  memory: {
    totalGiB: number;
    type: string;
    unifiedUma: boolean;
    minOsReserveGiB: number;
    recommendedMaxModelPlusKvGiB: number;
  };
  storage: {
    defaultDataMount: string;
    preRelocateDataPartitionGiB: number;
    preRelocateEligibleMaxModelGiB: number;
    minDiskReserveGiB: number;
    relocateAction: string;
  };
  inferenceDefaults: {
    engine: "llama-server";
    host: string;
    port: number;
    healthPath: string;
    parallelSlots: number;
    defaultContextTokens: number;
    maxContextTokens: number;
    prefixCache: {
      enabled: boolean;
      cachePrompt: boolean;
      cacheReuseTokens: number;
      cliFlags: string[];
    };
    speculativeDecoding: {
      enabled: boolean;
      mode: string;
      maxDraftTokens: number;
      eligibleComputeUnitsMin: number;
      cliFlags: string[];
      note: string;
    };
    vulkanFlags: string[];
  };
  modelCatalog: ModelCatalogEntry[];
}

export interface PreflightRequest {
  mode?: PreflightMode;
  nodeId?: string;
  modelId: string;
  modelSizeGiB?: number;
  contextTokens?: number;
  parallelSlots?: number;
  vulkanVisible: boolean;
  renderDeviceAccessible?: boolean;
  vulkanDeviceName?: string;
  userGroups?: string[];
  allowCpuFallback?: boolean;
  ramFreeGiB: number;
  ramTotalGiB?: number;
  ramSafetyReserveGiB?: number;
  diskFreeGiB: number;
  diskTotalGiB?: number;
  diskSafetyReserveGiB?: number;
  dataMountPath?: string;
  prefixCacheEnabled?: boolean;
  mtpEnabled?: boolean;
  gpuComputeUnits?: number;
}

export interface PreflightCheck {
  id: "node_id" | "vulkan_gpu" | "ram_headroom" | "disk_headroom" | "rembrandt_tuning";
  status: CheckStatus;
  code: string;
  message: string;
  details: Record<string, unknown>;
}

export interface PreflightResult {
  mode: PreflightMode;
  verdict: "PASS" | "FAIL";
  profileId: string;
  adrRef: string;
  nodeId?: string;
  model: {
    modelId: string;
    quant: string;
    sizeGiB: number;
    contextTokens: number;
    parallelSlots: number;
    estimatedKvGiB: number;
  };
  checks: PreflightCheck[];
  preRelocateDataPartitionFlagged: boolean;
  recommendedAction?: string;
  eligibleModelsUnder14GiB: Array<{ modelId: string; quant: string; sizeGiB: number }>;
  recommendations: string[];
}

export interface LlamaServerArgsOptions {
  modelPath: string;
  alias?: string;
  host?: string;
  port?: number;
  contextTokens?: number;
  parallelSlots?: number;
  enableMtp?: boolean;
  cacheReuseTokens?: number;
  extraArgs?: string[];
}

export const NODE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,30}$/;

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_7735HS_PROFILE_PATH = resolve(
  MODULE_DIR,
  "../../deploy/profiles/7735hs-node-profile.json",
);

export function isValidNodeId(nodeId: string): boolean {
  return typeof nodeId === "string" && NODE_ID_PATTERN.test(nodeId);
}

export function load7735hsProfile(profilePath: string = DEFAULT_7735HS_PROFILE_PATH): Node7735hsProfile {
  const raw = readFileSync(profilePath, "utf8");
  const parsed = JSON.parse(raw) as Node7735hsProfile;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.schemaVersion !== 1 ||
    !parsed.gpu ||
    !parsed.memory ||
    !parsed.storage ||
    !Array.isArray(parsed.modelCatalog)
  ) {
    throw new Error(`Invalid 7735HS node profile at ${profilePath}`);
  }
  return parsed;
}

export function findCatalogModel(
  profile: Node7735hsProfile,
  modelId: string,
): ModelCatalogEntry | undefined {
  const normalized = modelId.trim().toLowerCase();
  return profile.modelCatalog.find((entry) => entry.modelId.toLowerCase() === normalized);
}

export function estimateKvCacheGiB(
  catalogEntry: ModelCatalogEntry | undefined,
  contextTokens: number,
  parallelSlots: number = 1,
): number {
  const basePer32k = catalogEntry?.kvGiBPer32kCtx ?? 1.5;
  const ctxFactor = Math.max(contextTokens, 1024) / 32768;
  const slots = Math.max(1, parallelSlots);
  return Number((basePer32k * ctxFactor * slots).toFixed(2));
}

export function buildLlamaServerArgs(
  profile: Node7735hsProfile,
  opts: LlamaServerArgsOptions,
): string[] {
  const host = opts.host ?? profile.inferenceDefaults.host;
  const port = opts.port ?? profile.inferenceDefaults.port;
  const ctx = opts.contextTokens ?? profile.inferenceDefaults.defaultContextTokens;
  const parallel = opts.parallelSlots ?? profile.inferenceDefaults.parallelSlots;
  const cacheReuse = opts.cacheReuseTokens ?? profile.inferenceDefaults.prefixCache.cacheReuseTokens;
  const enableMtp = opts.enableMtp ?? profile.inferenceDefaults.speculativeDecoding.enabled;

  const args: string[] = [
    "--model",
    opts.modelPath,
    ...(opts.alias ? ["--alias", opts.alias] : []),
    "--host",
    host,
    "--port",
    String(port),
    "--ctx-size",
    String(ctx),
    "--parallel",
    String(parallel),
    ...profile.inferenceDefaults.vulkanFlags,
    "--cache-reuse",
    String(cacheReuse),
    "--jinja",
    "--no-webui",
  ];

  if (enableMtp) {
    args.push(...profile.inferenceDefaults.speculativeDecoding.cliFlags);
  }
  if (opts.extraArgs && opts.extraArgs.length > 0) {
    args.push(...opts.extraArgs);
  }
  return args;
}

export function evaluate7735hsPreflight(
  input: PreflightRequest,
  profile: Node7735hsProfile = load7735hsProfile(),
): PreflightResult {
  const mode = input.mode ?? "VALIDATE_ONLY";
  if (mode !== "VALIDATE_ONLY") {
    throw new Error(`Unsupported preflight mode "${String(mode)}": only VALIDATE_ONLY is permitted.`);
  }

  const checks: PreflightCheck[] = [];
  const recommendations: string[] = [];

  if (input.nodeId !== undefined) {
    const valid = isValidNodeId(input.nodeId);
    checks.push({
      id: "node_id",
      status: valid ? "pass" : "fail",
      code: valid ? "NODE_ID_VALID" : "INVALID_NODE_ID",
      message: valid
        ? `Node ID "${input.nodeId}" matches fleet naming policy.`
        : `Node ID "${input.nodeId}" must match ${NODE_ID_PATTERN.source}.`,
      details: { nodeId: input.nodeId, pattern: NODE_ID_PATTERN.source },
    });
  }

  const catalogEntry = findCatalogModel(profile, input.modelId);
  const modelSizeGiB = input.modelSizeGiB ?? catalogEntry?.sizeGiB;
  if (modelSizeGiB === undefined || !Number.isFinite(modelSizeGiB) || modelSizeGiB <= 0) {
    throw new Error(
      `Model "${input.modelId}" is not in the 7735HS catalog; provide a positive modelSizeGiB.`,
    );
  }
  const contextTokens = input.contextTokens ?? profile.inferenceDefaults.defaultContextTokens;
  const parallelSlots = input.parallelSlots ?? 1;
  const estimatedKvGiB = estimateKvCacheGiB(catalogEntry, contextTokens, parallelSlots);

  // 1. GPU Vulkan visibility check (fail-closed unless explicitly opted in to CPU fallback).
  const allowCpuFallback = input.allowCpuFallback === true;
  const renderDeviceAccessible = input.renderDeviceAccessible ?? input.vulkanVisible;
  const missingGroups =
    input.userGroups !== undefined
      ? profile.gpu.requiredGroups.filter((g) => !input.userGroups!.includes(g))
      : [];
  const gpuReady = input.vulkanVisible && renderDeviceAccessible && missingGroups.length === 0;

  if (gpuReady) {
    checks.push({
      id: "vulkan_gpu",
      status: "pass",
      code: "VULKAN_GPU_READY",
      message: `Vulkan GPU visible (${input.vulkanDeviceName ?? profile.gpu.model}) with ${profile.gpu.renderDevice} accessible.`,
      details: {
        vulkanVisible: input.vulkanVisible,
        renderDeviceAccessible,
        renderDevice: profile.gpu.renderDevice,
        readinessMarker: profile.gpu.readinessMarker,
        missingGroups,
        allowCpuFallback,
      },
    });
  } else if (allowCpuFallback) {
    checks.push({
      id: "vulkan_gpu",
      status: "warn",
      code: "CPU_FALLBACK_OPT_IN",
      message:
        "Vulkan GPU is not ready, proceeding only because explicit allowCpuFallback=true opt-in was set.",
      details: {
        vulkanVisible: input.vulkanVisible,
        renderDeviceAccessible,
        renderDevice: profile.gpu.renderDevice,
        missingGroups,
        allowCpuFallback,
      },
    });
    recommendations.push(
      `Restore Radeon 680M Vulkan access (${profile.gpu.renderDevice}, groups ${profile.gpu.requiredGroups.join(",")}, packages ${profile.gpu.requiredPackages.join(", ")}) and verify "${profile.gpu.readinessMarker}".`,
    );
  } else {
    const reasons: string[] = [];
    if (!input.vulkanVisible) reasons.push("ggml_vulkan GPU device not visible");
    if (!renderDeviceAccessible) reasons.push(`${profile.gpu.renderDevice} not accessible`);
    if (missingGroups.length > 0) reasons.push(`missing supplemental groups: ${missingGroups.join(", ")}`);
    checks.push({
      id: "vulkan_gpu",
      status: "fail",
      code: "VULKAN_GPU_UNAVAILABLE",
      message: `Fail-closed: ${reasons.join("; ")}. CPU fallback is disabled by default.`,
      details: {
        vulkanVisible: input.vulkanVisible,
        renderDeviceAccessible,
        renderDevice: profile.gpu.renderDevice,
        readinessMarker: profile.gpu.readinessMarker,
        missingGroups,
        allowCpuFallback,
      },
    });
    recommendations.push(
      `Ensure user belongs to ${profile.gpu.requiredGroups.join(",")} groups, install ${profile.gpu.requiredPackages.join(" ")}, and confirm "${profile.gpu.readinessMarker}" before serving.`,
    );
  }

  // 2. RAM headroom check.
  const ramReserveGiB = input.ramSafetyReserveGiB ?? profile.memory.minOsReserveGiB;
  const requiredRamGiB = Number((modelSizeGiB + estimatedKvGiB + ramReserveGiB).toFixed(2));
  const ramMarginGiB = Number((input.ramFreeGiB - requiredRamGiB).toFixed(2));
  if (input.ramFreeGiB >= requiredRamGiB) {
    checks.push({
      id: "ram_headroom",
      status: "pass",
      code: "RAM_HEADROOM_OK",
      message: `RAM headroom sufficient: ${input.ramFreeGiB.toFixed(2)} GiB free >= ${requiredRamGiB.toFixed(2)} GiB required.`,
      details: {
        ramFreeGiB: input.ramFreeGiB,
        ramTotalGiB: input.ramTotalGiB ?? profile.memory.totalGiB,
        modelSizeGiB,
        estimatedKvGiB,
        ramReserveGiB,
        requiredRamGiB,
        marginGiB: ramMarginGiB,
      },
    });
  } else {
    checks.push({
      id: "ram_headroom",
      status: "fail",
      code: "INSUFFICIENT_RAM_HEADROOM",
      message: `Insufficient RAM: ${input.ramFreeGiB.toFixed(2)} GiB free < ${requiredRamGiB.toFixed(2)} GiB required (${modelSizeGiB} GiB model + ${estimatedKvGiB} GiB KV + ${ramReserveGiB} GiB OS reserve).`,
      details: {
        ramFreeGiB: input.ramFreeGiB,
        ramTotalGiB: input.ramTotalGiB ?? profile.memory.totalGiB,
        modelSizeGiB,
        estimatedKvGiB,
        ramReserveGiB,
        requiredRamGiB,
        shortfallGiB: Number((requiredRamGiB - input.ramFreeGiB).toFixed(2)),
      },
    });
    recommendations.push(
      `Free memory or select a smaller quant/context window (requested ${requiredRamGiB.toFixed(2)} GiB on ${input.ramTotalGiB ?? profile.memory.totalGiB} GiB LPDDR5 UMA).`,
    );
  }

  // 3. Disk headroom check (explicit pre-relocate 16 GiB /data vs 20.1 GiB qwen4-35b-a3b detection).
  const dataMountPath = input.dataMountPath ?? profile.storage.defaultDataMount;
  const diskReserveGiB = input.diskSafetyReserveGiB ?? profile.storage.minDiskReserveGiB;
  const requiredDiskGiB = Number((modelSizeGiB + diskReserveGiB).toFixed(2));
  const preRelocateCeiling = profile.storage.preRelocateDataPartitionGiB;
  const preRelocateEligibleLimit = profile.storage.preRelocateEligibleMaxModelGiB;

  const isPreRelocatePartition =
    (input.diskTotalGiB !== undefined && input.diskTotalGiB <= preRelocateCeiling + 0.5) ||
    (input.diskTotalGiB === undefined && input.diskFreeGiB <= preRelocateCeiling);

  const eligibleModelsUnder14GiB = profile.modelCatalog
    .filter((entry) => entry.sizeGiB <= preRelocateEligibleLimit)
    .map((entry) => ({
      modelId: entry.modelId,
      quant: entry.quant,
      sizeGiB: entry.sizeGiB,
    }));

  let preRelocateDataPartitionFlagged = false;
  let recommendedAction: string | undefined;

  if (input.diskFreeGiB >= requiredDiskGiB) {
    checks.push({
      id: "disk_headroom",
      status: "pass",
      code: "DISK_HEADROOM_OK",
      message: `Disk headroom sufficient on ${dataMountPath}: ${input.diskFreeGiB.toFixed(2)} GiB free >= ${requiredDiskGiB.toFixed(2)} GiB required.`,
      details: {
        dataMountPath,
        diskFreeGiB: input.diskFreeGiB,
        diskTotalGiB: input.diskTotalGiB ?? null,
        modelSizeGiB,
        diskReserveGiB,
        requiredDiskGiB,
        marginGiB: Number((input.diskFreeGiB - requiredDiskGiB).toFixed(2)),
      },
    });
  } else if (isPreRelocatePartition && modelSizeGiB > preRelocateEligibleLimit) {
    preRelocateDataPartitionFlagged = true;
    recommendedAction = profile.storage.relocateAction;
    checks.push({
      id: "disk_headroom",
      status: "fail",
      code: "PRE_RELOCATE_DATA_PARTITION_TOO_SMALL",
      message:
        `Pre-relocate ${preRelocateCeiling} GiB ${dataMountPath} partition cannot hold ${input.modelId}` +
        ` (${modelSizeGiB} GiB ${catalogEntry?.quant ?? "GGUF"}; needs ${requiredDiskGiB.toFixed(2)} GiB with ${diskReserveGiB} GiB headroom, only ${input.diskFreeGiB.toFixed(2)} GiB free).` +
        ` Select an eligible model <= ${preRelocateEligibleLimit} GiB or run full-disk ${profile.storage.relocateAction}.`,
      details: {
        dataMountPath,
        diskFreeGiB: input.diskFreeGiB,
        diskTotalGiB: input.diskTotalGiB ?? null,
        preRelocateDataPartitionGiB: preRelocateCeiling,
        preRelocateEligibleMaxModelGiB: preRelocateEligibleLimit,
        modelSizeGiB,
        diskReserveGiB,
        requiredDiskGiB,
        relocateAction: profile.storage.relocateAction,
        eligibleModelsUnder14GiB,
      },
    });
    recommendations.push(
      `Run full-disk ${profile.storage.relocateAction} to expand ${dataMountPath}, or deploy an eligible model <= ${preRelocateEligibleLimit} GiB (${eligibleModelsUnder14GiB.map((m) => `${m.modelId} ${m.sizeGiB} GiB`).join(", ")}).`,
    );
  } else {
    checks.push({
      id: "disk_headroom",
      status: "fail",
      code: "INSUFFICIENT_DISK_HEADROOM",
      message: `Insufficient disk space on ${dataMountPath}: ${input.diskFreeGiB.toFixed(2)} GiB free < ${requiredDiskGiB.toFixed(2)} GiB required (${modelSizeGiB} GiB model + ${diskReserveGiB} GiB reserve).`,
      details: {
        dataMountPath,
        diskFreeGiB: input.diskFreeGiB,
        diskTotalGiB: input.diskTotalGiB ?? null,
        modelSizeGiB,
        diskReserveGiB,
        requiredDiskGiB,
        shortfallGiB: Number((requiredDiskGiB - input.diskFreeGiB).toFixed(2)),
      },
    });
    recommendations.push(
      `Reclaim at least ${(requiredDiskGiB - input.diskFreeGiB).toFixed(2)} GiB on ${dataMountPath} or select a smaller model.`,
    );
  }

  // 4. Rembrandt ADR tuning check (prefix cache required; MTP gated on >= 12 CU).
  const prefixCacheEnabled = input.prefixCacheEnabled ?? profile.inferenceDefaults.prefixCache.enabled;
  const computeUnits = input.gpuComputeUnits ?? profile.gpu.computeUnits;
  const mtpEnabled = input.mtpEnabled ?? computeUnits >= profile.inferenceDefaults.speculativeDecoding.eligibleComputeUnitsMin;
  const mtpMisconfigured =
    mtpEnabled && computeUnits < profile.inferenceDefaults.speculativeDecoding.eligibleComputeUnitsMin;

  if (!prefixCacheEnabled) {
    checks.push({
      id: "rembrandt_tuning",
      status: "fail",
      code: "PREFIX_CACHE_DISABLED",
      message:
        "Prefix cache (--cache-reuse) is required on Rembrandt agent/batch nodes per ADR (disabling causes ~1 min TTFT penalty on repeated system prompts).",
      details: { prefixCacheEnabled, mtpEnabled, computeUnits },
    });
    recommendations.push("Enable prefix cache with --cache-reuse 256 and cache_prompt=true.");
  } else if (mtpMisconfigured) {
    checks.push({
      id: "rembrandt_tuning",
      status: "warn",
      code: "MTP_DISABLED_BELOW_12_CU",
      message: `MTP speculative decoding should be disabled on ${computeUnits} CU iGPU (< 12 CU Radeon 680M threshold).`,
      details: { prefixCacheEnabled, mtpEnabled, computeUnits },
    });
    recommendations.push("Disable MTP speculative decoding on < 12 CU Rembrandt parts (e.g. 660M 6 CU).");
  } else {
    checks.push({
      id: "rembrandt_tuning",
      status: "pass",
      code: "REMBRANDT_TUNING_OK",
      message: `Prefix cache (--cache-reuse ${profile.inferenceDefaults.prefixCache.cacheReuseTokens}) enabled; MTP speculative decoding ${mtpEnabled ? "enabled (680M 12 CU)" : "disabled"}.`,
      details: {
        prefixCacheEnabled,
        cacheReuseTokens: profile.inferenceDefaults.prefixCache.cacheReuseTokens,
        mtpEnabled,
        mtpMaxDraftTokens: mtpEnabled ? profile.inferenceDefaults.speculativeDecoding.maxDraftTokens : 0,
        computeUnits,
      },
    });
  }

  const hasFail = checks.some((c) => c.status === "fail");
  return {
    mode,
    verdict: hasFail ? "FAIL" : "PASS",
    profileId: profile.profileId,
    adrRef: profile.adrRef,
    ...(input.nodeId ? { nodeId: input.nodeId } : {}),
    model: {
      modelId: input.modelId,
      quant: catalogEntry?.quant ?? "custom",
      sizeGiB: modelSizeGiB,
      contextTokens,
      parallelSlots,
      estimatedKvGiB,
    },
    checks,
    preRelocateDataPartitionFlagged,
    ...(recommendedAction ? { recommendedAction } : {}),
    eligibleModelsUnder14GiB,
    recommendations,
  };
}

function probeLocalHost(dataMountPath: string, renderDevice: string): {
  renderDeviceAccessible: boolean;
  ramFreeGiB: number;
  ramTotalGiB: number;
  diskFreeGiB: number;
  diskTotalGiB?: number;
} {
  let renderDeviceAccessible = false;
  try {
    if (existsSync(renderDevice)) {
      accessSync(renderDevice, fsConstants.R_OK | fsConstants.W_OK);
      renderDeviceAccessible = true;
    }
  } catch {
    renderDeviceAccessible = false;
  }

  const ramFreeGiB = Number((freemem() / 1024 ** 3).toFixed(2));
  const ramTotalGiB = Number((totalmem() / 1024 ** 3).toFixed(2));
  let diskFreeGiB = 0;
  let diskTotalGiB: number | undefined;
  try {
    const targetPath = existsSync(dataMountPath) ? dataMountPath : "/";
    const stats = statfsSync(targetPath);
    diskFreeGiB = Number(((stats.bavail * stats.bsize) / 1024 ** 3).toFixed(2));
    diskTotalGiB = Number(((stats.blocks * stats.bsize) / 1024 ** 3).toFixed(2));
  } catch {
    diskFreeGiB = 0;
  }

  return { renderDeviceAccessible, ramFreeGiB, ramTotalGiB, diskFreeGiB, diskTotalGiB };
}

function parseCliFlags(argv: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      if (eqIdx !== -1) {
        flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      } else if (i + 1 < argv.length && !argv[i + 1]!.startsWith("--")) {
        flags[arg.slice(2)] = argv[++i]!;
      } else {
        flags[arg.slice(2)] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function parseOptionalBool(val: string | boolean | undefined): boolean | undefined {
  if (val === undefined) return undefined;
  if (typeof val === "boolean") return val;
  if (val === "true" || val === "1") return true;
  if (val === "false" || val === "0") return false;
  throw new Error(`Invalid boolean flag value: "${val}"`);
}

function parseOptionalNum(val: string | boolean | undefined, name: string): number | undefined {
  if (val === undefined) return undefined;
  if (typeof val === "boolean") throw new Error(`Flag --${name} requires a numeric value.`);
  const num = Number(val);
  if (!Number.isFinite(num)) throw new Error(`Flag --${name} must be a finite number.`);
  return num;
}

export function runCli(argv: string[] = process.argv.slice(2)): number {
  const { positional, flags } = parseCliFlags(argv);
  const cmd = positional[0] ?? "preflight";

  if (flags.help || flags.h || cmd === "help") {
    console.log(
      [
        "Usage: node tools/fleet-router/node-7735hs.mts <preflight|profile|llama-args> [options]",
        "",
        "Commands:",
        "  preflight   Run VALIDATE_ONLY hardware/storage/Vulkan preflight check.",
        "  profile     Print the canonical AMD Ryzen 7 7735HS hardware profile JSON.",
        "  llama-args  Print recommended loopback llama-server arguments for 7735HS.",
        "",
        "Preflight options:",
        "  --mode VALIDATE_ONLY              Execution mode (only VALIDATE_ONLY accepted)",
        "  --profile <path>                  Override profile JSON path",
        "  --input <path>                    Read PreflightRequest JSON from file",
        "  --node-id <id>                    Validate node ID (^[a-z0-9][a-z0-9-]{0,30}$)",
        "  --model <id>                      Target model ID (default: qwen4-35b-a3b)",
        "  --model-size-gib <n>              Override model GGUF size in GiB",
        "  --context <tokens>                Context window tokens (default: 32768)",
        "  --parallel <n>                    Parallel slots (default: 1)",
        "  --vulkan-visible <true|false>     Observed ggml_vulkan GPU visibility",
        "  --render-device-accessible <bool> Observed /dev/dri/renderD128 RW access",
        "  --groups <csv>                    Supplemental groups (e.g. render,video)",
        "  --allow-cpu-fallback              Explicitly opt in to CPU fallback",
        "  --ram-free-gib <n>                Observed free RAM in GiB",
        "  --ram-total-gib <n>               Observed total RAM in GiB",
        "  --disk-free-gib <n>               Observed free disk space in GiB",
        "  --disk-total-gib <n>              Observed total disk size in GiB",
        "  --data-mount <path>               Data mount path (default: /data)",
        "  --no-prefix-cache                 Mark prefix cache disabled (fails ADR check)",
        "  --no-mtp                          Disable MTP speculative decoding",
      ].join("\n"),
    );
    return 0;
  }

  const profilePath = typeof flags.profile === "string" ? flags.profile : DEFAULT_7735HS_PROFILE_PATH;
  const profile = load7735hsProfile(profilePath);

  if (cmd === "profile") {
    console.log(JSON.stringify(profile, null, 2));
    return 0;
  }

  if (cmd === "llama-args") {
    const modelPath = typeof flags["model-path"] === "string" ? flags["model-path"] : "/var/lib/murakumo/models/model.gguf";
    const args = buildLlamaServerArgs(profile, {
      modelPath,
      alias: typeof flags.alias === "string" ? flags.alias : undefined,
      host: typeof flags.host === "string" ? flags.host : undefined,
      port: parseOptionalNum(flags.port, "port"),
      contextTokens: parseOptionalNum(flags.context, "context"),
      parallelSlots: parseOptionalNum(flags.parallel, "parallel"),
      enableMtp: flags["no-mtp"] ? false : undefined,
    });
    console.log(JSON.stringify({ argv: args }, null, 2));
    return 0;
  }

  if (cmd !== "preflight") {
    console.error(`Unknown command: ${cmd}`);
    return 1;
  }

  let request: PreflightRequest;
  if (typeof flags.input === "string") {
    request = JSON.parse(readFileSync(flags.input, "utf8")) as PreflightRequest;
  } else {
    const dataMountPath = typeof flags["data-mount"] === "string" ? flags["data-mount"] : profile.storage.defaultDataMount;
    const probed = probeLocalHost(dataMountPath, profile.gpu.renderDevice);
    const vulkanVisible = parseOptionalBool(flags["vulkan-visible"]) ?? probed.renderDeviceAccessible;
    const renderDeviceAccessible =
      parseOptionalBool(flags["render-device-accessible"]) ?? probed.renderDeviceAccessible;

    request = {
      mode: (typeof flags.mode === "string" ? flags.mode : "VALIDATE_ONLY") as PreflightMode,
      nodeId: typeof flags["node-id"] === "string" ? flags["node-id"] : undefined,
      modelId: typeof flags.model === "string" ? flags.model : "qwen4-35b-a3b",
      modelSizeGiB: parseOptionalNum(flags["model-size-gib"], "model-size-gib"),
      contextTokens: parseOptionalNum(flags.context, "context"),
      parallelSlots: parseOptionalNum(flags.parallel, "parallel"),
      vulkanVisible,
      renderDeviceAccessible,
      vulkanDeviceName: typeof flags["vulkan-device"] === "string" ? flags["vulkan-device"] : undefined,
      userGroups:
        typeof flags.groups === "string"
          ? flags.groups
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
      allowCpuFallback: parseOptionalBool(flags["allow-cpu-fallback"]) ?? false,
      ramFreeGiB: parseOptionalNum(flags["ram-free-gib"], "ram-free-gib") ?? probed.ramFreeGiB,
      ramTotalGiB: parseOptionalNum(flags["ram-total-gib"], "ram-total-gib") ?? probed.ramTotalGiB,
      diskFreeGiB: parseOptionalNum(flags["disk-free-gib"], "disk-free-gib") ?? probed.diskFreeGiB,
      diskTotalGiB: parseOptionalNum(flags["disk-total-gib"], "disk-total-gib") ?? probed.diskTotalGiB,
      dataMountPath,
      prefixCacheEnabled: flags["no-prefix-cache"] ? false : true,
      mtpEnabled: flags["no-mtp"] ? false : undefined,
    };
  }

  const result = evaluate7735hsPreflight(request, profile);
  console.log(JSON.stringify(result, null, 2));
  return result.verdict === "PASS" ? 0 : 2;
}

const isDirectExecution =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  try {
    process.exitCode = runCli(process.argv.slice(2));
  } catch (err) {
    console.error(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    process.exitCode = 1;
  }
}
